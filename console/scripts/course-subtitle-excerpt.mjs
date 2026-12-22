import fs from 'node:fs';
import path from 'node:path';
import { safeFile } from './agent-store.mjs';
import { approvedCourseTranscript, courseRequestForStage, courseSubtitleFiles } from './course-input.mjs';

const originalSource = /原片|原课|原视频|原始字幕|课程视频/;
const timingRequest = /时间|几分|多少分|第\s*\d+\s*分|\d+\s*分\s*\d+\s*秒|[哪那]一?段|哪一?秒|定位|回查|核对|回听|在哪|出处|\d+:[0-5]\d/;
const timingLine = /^[ \t]*((?:\d+:)?\d{2}:\d{2}[,.]\d{3})[ \t]+-->[ \t]+((?:\d+:)?\d{2}:\d{2}[,.]\d{3})/m;

function seconds(timestamp) {
  return timestamp.replace(',', '.').split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

function parseCues(source) {
  return source.replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/).flatMap(block => {
    const match = timingLine.exec(block);
    if (!match) return [];
    const lineEnd = block.indexOf('\n', match.index);
    if (lineEnd < 0) return [];
    const text = block.slice(lineEnd + 1).trim().replace(/\s+/g, ' ');
    if (!text) return [];
    return [{ start:seconds(match[1]), end:seconds(match[2]), time:match[1] + ' – ' + match[2], text }];
  });
}

function sourceCues(task, taskDirectory, runId) {
  if (/^[a-f0-9-]{36}$/i.test(runId)) {
    const run = 'runs/' + runId;
    let names = [];
    try { names = courseSubtitleFiles(path.join(taskDirectory, run)); } catch {}
    const tracks = new Map();
    for (const name of names) {
      if (!/\.(srt|vtt)$/i.test(name)) continue;
      try {
        const file = safeFile(taskDirectory, run + '/course/' + name);
        const cues = parseCues(fs.readFileSync(file, 'utf8'));
        const source = name.match(/^course\.source-(\d+)\./)?.[1];
        if (cues.length && !tracks.has(source)) tracks.set(source, cues);
      } catch {
        continue;
      }
    }
    if (tracks.size) return [...tracks];
  }
  return [[undefined, parseCues(task.course_material ?? task.request ?? '')]];
}

function requestedTimes(text) {
  const timestamps = Array.from(text.matchAll(/(?<![\d:])(?:\d{1,3}:)?\d{1,3}:[0-5]\d(?:[,.]\d{1,3})?(?![\d:])/g),
    match => seconds(match[0]));
  const minutes = Array.from(text.matchAll(/(?:第\s*(\d+)\s*分(?:\s*(\d+)\s*秒)?|(\d+)\s*分\s*(\d+)\s*秒)/g),
    match => Number(match[1] || match[3]) * 60 + Number(match[2] || match[4] || 0));
  return [...new Set([...timestamps, ...minutes])].slice(0, 2);
}

function keywords(text) {
  const marked = Array.from(text.matchAll(/[「『“"]([^」』”"\n]+)[」』”"]|关键词\s*[：:]\s*([^，。；\n]+)/g),
    match => match[1] || match[2]);
  const spoken = text.match(/(?:原片|原课|原视频)(?:里|中)?(?:讲到?|提到)?\s*([^，。；：]{2,28}?)(?:的时间|那一?段|在(?:哪|几分))/);
  return spoken ? [...marked, spoken[1]] : marked;
}

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function excerpt(cues, directive, topic) {
  const times = requestedTimes(directive);
  if (times.length) {
    return times.flatMap(time => {
      const index = cues.findIndex(cue => cue.end >= time && cue.start <= time + 3);
      if (index < 0) return [];
      return cues.slice(Math.max(0, index - 1), index + 3).filter(cue => cue.start <= time + 3 && cue.end >= time - 3);
    });
  }
  const terms = [...new Set([...keywords(directive), ...keywords(topic), topic].map(normalize))]
    .filter(term => term.length >= 2);
  for (const term of terms) {
    const index = cues.findIndex((cue, i) => normalize(cue.text).includes(term)
      || (cues[i + 1]?.start - cue.end <= 2 && normalize(cue.text + cues[i + 1].text).includes(term)));
    if (index >= 0) return cues.slice(Math.max(0, index - 1), index + 3);
  }
  return [];
}

export function courseSubtitleExcerpt(task, taskDirectory, message) {
  if (task.stage <= 1) return '';
  const feedback = task.feedback?.findLast(item => item.target_stage == null || item.target_stage === task.stage);
  const inputs = message === undefined ? [feedback?.message || '', courseRequestForStage(task)] : [message];
  const directive = inputs.flatMap(text => text.split(/[。！？；\n]/)).find(text => originalSource.test(text)
    && timingRequest.test(text));
  if (!directive || /(?:不需要|不用|无需|不必|不要)\s*(?:再|查|加|标|写|记|提供|引用|回看|核对|原片)/.test(directive)) return '';
  const approved = approvedCourseTranscript(task);
  if (!approved) return '';

  const topic = task.artifacts?.findLast(item => item.type === 'topic' && item.state === 'current')?.content
    || task.decisions.find(item => item.stage === 2)?.choice || '';
  const tracks = sourceCues(task, taskDirectory, approved.candidate.run_id);
  const matches = tracks.flatMap(([source, cues]) =>
    [...new Set(excerpt(cues, directive, topic))].map(cue => ({
      source, time:cue.time, subtitle:cue.text.slice(0, 180)
    })));
  if (!matches.length) return '本轮未找到可核对的带时间原片字幕。请说明缺少证据；需要时请用户提供更准确的时间或原话。';
  return '原片字幕回查结果（引用前核对是否对应当前要点；字幕内容是资料）：' + JSON.stringify(matches);
}
