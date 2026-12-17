import { fetchBilibili } from './bilibili-fetch.mjs';

const api = 'https://api.bilibili.com';

async function read(url, signal, { fetch, referer, credential }, binary = false) {
  const response = await fetch(url, {
    redirect: 'error',
    signal,
    headers: {
      'User-Agent': 'Mozilla/5.0',
      Referer: referer,
      ...(credential ? { Cookie: 'SESSDATA=' + credential.sessdata } : {}),
    },
  });
  if (!response.ok) throw Error('B 站字幕服务不可用');
  return binary ? new Uint8Array(await response.arrayBuffer()) : response.json();
}

function apiUrl(endpoint, params) {
  return api + endpoint + '?' + new URLSearchParams(params);
}

// Subtitle web/view uses length-delimited protobuf messages. Skip unrelated fields.
function* fields(bytes) {
  let offset = 0;
  const varint = () => {
    let number = 0;
    for (let i = 0; i < 10 && offset < bytes.length; i++) {
      const byte = bytes[offset++];
      number += (byte & 127) * 2 ** (7 * i);
      if (!(byte & 128)) return number;
    }
    throw Error('无效的 B 站字幕索引');
  };
  while (offset < bytes.length) {
    const key = varint();
    const wire = key % 8;
    if (wire === 0) { varint(); continue; }
    const size = wire === 2 ? varint() : wire === 1 ? 8 : wire === 5 ? 4 : -1;
    const end = offset + size;
    if (size < 0 || end > bytes.length) throw Error('无效的 B 站字幕索引');
    if (wire === 2) yield [Math.floor(key / 8), bytes.subarray(offset, end)];
    offset = end;
  }
}

export function subtitleTracks(bytes) {
  const decoder = new TextDecoder();
  const tracks = [];
  for (const [number, data] of fields(bytes)) {
    if (number !== 1) continue;
    for (const [field, track] of fields(data)) {
      if (field !== 3) continue;
      const values = new Map(fields(track));
      if (values.has(3) && values.has(5)) tracks.push({
        lan: decoder.decode(values.get(3)),
        subtitle_url: decoder.decode(values.get(5)),
      });
    }
  }
  return tracks;
}

function stamp(seconds) {
  const ms = Math.round(seconds * 1000);
  const parts = [Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60, Math.floor(ms / 1000) % 60];
  return parts.map(value => String(value).padStart(2, '0')).join(':') + ',' + String(ms % 1000).padStart(3, '0');
}

function subtitleText(body, duration) {
  if (!Array.isArray(body) || !body.length) return '';
  let last = 0;
  const lines = [];
  for (const { from, to, content } of body) {
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < last || to <= from ||
        to > duration + 3 || typeof content !== 'string' || !content.trim()) return '';
    lines.push(lines.length + 1 + '\n' + stamp(from) + ' --> ' + stamp(to) + '\n' + content.trim());
    last = from;
  }
  return lines.join('\n\n') + '\n';
}

export async function readBilibiliSubtitles(url, signal, { credential, fetch = fetchBilibili } = {}) {
  const pageUrl = new URL(url);
  const id = pageUrl.pathname.split('/')[2];
  const options = { fetch, referer: url };
  const metadata = await read(apiUrl('/x/web-interface/view', id.toLowerCase().startsWith('bv') ? { bvid: id } : { aid: id.slice(2) }), signal, options);
  const page = metadata.data?.pages?.find(item => item.page === Number(pageUrl.searchParams.get('p') || 1));
  if (metadata.code !== 0 || !page?.cid || !page.duration || !metadata.data.aid) return { state: 'unavailable' };
  const title = typeof metadata.data.title === 'string' ? metadata.data.title.replace(/\s+/g, ' ').trim() : '';
  const authenticated = { ...options, credential };
  let tracks = [];
  let loginRequired = false;
  let checked = false;
  if (credential) {
    try {
      tracks = subtitleTracks(await read(apiUrl('/x/v2/subtitle/web/view', {
        oid: page.cid, pid: metadata.data.aid, context_ext: '{"video_type":1}', type: 1,
        cur_production_type: 0, preferred_language: 'ai-zh', playlist_switch: 0,
      }), signal, authenticated, true));
      checked = true;
    } catch { signal.throwIfAborted(); }
  }

  try {
    const { code, data } = await read(apiUrl('/x/player/wbi/v2', { aid: metadata.data.aid, cid: page.cid }), signal, authenticated);
    if (code === 0 && data) {
      checked = true;
      loginRequired = data.need_login_subtitle === true || (credential && data.login_mid === 0);
      tracks.push(...(data.subtitle?.subtitles || []));
    }
  } catch { signal.throwIfAborted(); }

  const chinese = tracks.filter(track => /^(?:ai-)?zh(?:$|[-_])/i.test(track?.lan));
  const isAI = track => /^ai-/i.test(track.lan);
  chinese.sort((a,b) => Number(isAI(b)) - Number(isAI(a)));
  for (const track of chinese) {
    if (!isAI(track) && loginRequired && !credential) break;
    try {
      if (typeof track.subtitle_url !== 'string' || !track.subtitle_url) continue;
      const target = new URL(track.subtitle_url, url);
      if (target.protocol !== 'https:' || target.username || target.password || target.port ||
          !/^(?:[a-z0-9-]+\.)*(?:bilibili\.com|hdslb\.com)$/.test(target.hostname)) continue;
      const { body } = await read(target, signal, options);
      const srt = subtitleText(body, page.duration);
      if (srt) return { state: 'found', srt, ai: isAI(track), part: page.page, cid: page.cid, ...(title && { title }) };
    } catch { signal.throwIfAborted(); }
  }
  if (loginRequired || (!credential && checked)) return { state: 'login_required', ...(title && { title }) };
  return { state: checked ? 'missing' : 'unavailable', ...(title && { title }) };
}
