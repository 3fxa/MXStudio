// A storyboard references immutable narration by cue number. The browser code is
// shipped with the workbench and frozen alongside the data for each revision.
import fs from 'node:fs';
import { digest, readNarration, requireThat as check, safeFile } from './agent-store.mjs';
import { narrationCues } from './storyboard-cues.mjs';
import { animationTiming, cueText } from './storyboard-timing.mjs';
import { checkLogic } from './storyboard-logic.mjs';
import { readBoardVoice, voiceFiles } from './storyboard-voice.mjs';
import { candidateNarration } from './task-artifacts.mjs';

const sizes = {portrait_3_4:[720,960], portrait:[720,1280], landscape:[1280,720], square:[960,960]};
const layouts = {flow:[3,3], choice:[3,3], compare:[4,4], exchange:[4,4], sequence:[2,7], split:[2,7],
  mask:[2,6], weighted:[2,4], custom:[1,12]};
const actors = ['none','opening','farewell','explain','memory','inspiration','emphasis','warning'];
const illustratedLayouts = ['choice','flow','compare','sequence'];
// Match only complete labels. A sentence containing a location still belongs
// in the text row. The author can override any individual match.
const illustrations = {
  school:/^(?:学校|校园)$/,
  playground:/^(?:去|到)?(?:学校|校园|校内)?(?:操场|运动场|田径场|足球场)$/,
  library:/^(?:去|到)?(?:学校|校园|校内|校)?图书馆$/,
  book:/^(?:书|书本|图书|一本书|借书线索|(?:我得|我要)?去?(?:借|还|读|看)(?:一本|本)?书)$/,
};
const illustrationFile = 'storyboard-illustrations.js';
const widthOf = text => [...text].reduce((w, c) => w + (c.codePointAt(0) < 128 ? .6 : 1), 0);
const isLine = (value, max) => typeof value === 'string' && value.trim() &&
  !/[\r\n\t]/.test(value) && widthOf(value) <= max;
const round = t => Math.round(t * 1e6) / 1e6;

export function parseBoard(bytes) {
  check(bytes.length <= 200000, 'storyboard.json 过大，请控制在 200 KB 内');
  let board;
  try { board = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); }
  catch (e) { throw Error('storyboard.json 不是有效 JSON，请修改后重交。' + e.message); }
  check(board?.schema_version === 1 && Array.isArray(board.shots) && board.shots.length >= 1 && board.shots.length <= 60,
    'storyboard.json 需要 schema_version 为 1，shots 包含 1–60 个镜头');
  return board;
}

function illustrate(visual, overrides, label) {
  // Existing hand-positioned overlays own their layout. Authors can opt
  // into the illustrated layout explicitly with an array of nulls.
  if (visual.module && overrides === undefined) return;
  if (!illustratedLayouts.includes(visual.kind)) {
    check(overrides === undefined, label + 'illustrations 仅用于 ' + illustratedLayouts.join('、'));
    return;
  }
  if (overrides !== undefined) {
    check(Array.isArray(overrides) && overrides.length === visual.items.length,
      label + 'illustrations 须与 items 等长，自动匹配的项填 null');
    check(overrides.every(value => value === null || value === 'none' ||
      (typeof value === 'string' && Object.hasOwn(illustrations, value))),
      label + 'illustrations 每项可填 null、none、' + Object.keys(illustrations).join('、'));
  }
  const selected = visual.items.map((item, i) => {
    const choice = overrides?.[i];
    if (choice != null) return choice === 'none' ? null : choice;
    if (visual.kind === 'choice' && i === 0 && /^[“「]?放学后/.test(item)) return 'school';
    return Object.keys(illustrations).find(key => illustrations[key].test(item)) ?? null;
  });
  if (selected.some(Boolean)) visual.illustrations = selected;
}

function diagram(shot, text, label) {
  const {kind, items, note, cue, actor} = shot;
  check(typeof kind === 'string' && Object.hasOwn(layouts, kind), label + 'kind 请选择 ' + Object.keys(layouts).join('、'));
  const [min, max] = layouts[kind];
  const limit = kind === 'mask' ? 3 : ['sequence','split'].includes(kind) ? 5 : 10;
  check(Array.isArray(items) && items.length >= min && items.length <= max &&
    items.every(item => isLine(item, limit)), label + kind + ' 的 items 需要 ' +
    (min === max ? min : min + '–' + max) + ' 个短词，每项不超过 ' + limit + ' 个汉字宽');
  check(note === undefined || isLine(note, 16), label + 'note 要用一句短结论，限 16 个汉字宽');
  check(cue === undefined || (isLine(cue, 25) && cueText(cue) && cueText(text).includes(cueText(cue))), label + 'cue 必须原样出现在本镜口播中');
  check(actor === undefined || actors.includes(actor), label + 'actor 可选 ' + actors.join('、'));
  const visual = {kind, items:items.map(item => item.trim()), note:note?.trim(), actor};
  if (kind === 'custom' || shot.module !== undefined) {
    check(typeof shot.module === 'string' && /^custom\/[\w-]{1,80}\.js$/.test(shot.module),
      label + 'module 必须是 custom/名称.js，名称限 1–80 个英文字母、数字、下划线或连字符');
    visual.module = shot.module;
  }
  illustrate(visual, shot.illustrations, label);
  if (kind === 'sequence' || kind === 'split') {
    check(items.reduce((sum, item) => sum + widthOf(item), 0) <= 15,
      label + '序列过宽，请缩短为总计 15 个汉字宽以内的例子');
  }
  if (kind === 'sequence') {
    const add = shot.add ?? 1;
    check(Number.isInteger(add) && add > 0 && add < items.length && add <= 3,
      label + 'add 是本镜新生成的末尾块数（1–3），至少保留一个已知块');
    visual.add = add;
  } else if (kind === 'choice' && shot.focus !== undefined) {
    check(shot.focus === 2 || shot.focus === 3, label + 'choice 的 focus 只能是 2 或 3，展示并列选项时请省略');
    visual.focus = shot.focus;
  } else if (kind === 'mask' || kind === 'split') {
    check(Number.isInteger(shot.focus) && shot.focus >= 1 && shot.focus <= items.length, label + 'focus 从 1 开始，不能超过词数');
    visual.focus = shot.focus;
  } else if (kind === 'weighted') {
    for (const field of ['values','weights']) {
      const numbers = shot[field];
      check(Array.isArray(numbers) && numbers.length === items.length &&
        numbers.every(n => Number.isFinite(n) && Math.abs(n) <= 999 && round(n) === n &&
          (field !== 'weights' || (n >= 0 && n <= 1))),
      label + field + ' 须与 items 等长，值为数值，权重在 0 到 1 之间');
      visual[field] = numbers;
    }
    check(Math.abs(shot.weights.reduce((a, b) => a + b) - 1) < 1e-6, label + '权重之和须为 1');
  }
  // Keep confirmed shots from older workbenches playable. A rewritten shot
  // goes through the same logic checks as a new one.
  if (kind !== 'custom') checkLogic(visual, shot.relation, text, label);
  return visual;
}

// Use the actual caption intervals, including pauses. Never stretch a voice
// recording to a guessed duration or silently substitute provisional timing.
function shotTiming(cues, fps, seconds, audio, first, last) {
  if (audio) {
    const start = audio.boundaries[first], end = audio.boundaries[last];
    check(Number.isFinite(start) && Number.isFinite(end), '第 ' + (Number.isFinite(start) ? last : first) +
      ' 拍末没有可靠的对齐时间，请合并相邻镜头或重新做词级对齐');
    const rows = audio.captions.filter(c => c.end > start && c.start < end);
    const local = c => [round(Math.max(0, c.start - start)), round(Math.min(c.end, end) - start), c.text];
    const source = ['token','word'].includes(audio.sync?.granularity) ? 'token' : 'phrase';
    const spans = rows.flatMap(c => c.words?.length
      ? c.words.map(w => [...local(w), source]) : [[...local(c), 'phrase']]);
    return {seconds:end - start, captions:rows.map(local), spans};
  }
  const total = cues.reduce((n,c) => n + c.seconds, 0);
  const frames = Math.round((seconds ?? total) * fps);
  // Reserve a readable minimum for every cue (including punctuation) before
  // distributing the remaining frames by speech length. Never borrow from the tail.
  const minimum = cues.map(c => Math.ceil(Math.max(.85, widthOf(c.text)/8) * fps));
  const spare = frames - minimum.reduce((a,b) => a+b, 0);
  let cursor = 0, previous = 0, reserved = 0;
  const captions = cues.map((c,i) => {
    cursor += c.seconds;
    reserved += minimum[i];
    const end = (reserved + Math.round(cursor / total * spare)) / fps;
    const result = [previous, end, c.text];
    previous = end;
    return result;
  });
  if (spare < 0) return {seconds:frames / fps, captions, tooFast:true};
  return {seconds:frames / fps, captions};
}

export function compileShots(board, cues, {full = false, audio, diagrams} = {}) {
  const fps = board.fps ?? 24;
  check(Number.isInteger(fps) && fps >= 12 && fps <= 60, 'fps 须为 12–60 的整数');
  check(cues.length > 0, '没有可朗读的正文，请检查本轮成片稿');
  const parts = board.shots;
  check(parts.length <= 60, '全片不得超过 60 镜，请合并相邻镜头');
  let cursor = (board.from ?? 1) - 1;
  check(Number.isInteger(board.from ?? 1) && cursor >= 0 && cursor < cues.length && (!full || cursor === 0),
    full ? '整片须从第 1 拍开始' : 'from 应为短段起始拍号');
  const first = cursor;
  const target = board.duration;
  check(target === undefined || (Number.isFinite(target) && target >= 1 && target <= 1200), 'duration 须为 1–1200 秒');
  const retime = !audio && target !== undefined;
  let total = 0, elapsed = 0, frames = 0;
  if (retime) total = cues.slice(first, parts.at(-1)?.through).reduce((n,c) => n + c.seconds, 0);
  let previous;
  const shots = parts.map((shot, i) => {
    const label = '第 ' + (i + 1) + ' 镜：';
    const end = shot?.through;
    check(Number.isInteger(end) && end > cursor && end <= cues.length,
      label + 'through 须为 ' + (cursor + 1) + '–' + cues.length + ' 之间的结束拍号');
    const group = cues.slice(cursor, end);
    const visual = diagrams?.[i] ?? diagram(shot, group.map(c => c.text).join(''), label);
    if (!visual.actor) visual.actor = group.some(c => c.speaker === 'xixi') ? 'explain' : 'none';
    const key = JSON.stringify({...visual, note:undefined, actor:undefined});
    check(visual.module || previous !== key, label + '与上一镜演示完全相同，请推进对象状态或合并镜头');
    previous = key;
    if (shot.ids !== undefined) {
      check(Array.isArray(shot.ids) && shot.ids.length === visual.items.length &&
        shot.ids.every(id => id === null || (isLine(id, 40) && id === id.trim())),
      label + 'ids 要与 items 一一对应，用短名称标识对象，自动匹配的项填 null');
      const named = shot.ids.filter(id => id !== null);
      check(new Set(named).size === named.length, label + '同一镜内的对象 ids 不可重复');
      visual.ids = shot.ids;
    }
    check(shot.cut === undefined || typeof shot.cut === 'boolean', label + 'cut 只能是 true 或 false');
    if (shot.cut) visual.cut = true;
    check(shot.seconds === undefined || (Number.isFinite(shot.seconds) && shot.seconds > 0),
      label + 'seconds 应为正数，无固定时长时请省略');
    let seconds = shot.seconds;
    if (retime) {
      check(shot.seconds === undefined, label + '请只选整段 duration 或逐镜 seconds 其中一种计时');
      elapsed += group.reduce((n,c) => n + c.seconds, 0);
      const boundary = Math.round(target * fps * elapsed / total);
      seconds = (boundary - frames) / fps;
      frames = boundary;
    }
    const {spans, ...timing} = shotTiming(group, fps, seconds, audio, cursor, end);
    check(timing.seconds >= 1 && timing.seconds <= 18 && timing.captions.length > 0 && timing.captions.length <= 120,
      label + '时长为 ' + timing.seconds.toFixed(1) + ' 秒，请按语义拆分或合并，每镜 1–18 秒');
    if (!audio) check(!timing.tooFast, label + '字幕过快，请增加时长或省略时长以按原稿估时');
    Object.assign(visual, animationTiming(shot, visual, timing, spans, fps, label));
    const name = shot.name || shot.note || (['choice','custom'].includes(visual.kind)
      ? visual.items[0] : visual.items[0] + ' → ' + visual.items.at(-1));
    cursor = end;
    return {name, ...timing, visual};
  });
  check(!full || cursor === cues.length, '整片未覆盖第 ' + (cursor + 1) + '–' + cues.length + ' 拍，请补齐结尾');
  check(shots.reduce((n,s) => n + s.seconds, 0) <= 1200, '视频总时长超过 1200 秒');
  return {fps, shots};
}

function approvedSample(task) {
  const decision = task.decisions.find(d => d.stage === 6);
  if (decision) return task.candidates.find(c => c.stage === 6 && c.candidate_id === decision.candidate_id && c.sha256 === decision.sha256);
}

function sampleFile(directory, candidate, name) {
  const source = candidate.artifacts.find(f => f.path === name);
  check(/^[a-f0-9]{64}$/.test(source?.sha256), '缺少已确认关键镜头附件 ' + name);
  const bytes = fs.readFileSync(safeFile(directory, 'candidates/' + candidate.candidate_id + '/' + source.sha256));
  check(digest(bytes) === source.sha256, '已确认关键镜头的附件发生变化 ' + name);
  return bytes;
}

export function approvedBoard(task, directory) {
  const candidate = approvedSample(task);
  if (candidate?.artifacts.some(f => f.path === 'storyboard.json'))
    return parseBoard(sampleFile(directory, candidate, 'storyboard.json'));
}

// Static imports are resolved only inside the opaque v2 browser frame. Keep
// the original renderer intact so a later revision can add more modules.
function mixedEntry(names) {
  const imports = names.map((name,i) => 'import {draw as draw' + i + '} from ' + JSON.stringify('../../' + name) + ';');
  const entries = names.map((name,i) => JSON.stringify(name) + ':draw' + i);
  return Buffer.from([
    "import {createScene as storyboard} from './scene.js';", ...imports,
    'const modules = Object.freeze({' + entries.join(',') + '});',
    'export function createScene(options) { return storyboard({...options, modules}); }',
  ].join('\n'));
}

// Source ranges stay in the complete narration's coordinates. The sample's
// local timeline concatenates only the selected ranges, in playback order.
export function resolveBoard(board, cues, full, approved) {
  const remaining = new Map(approved?.shots.map((shot, i) => [shot.id ?? 'k' + (i+1), shot]));
  const ids = new Set(), timeline = [];
  const ranges = [];
  let last = 0;
  if (!full) check(board.shots.length === 3, '分镜须选出三个不同的关键镜头');
  const shots = board.shots.map((entry, i) => {
    const label = '第 ' + (i+1) + ' 镜：';
    check(entry && typeof entry === 'object', label + '分镜无效');
    const key = entry.sample ?? entry.replace;
    const reference = remaining.get(key);
    if (key !== undefined) {
      check(entry.sample === undefined || entry.replace === undefined, label + '请在 sample 和 replace 中选择一种');
      check(full && reference, label + '关键镜头不存在或已重复引用：' + key);
      check(remaining.keys().next().value === key, label + '请按已确认的关键镜头顺序引用');
      remaining.delete(key);
    }
    const shot = entry.sample !== undefined ? {...reference,
      from:entry.from ?? reference.from, through:entry.through ?? reference.through} : reference
      ? {...entry, from:entry.from ?? reference.from, through:entry.through ?? reference.through} : {...entry};
    const id = key ?? shot.id ?? (full ? 's' : 'k') + (i+1);
    check(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !ids.has(id), label + 'id 需为唯一的英文、数字、横线或下划线');
    ids.add(id);
    const from = shot.from ?? last + 1, through = shot.through;
    check(Number.isInteger(from) && from > last && Number.isInteger(through) && through >= from && through <= cues.length,
      label + '请按原稿顺序填写 from 和 through，不能重叠或超出第 ' + cues.length + ' 拍');
    check(!full || from === last + 1, label + '成片须连续覆盖第 ' + (last + 1) + ' 拍');
    if (shot.name !== undefined) check(isLine(shot.name, 60), label + 'name 过长或无效');
    const group = cues.slice(from-1, through);
    timeline.push(...group);
    ranges.push({id, from, through});
    last = through;
    return {...shot, id, ...(board.duration !== undefined && entry.sample ? {seconds:undefined} : {}),
      from, through:timeline.length, ...(i && !full ? {cut:true} : {})};
  });
  check(!remaining.size, '成片缺少关键镜头 ' + [...remaining.keys()].join('、') + '，请按 id 引用');
  check(!full || last === cues.length, '整片未覆盖第 ' + (last+1) + '–' + cues.length + ' 拍');
  return {shots, ranges, timeline};
}

function themeFor(board, approved) {
  const allowed = ['paper','ink','plum','purple','lilac','gold','deepGold','white'];
  const theme = board.theme ?? approved?.theme ?? {};
  check(theme && typeof theme === 'object' && !Array.isArray(theme) &&
    Object.entries(theme).every(([k,v]) => allowed.includes(k) && typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)),
    'theme 只能填写调色板中的 #RRGGBB 色值');
  if (approved) check(allowed.every(k => theme[k] === approved.theme?.[k]), '配色与已确认版本不符，请先返修关键镜头');
  return theme;
}

export function storyboardFiles(task, directory, workspace, files, include) {
  const board = parseBoard(files.find(f => f.name === 'storyboard.json').bytes);
  const dir = 'motion/' + task.run_id + '/';
  const full = task.stage === 7;
  const approved = full ? approvedSample(task) : undefined;
  const sample = approved ? approvedBoard(task, directory) : undefined;
  const theme = themeFor(board, sample);
  const revision = candidateNarration(task, files.map(f => ({path:f.name, bytes:f.bytes})));
  const narration = revision?.content ?? readNarration(task, directory)?.bytes.toString('utf8');
  check(narration, '缺少本轮口播稿');
  const cues = narrationCues(narration);
  const resolved = resolveBoard(board, cues, full, sample);
  // Report independent layout errors together, without making an agent
  // resubmit a long film once per misspelled label or missing focus.
  const errors = [];
  const diagrams = resolved.shots.map((shot,i) => {
    const {from,through} = resolved.ranges[i];
    try { return diagram(shot, cues.slice(from-1,through).map(c => c.text).join(''), '第 ' + (i+1) + ' 镜：'); }
    catch (error) { errors.push(error.message); }
  });
  check(!errors.length, errors.join('\n'));
  const fps = board.fps ?? sample?.fps ?? 24;
  check(task.plan?.audio_mode !== 'generate' || board.voice_bundle, '有声分镜需要 voice_bundle 配音包');
  check(task.plan?.audio_mode !== 'silent' || !board.voice_bundle, '无声任务不能绑定配音包');
  for (const name of voiceFiles(board)) if (!files.some(f => f.name === name)) include(name);
  const audio = board.voice_bundle ? readBoardVoice(board, task, directory, workspace, files, resolved.timeline, fps) : null;
  const {shots} = compileShots({...board, from:1, fps, shots:resolved.shots}, resolved.timeline, {full:true, audio, diagrams});
  const names = new Set();
  shots.forEach((shot,i) => {
    Object.assign(shot, resolved.ranges[i]);
    // A question and its answer can share a prompt. Keep both player labels distinct.
    if (!full && names.has(shot.name.normalize('NFKC').trim())) shot.name += ' · ' + shot.id;
    names.add(shot.name.normalize('NFKC').trim());
  });
  const modules = [...new Set(shots.map(s => s.visual.module).filter(Boolean))];
  check(new Set(modules.map(name => name.toLowerCase())).size === modules.length, '模块名不能仅大小写不同');
  const frozen = new Set(sample ? sample.shots.map(s => s.module) : []);
  const engine = name => sample ? sampleFile(directory, approved, 'motion/' + approved.run_id + '/' + name)
    : fs.readFileSync(new URL('./storyboard-' + name, import.meta.url));
  const scene = dir + (modules.length ? 'mixed.js' : 'scene.js');
  const assets = [dir + illustrationFile, ...modules];
  include(dir + 'scene.js', engine('scene.js'));
  include(dir + illustrationFile, sample ? sampleFile(directory, approved, 'motion/' + approved.run_id + '/' + illustrationFile)
    : fs.readFileSync(new URL('./' + illustrationFile, import.meta.url)));
  if (modules.length) {
    assets.push(dir + 'scene.js');
    include(scene, mixedEntry(modules));
    for (const name of modules) {
      if (frozen.has(name)) {
        const bytes = sampleFile(directory, approved, name);
        const submitted = files.find(f => f.name === name);
        if (submitted) check(digest(bytes) === digest(submitted.bytes), '确认版模块已锁定，修改时请使用新文件名');
        else include(name, bytes);
      } else if (!files.some(f => f.name === name)) include(name);
    }
  }
  if (!files.some(f => f.name === dir + 'storyboard.md')) {
    const lines = shots.map(s => '## ' + s.name + '（' + s.id + '）\n\n第 ' + s.from + '–' + s.through +
      ' 拍 · ' + s.seconds.toFixed(2) + ' 秒\n\n' + s.captions.map(c => c[2]).join(''));
    include(dir + 'storyboard.md', Buffer.from(lines.join('\n\n')));
  }
  for (const format of task.formats) {
    const [width,height] = sizes[format];
    const plan = {schema_version:2, engine:'mx-studio', scene, assets, width, height, fps, shots, theme,
      audio:audio?.path, voice_sync:audio?.sync};
    include(dir + format + '.json', Buffer.from(JSON.stringify(plan)));
  }
}
