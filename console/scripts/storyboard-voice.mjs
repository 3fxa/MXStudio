import { digest, requireThat as check } from './agent-store.mjs';
import { readMotionNarration } from './voice-context.mjs';
import { letters } from './storyboard-timing.mjs';

// The same aligned bundle produced by sync-narration-audio. Freeze all seven
// files with the board, so a concurrent edit cannot change a bound soundtrack.
const voiceNames = ['voice.wav','script.json','manifest.json','alignment.json','captions.json','cue-events.json','captions.srt'];
export function voiceFiles(board) {
  if (board.voice_bundle === undefined) return [];
  check(typeof board.voice_bundle === 'string' && /^[\w-]+(?:\/[\w-]+)*$/.test(board.voice_bundle),
    'voice_bundle 应为任务内的配音目录');
  return voiceNames.map(name => board.voice_bundle + '/' + name);
}

// timing.py writes mono, signed 16-bit PCM at 48 kHz. Inspect chunks instead
// of assuming a fixed 44-byte header (e.g. FFmpeg may also write a LIST chunk).
function wavDuration(bytes) {
  const error = 'voice.wav 应为完整的 48 kHz 单声道 PCM16 WAV，请重新生成配音包';
  const tag = offset => bytes.toString('latin1', offset, offset + 4);
  check(bytes.length >= 44 && tag(0) === 'RIFF' && bytes.readUInt32LE(4) === bytes.length - 8 &&
    tag(8) === 'WAVE', error);
  let format = false, length = 0;
  for (let i = 12; i < bytes.length;) {
    check(i + 8 <= bytes.length, error);
    const size = bytes.readUInt32LE(i + 4), start = i + 8;
    const next = start + size + (size % 2);
    check(next <= bytes.length, error);
    if (tag(i) === 'fmt ') {
      check(!format && size >= 16 && bytes.readUInt16LE(start) === 1 && bytes.readUInt16LE(start + 2) === 1 &&
        bytes.readUInt32LE(start + 4) === 48000 && bytes.readUInt32LE(start + 8) === 96000 &&
        bytes.readUInt16LE(start + 12) === 2 && bytes.readUInt16LE(start + 14) === 16, error);
      format = true;
    } else if (tag(i) === 'data') {
      check(format && !length && size > 0 && size % 2 === 0, error);
      length = size;
    }
    i = next;
  }
  check(length > 0 && length / 96000 <= 1200, error);
  return length / 96000;
}

const compact = s => s.replace(/\s+/gu, '');
const textOf = row => typeof row?.text === 'string' && row.text.trim();
const matchesTime = (a, b) => Math.abs(a - b) < 1e-6;

// timing.py offsets are already absolute. Index exact adjacent word pairs by
// their position in the spoken text, so repeated phrases stay unambiguous.
function alignedLines(script, alignment, duration) {
  const lines = new Map();
  check(Array.isArray(script.lines) && script.lines.length > 0 &&
    Array.isArray(alignment.lines) && alignment.lines.length === script.lines.length,
    '配音段落与对齐记录不一致，请重新对齐');
  let end = 0;
  for (const [i, line] of script.lines.entries()) {
    const row = alignment.lines[i], error = '第 ' + (i + 1) + ' 段配音的对齐文字或时间不符，请重新对齐';
    check(line?.line_id && !lines.has(line.line_id) && row?.line_id === line.line_id &&
      typeof line.display_text === 'string' && typeof line.spoken_text === 'string' &&
      row.spoken_text === line.spoken_text && Array.isArray(row.words) && row.words.length, error);
    const cuts = new Map();
    let spoken = '';
    for (const [j, word] of row.words.entries()) {
      check(textOf(word) && Number.isFinite(word.start) && Number.isFinite(word.end) &&
        word.start >= 0 && word.start >= end - .001 && word.end > word.start && word.end <= duration + .001, error);
      if (j) cuts.set(spoken.length, {end, start:word.start, index:j});
      spoken += letters(word.text);
      end = word.end;
    }
    check(spoken && spoken === letters(line.spoken_text), error);
    lines.set(line.line_id, {line, cuts, words:row.words, count:0, display:'', offset:0});
  }
  return lines;
}

export function voiceTimeline(script, alignment, subtitles, duration, cues, fps) {
  const lines = alignedLines(script, alignment, duration);
  const cueEnds = new Map();
  let offset = 0;
  for (const [i, cue] of cues.entries()) {
    offset += compact(cue.text).length;
    cueEnds.set(offset, i + 1);
  }
  const source = subtitles.captions;
  check(Array.isArray(source) && source.length && source.every(textOf) &&
    compact(source.map(c => c.text).join('')) === compact(cues.map(c => c.text).join('')),
    '配音字幕与确认口播不一致');
  const captions = [], cuts = [];
  let last = 0;
  offset = 0;
  for (const c of source) {
    check(Number.isFinite(c.start) && Number.isFinite(c.end) && last <= c.start && c.start < c.end &&
      c.end <= duration + .000001 && c.text.length <= 160, '配音字幕越界或重叠');
    last = c.end;
    const row = lines.get(c.line_id);
    check(row && row.line.speaker === c.speaker, '配音字幕的段落或角色不符');
    const {line, words} = row;
    const sameText = line.display_text === line.spoken_text;
    const before = row.count;
    row.display += c.text;
    row.count += letters(c.text).length;
    if (sameText) {
      const start = before ? row.cuts.get(before)?.start : words[0].start;
      const end = row.cuts.get(row.count)?.end ?? words.at(-1).end;
      check(matchesTime(c.start, start) && matchesTime(c.end, end), '配音字幕与实际词级时间不一致，请重新对齐');
    } else {
      // A different written reading has explicit caption_spans. Its character
      // offsets cannot be used to infer any additional spoken word boundaries.
      check(Array.isArray(line.caption_spans) && words.some(w => matchesTime(c.start, w.start)) &&
        words.some(w => matchesTime(c.end, w.end)), '配音字幕缺少可靠的读法映射');
    }
    let start = c.start, piece = 0;
    for (const match of c.text.matchAll(/\S/gu)) {
      offset += match[0].length;
      const through = cueEnds.get(offset);
      if (!through) continue;
      const pos = match.index + match[0].length;
      const count = before + letters(c.text.slice(0, pos)).length;
      if (!c.text.slice(pos).trim()) {
        cuts[through] = captions.length + 1;
      } else if (sameText && count > before && count < row.count && row.cuts.has(count)) {
        const pair = row.cuts.get(count);
        captions.push({...c, text:c.text.slice(piece, pos), start, end:pair.end});
        cuts[through] = captions.length;
        piece = pos;
        start = pair.start;
      }
    }
    captions.push({...c, text:c.text.slice(piece), start});
  }
  for (const {line, display} of lines.values()) check(display === line.display_text, '配音字幕漏字或与原稿段落不符');

  // A cut may move by half a frame. Clip adjacent captions at that frame to
  // avoid flashing a copy of the previous line in the next shot. An unresolved
  // cue is harmless unless the storyboard actually asks for a cut there.
  const boundaries = [0];
  for (let i = 1; i < cues.length; i++) {
    if (!cuts[i]) continue;
    const left = captions[cuts[i] - 1], right = captions[cuts[i]];
    const at = Math.round((left.end + right.start) / 2 * fps) / fps;
    if (at <= left.start + 1e-6 || at >= right.end - 1e-6) continue;
    left.end = Math.min(left.end, at);
    right.start = Math.max(right.start, at);
    boundaries[i] = at;
  }
  boundaries[cues.length] = Math.ceil(duration * fps - 1e-8) / fps;

  // timing.py wraps after 22 characters, which can leave a single character
  // between a wrap and a shot cut. Rejoin short pieces of the same cue while
  // preserving the first and last measured time and explicit reading spans.
  const joined = [];
  offset = 0;
  for (const c of captions) {
    const prev = joined.at(-1);
    if (prev?.line_id === c.line_id && !cueEnds.has(offset) && !lines.get(c.line_id).line.caption_spans &&
        c.start - prev.end <= .25 && [...prev.text + c.text].length <= 22) {
      prev.text += c.text;
      prev.end = c.end;
    } else joined.push(c);
    offset += compact(c.text).length;
  }
  // Select by transcript offset, since rounding a cut to frames may clip a
  // word by half a frame. Never infer spoken tokens from alternative spellings.
  for (const c of joined) {
    const row = lines.get(c.line_id);
    c.words = undefined;
    if (row.line.spoken_text !== row.line.display_text) continue;
    const first = row.cuts.get(row.offset)?.index ?? 0;
    row.offset += letters(c.text).length;
    const last = row.cuts.get(row.offset)?.index ?? row.words.length;
    c.words = row.words.slice(first, last);
  }
  return {boundaries, captions:joined};
}

export function readVoice(board, task, narration, files, cues, fps) {
  check([6,7].includes(task.stage), '仅关键镜头与整片制作可绑定配音');
  check(narration?.artifact && task.plan?.audio_mode !== 'silent', '当前没有可配音的口播版本或已选择无声');
  const [path, ...names] = voiceFiles(board);
  const data = new Map(files.map(f => [f.name, f.bytes]));
  check(data.has(path) && names.every(name => data.has(name)), '配音包缺少必要文件');
  const duration = wavDuration(data.get(path)), hash = digest(data.get(path));
  const [script, manifest, alignment, subtitles, events] = names.slice(0, 5).map(name => {
    let file;
    try { file = JSON.parse(data.get(name)); } catch { throw Error(name + ' 不是有效 JSON，请重新生成配音包'); }
    check(file?.schema_version === 1, name + ' 配音包格式不符');
    return file;
  });
  check(manifest.status === 'aligned_needs_review' && alignment.status === 'aligned_needs_review' &&
    events.status === 'ready_for_review' && Array.isArray(events.events) &&
    typeof alignment.method === 'string' && alignment.method.trim() &&
    typeof alignment.granularity === 'string' && alignment.granularity.trim() &&
    [manifest,alignment,subtitles,events].every(f => f.audio_sha256 === hash), '配音未对齐或音频版本已改变');
  check(Number.isFinite(manifest.duration) && Math.abs(manifest.duration - duration) < .5 / 48000,
    '配音清单时长和 voice.wav 实际采样数不符，请重新生成配音包');
  const {candidate, artifact} = narration;
  const identity = artifact.artifact_id
    ? {artifact_id:artifact.artifact_id, artifact_version:artifact.version}
    : {candidate_id:candidate?.candidate_id, candidate_sha256:candidate?.sha256};
  check((artifact.artifact_id || (candidate && script.confirmed === true)) &&
    Object.entries(identity).every(([key, value]) => value && script.workbench?.[key] === value) &&
    /^[a-f0-9]{64}$/.test(script.script_sha256) &&
    manifest.script_sha256 === script.script_sha256 && manifest.script_id === script.script_id &&
    manifest.script_revision === script.revision && script.source_sha256 === narration.artifact.sha256 &&
    script.workbench?.task_id === task.task_id && script.workbench.source_sha256 === artifact.sha256,
    '配音不属于当前确认稿或口播产物版本，请重新对齐');
  const timeline = voiceTimeline(script, alignment, subtitles, duration, cues, fps);
  return {path, ...timeline, sync:{schema_version:1, ...identity, source_sha256:artifact.sha256,
    audio_sha256:hash, script_sha256:manifest.script_sha256, granularity:alignment.granularity,
    method:alignment.method, events:events.events, reviewed:false}};
}

// Pass the same narration that the renderer will resolve from the frozen run.
// Three key shots use the flattened excerpt cue list, not the full timeline.
export function readBoardVoice(board, task, directory, workspace, files, cues, fps) {
  const submitted = files.map(file => file.name);
  const narration = readMotionNarration(task, directory, workspace, submitted);
  return readVoice(board, task, narration, files, cues, fps);
}
