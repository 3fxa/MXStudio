// Silent previews only. A voice bundle supplies the actual times for voiced work.
const words = new Intl.Segmenter('zh', {granularity:'word'});
const metadata = /^(?:口播稿(?:\s*v?\d|[：:｜|]|$)|(?:标题|课程名称|版本|画幅|配音|声音|语速|字数|时长|预计时长|估时|来源|制作要求|制作说明|备注|参考资料)\s*[：:])/i;
const notes = /^(?:[【\[（(]?\s*不朗读(?:区|说明|[:：】\]）)]|$)|(?:制作说明|制作备注|参考资料|参考来源|核查记录|分镜表|不参与配音)\s*$)/;
const role = /^(旁白|曦曦|narrator|xixi)\s*(?:[：:]\s*|$)/i;

function* paragraphs(markdown) {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  if (lines[0].trim() === '---') {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
    if (end > 0 && /^[\w\p{L}-]+:/u.test(lines[1])) lines.splice(0, end + 1);
  }
  // Match voice_sync.py: a standalone role introduces a section, while an
  // inline role only labels the paragraph containing it.
  let section = 'narrator', speaker = section, body = [];
  for (const raw of lines) {
    let line = raw.trim().replace(/^>\s*/, '').replaceAll('**', '').replace(/`([^`]+)`/g, '$1').trim();
    const heading = /^#{1,6}(?:\s+|$)/.test(line);
    if (heading) line = line.replace(/^#{1,6}\s*/, '');
    if (notes.test(line) || /[（(【\[]不朗读[）)】\]]/.test(line) || (heading && line.includes('不朗读'))) break;
    const marker = !heading && line.match(role);
    if (!line || heading || marker || /^[-*_]{3,}$/.test(line)) {
      if (body.length) yield {speaker, text:body.join(' ')};
      body = [];
      if (heading) section = 'narrator';
      speaker = section;
      if (!marker) continue;
      speaker = /^(曦曦|xixi)$/i.test(marker[1]) ? 'xixi' : 'narrator';
      line = line.slice(marker[0].length);
      section = line ? 'narrator' : speaker;
    }
    if (!line || (!marker && metadata.test(line))) continue;
    if (/\$\$|```|【画面/.test(line)) throw Error('口播稿含公式、代码块或画面备注，请先核对朗读正文。');
    body.push(line);
  }
  if (body.length) yield {speaker, text:body.join(' ')};
}

function fragments(text) {
  // Keep Chinese words and technical names intact. Attach brackets and stops
  // to the text they belong to before choosing possible subtitle boundaries.
  const parts = [];
  let opening = '';
  for (const {segment} of words.segment(text)) {
    if (/^[（「『【《“‘(\[]$/.test(segment)) opening += segment;
    else if (parts.length && !opening && (/^[\s，、；：。！？…—）》」』】”’),.:;!?%+/\]-]+$/.test(segment)
      || (/[a-z0-9][-:/]$/i.test(parts.at(-1)) && /^[a-z0-9]/i.test(segment)))) {
      parts[parts.length - 1] += segment;
    } else {
      parts.push(opening + segment);
      opening = '';
    }
  }
  if (opening && parts.length) parts[parts.length - 1] += opening;
  return parts;
}

function cutCost(before, after) {
  if (!after || /[。！？…!?.]$/.test(before)) return 0;
  if (/[，、；：—,;:]$/.test(before)) return 1;
  if (/^[（「『【《“‘(\[]/.test(after) || /^(?:所以|但是|如果|因为|然后|而且|就会)/.test(after)) return 3;
  if (/^[的了呢吗吧啊]/.test(after) || /[不把和或与每而在为从将到]$/.test(before)) return 14;
  return 10;
}

function widthOf(text) {
  return [...text].reduce((w, c) => w + (c <= '~' ? 0.6 : 1), 0);
}

function splitParagraph(text) {
  const parts = fragments(text);
  const widths = parts.map(widthOf);
  const cuts = parts.map((part, j) => cutCost(part.trimEnd().replace(/[）》」』】”’)\]]+$/, ''), parts[j + 1]));
  const cost = new Array(parts.length + 1).fill(Infinity), next = [];
  cost[parts.length] = 0;
  // Optimise over the whole paragraph so a long line doesn't leave a tiny tail.
  // Each step only considers the words that fit in ~20 full-width characters.
  for (let i = parts.length - 1; i >= 0; i--) {
    let width = 0, crossed = 0;
    for (let j = i; j < parts.length; j++) {
      width += widths[j];
      if (width > 20 && j > i) break;
      const lengthCost = (width - 14) ** 2 / 12 + Math.max(0, 7 - width) ** 2;
      const score = lengthCost + cuts[j] + crossed + cost[j + 1];
      if (score < cost[i]) {
        cost[i] = score;
        next[i] = j + 1;
      }
      if (cuts[j] === 0) crossed += 7;
    }
  }
  const result = [];
  for (let i = 0; i < parts.length; i = next[i]) result.push(parts.slice(i, next[i]).join('').trim());
  return result;
}

function estimateSeconds(text) {
  let units = 0, pause = 0;
  for (const part of text.match(/[a-zA-Z]+|\d+(?:\.\d+)?|[.。！？!?…]+|\S/gu) || []) {
    if (/^[.。！？!?…]/.test(part)) pause += 0.28;
    else if (/^[，、；：,;:]$/.test(part)) pause += 0.13;
    else if (/^[A-Z]+$/.test(part) || /^\d/.test(part)) units += part.length;
    else if (/^[a-zA-Z]/.test(part)) units += Math.ceil(part.length / 3);
    else if (/[\p{L}\p{N}]/u.test(part)) units++;
  }
  const seconds = Math.max(1.2, units / 4.5 + pause, widthOf(text) / 8);
  return Math.round(seconds * 100) / 100;
}

export function narrationCues(markdown) {
  const cues = [];
  for (const paragraph of paragraphs(markdown)) {
    for (const text of splitParagraph(paragraph.text)) {
      if (/[\p{L}\p{N}]/u.test(text)) cues.push({text, speaker:paragraph.speaker, seconds:estimateSeconds(text)});
    }
  }
  return cues;
}
