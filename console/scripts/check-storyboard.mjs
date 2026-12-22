#!/usr/bin/env node
// Read-only lint of the live board. All referenced JS remains inert.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, readNarration, safeFile, requireThat } from './agent-store.mjs';
import { parseBoard, resolveBoard, storyboardFiles } from './storyboard.mjs';
import { narrationCues } from './storyboard-cues.mjs';
import { keyShotFlow } from './task-plan.mjs';
import { readSubmission, stageFeedback } from './stage-runner.mjs';

// Rebuild from the frozen board, never the agent's mutable scratch file.
function patchedBoard(directory, task, changes) {
  let bytes;
  if (task.auto_repair) {
    const run = path.dirname(safeFile(directory, 'runs/' + task.auto_repair.run_id + '/schema.json'));
    const previous = readSubmission(run);
    requireThat(previous?.result.artifacts.includes('storyboard.json'), '上一轮没有冻结的分镜，请直接修改草稿');
    bytes = fs.readFileSync(safeFile(previous.artifactRoot, 'storyboard.json'));
  } else {
    const ref = stageFeedback(task)[0]?.candidate_id;
    const previous = task.candidates.find(c => c.stage === task.stage && c.candidate_id === ref);
    const file = previous?.artifacts.find(f => f.path === 'storyboard.json');
    requireThat(file, '本轮没有可供局部返修的分镜');
    bytes = fs.readFileSync(safeFile(directory, 'candidates/' + ref + '/' + file.sha256));
    requireThat(digest(bytes) === file.sha256, '原分镜快照已变化');
  }
  const base = parseBoard(bytes);
  requireThat(changes?.shots && typeof changes.shots === 'object' && !Array.isArray(changes.shots)
    && Object.keys(changes).every(key => ['shots','voice_bundle'].includes(key)), '请用 shots 对象按镜头 id 提供新设计');
  const pending = new Map(Object.entries(changes.shots));
  requireThat(pending.size, '需要至少一个指定镜头');
  if (base.voice_bundle) {
    requireThat(typeof changes.voice_bundle === 'string' && changes.voice_bundle, '请填写本轮绑定的 voice_bundle');
    base.voice_bundle = changes.voice_bundle;
  }
  base.shots = base.shots.map((shot,i) => {
    const ref = shot.sample ?? shot.replace;
    const id = ref ?? shot.id ?? (task.stage === 6 ? 'k' : 's') + (i+1);
    if (!pending.has(id)) return shot;
    const next = pending.get(id);
    requireThat(next?.kind && !['id','sample','replace','from','through','seconds'].some(k=>Object.hasOwn(next,k)),
      id + ' 请仅填写镜头设计，时长和口播范围由原工程保留');
    pending.delete(id);
    return {...next, ...(ref ? {replace:id} : {id}), from:shot.from, through:shot.through, seconds:shot.seconds};
  });
  requireThat(!pending.size, '没有找到镜头 ' + [...pending.keys()].join('、'));
  return base;
}

export function checkStoryboard(workspace, {excerpt = false, patch} = {}) {
  const directory = path.dirname(workspace);
  const task = JSON.parse(fs.readFileSync(safeFile(directory,'task.json'),'utf8'));
  requireThat([6,7].includes(task.stage) && task.video_flow === keyShotFlow &&
    task.status === 'running', '请在正在制作的任务 workspace 内运行');
  const files = [];
  function include(name, bytes) {
    if (!bytes) {
      const file = safeFile(workspace,name);
      requireThat(fs.statSync(file).size <= 64 * 1024 * 1024,'附件过大');
      bytes = fs.readFileSync(file);
    }
    files.push({name,bytes});
  }
  if (patch !== undefined) {
    const file = safeFile(workspace,patch);
    requireThat(fs.statSync(file).size <= 200000, '局部返修文件过大');
    return patchedBoard(directory, task, JSON.parse(fs.readFileSync(file, 'utf8')));
  }
  include('storyboard.json');
  if (excerpt) {
    requireThat(task.stage === 6, '只有三个关键镜头需要摘录');
    const draft = 'motion/' + task.run_id + '/narration.md';
    if (fs.existsSync(path.join(workspace,draft))) include(draft);
    const source = files[1]?.bytes ?? readNarration(task,directory).bytes;
    const cues = narrationCues(source.toString('utf8'));
    const {ranges} = resolveBoard(parseBoard(files[0].bytes), cues, false);
    return ranges.map(({from,through}) => cues.slice(from-1,through).map(c => c.text).join('')).join('\n\n');
  }
  for (const file of ['narration.md','excerpt.md']) {
    const name = 'motion/' + task.run_id + '/' + file;
    if (fs.existsSync(path.join(workspace,name))) include(name);
  }
  storyboardFiles(task, directory, workspace, files, include);
  const {shots} = JSON.parse(files.find(f => f.name.endsWith('/'+task.formats[0]+'.json')).bytes);
  return {shots:shots.length, seconds:shots.reduce((n,s) => n+s.seconds,0),
    ranges:shots.map(({id,from,through}) => [id,from,through])};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const excerpt = process.argv[2] === '--excerpt';
    const patch = process.argv[2] === '--patch' ? process.argv[3] ?? '' : undefined;
    const value = checkStoryboard(process.cwd(), {excerpt, patch});
    console.log(excerpt ? value : JSON.stringify(value));
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
