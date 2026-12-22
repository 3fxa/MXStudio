import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TaskStore } from '../scripts/agent-store.mjs';
import { prepareStage, stageFeedback } from '../scripts/stage-runner.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const candidate = {kind:'candidate', summary:'已就绪', content:'预览', choices:[], artifacts:[]};

test('film revisions retain feedback across repairs but stop using old drafts after an upstream rewrite', t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-feedback-'));
  t.after(() => fs.rmSync(data, {recursive:true, force:true}));
  const store = new TaskStore(data);
  const {task_id:id} = store.create({goal:'video', audio_mode:'silent',
    inputs:[{type:'narration', content:'缓存能减少重复计算。'}]});
  const stage = run => prepareStage(run, store, root);
  function preview(run) {
    const format = run.formats[0];
    const version = run.revision + '-aaaaaaaa';
    const folder = path.join(store.directory(id), 'preview', run.run_id, format, '.showreel-progress');
    const project = path.join(folder, 'revisions', version, 'project');
    fs.mkdirSync(project, {recursive:true});
    fs.writeFileSync(path.join(project, 'index.html'), 'preview');
    fs.writeFileSync(path.join(folder, 'status.json'), JSON.stringify({preview:{id:version, stage:'scenes'}}));
    return store.result(id, run.run_id, candidate, {previewRun:run.run_id, revisions:{[format]:version}, outputs:[]});
  }
  function revise(run, target, message) {
    const {run_id, revision} = run;
    store.feedback(id, {run_id, revision, target_stage:target, message});
    return store.start(id);
  }
  const first = preview(store.start(id));
  const revisedSample = preview(revise(first, 6, '旧版样片改用三张卡片'));
  store.answer(id, revisedSample.candidate);
  const film = preview(store.start(id));
  const draft = film.candidates.at(-1);
  const repair = revise(store.start(id), 7, '旧版成片保留蓝色背景');
  const prompt = stage(repair).prompt;
  assert.ok(prompt.includes(draft.candidate_id));
  assert.match(prompt, /旧版成片保留蓝色背景/);
  store.repair(id, repair.run_id, '字幕越界');
  const retry = store.start(id);
  assert.match(stage(retry).prompt, /旧版成片保留蓝色背景/);

  const writing = revise(retry, 4, '换一个例子');
  fs.writeFileSync(path.join(store.workspace(id), 'narration.md'), '缓存像一个书架。');
  store.result(id, writing.run_id, {...candidate, artifacts:['narration.md']});
  const newSample = store.start(id);
  assert.doesNotMatch(stage(newSample).prompt, /旧版样片/);
  const accepted = preview(newSample);
  store.answer(id, accepted.candidate);
  const newFilm = store.start(id);
  const updated = stage(newFilm);
  assert.ok(updated.prompt.includes(accepted.candidate.candidate_id));
  assert.ok(!updated.prompt.includes(draft.candidate_id));
  assert.doesNotMatch(updated.prompt, /旧版成片/);
  assert.deepEqual(stageFeedback(newFilm), []);
  assert.equal(newFilm.feedback.length, 3);
  const voice = path.join(updated.workspace, 'voice-input', newFilm.run_id, 'narration.md');
  assert.equal(fs.readFileSync(voice, 'utf8'), '缓存像一个书架。');
  assert.match(stage(revise(newFilm, 7, '新版书架加一层')).prompt, /新版书架加一层/);
});

test('retrying an upstream stage resets downstream feedback without changing legacy tasks', () => {
  const feedback = [{target_stage:7, revision:2, message:'旧意见'}];
  const task = {video_flow:'mx-studio-key-shots', stage:7, feedback, events:[{stage:7,type:'retry',revision:3}]};
  assert.deepEqual(stageFeedback(task), feedback);
  task.events.push({stage:6,type:'retry',revision:4});
  assert.deepEqual(stageFeedback(task), []);
  assert.deepEqual(stageFeedback({...task,video_flow:'mx-studio-short-preview'}), feedback);
});
