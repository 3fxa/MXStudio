import { requireThat as check } from './agent-store.mjs';

// Keep punctuation in literal cue matches. Alignment offsets, however, count
// only the letters and digits read by the voice engine.
export const cueText = s => s.replace(/[“”‘’「」『』"\s]/gu, '');
export const letters = s => s.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

function position(text, key, occurrence) {
  if (occurrence === undefined) return text.lastIndexOf(key);
  let at = -key.length;
  for (let i = 0; i < occurrence; i++) {
    at = text.indexOf(key, at + key.length);
    if (at < 0) break;
  }
  return at;
}

// All emitted times are shot-local fractions. Only the tiny list of animation
// beats enters the frozen plan, not another copy of the alignment transcript.
export function animationTiming(shot, visual, {seconds, captions}, spans, fps, label) {
  const {anchors, cue, cueOccurrence} = shot, {items, focus} = visual;
  check(anchors === undefined || (Array.isArray(anchors) && anchors.length === items.length),
    label + 'anchors 须与 items 等长，自动定位的项填 null');
  check(cue !== undefined || cueOccurrence === undefined, label + 'cueOccurrence 需要同时填写 cue');
  const text = cueText(captions.map(c => c[2]).join(''));
  const frames = Math.round(seconds * fps);
  const fraction = time => Math.max(1, Math.min(frames - 1, Math.round(time * fps))) / frames;
  let offset = 0;
  const ranges = (spans ?? captions).map(([start, end, value, source = 'estimate']) => {
    const from = offset;
    offset += letters(value).length;
    return {from, to:offset, start, end, source};
  });
  function locate(value, occurrence, field, primary = false) {
    check(typeof value === 'string' && value.length <= 80 && !/[\r\n\t]/.test(value) &&
      (occurrence === undefined || (Number.isInteger(occurrence) && occurrence > 0)),
      label + field + ' 需要本镜原话，出现次数从 1 开始');
    const key = cueText(value);
    const at = key && letters(key) ? position(text, key, occurrence) : -1;
    if (at < 0) {
      check(!field, label + field + ' 未匹配到本镜口播，请检查原话和出现次数');
      return null;
    }
    const lo = letters(text.slice(0, at)).length, hi = lo + letters(key).length;
    // For a multi-word cue the final word carries the landing. Never place
    // it halfway through a silence between the first and last words.
    const {from, to, start, end, source} = ranges.find(r => r.to >= hi);
    // Models sometimes quote the whole sentence as the cue. If it ends in
    // the result, time that result, not the midpoint between two options.
    const suffix = primary && items.map(letters).filter(s => s.length >= 2 && letters(key).endsWith(s))
      .sort((a,b) => b.length - a.length)[0];
    const focusStart = suffix ? hi - suffix.length : lo;
    const part = source === 'token' ? .5 : ((Math.max(from, focusStart) + hi) / 2 - from) / (to - from);
    return {time:fraction(start + (end - start) * part), source};
  }
  const matches = items.map((item, i) => {
    const anchor = anchors?.[i];
    if (anchor == null) {
      const repeated = items.indexOf(item) !== items.lastIndexOf(item);
      return locate(item, repeated ? items.slice(0, i + 1).filter(s => s === item).length : undefined);
    }
    const field = 'anchors 第 ' + (i + 1) + ' 项';
    return typeof anchor === 'string' ? locate(anchor, undefined, field)
      : locate(anchor.text, anchor.occurrence, field);
  });
  const target = (focus ?? items.length) - 1;
  const primary = cue === undefined ? matches[target]
    : locate(cue, cueOccurrence, cueOccurrence === undefined ? 'cue' : 'cueOccurrence', true);
  const [start, end] = captions.at(-1);
  const fallback = Math.min(seconds * .85, Math.max(seconds * .66, start + (end - start) * .32));
  return {
    beats:matches.map(m => m?.time ?? null), beatSources:matches.map(m => m?.source ?? null),
    reveal:primary?.time ?? fraction(fallback), revealSource:primary?.source ?? 'fallback',
  };
}
