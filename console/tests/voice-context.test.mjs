import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { digest, readNarration, TaskStore } from '../scripts/agent-store.mjs';
import { readMotionNarration, snapshotVoiceInput } from '../scripts/voice-context.mjs';
import { renderMedia } from '../scripts/motion-render.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-context-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace);
  const bytes = Buffer.from('这是已确认的口播。\n');
  const candidate = { candidate_id: randomUUID(), stage: 4, sha256: 'a'.repeat(64),
    artifacts: [{ path: 'narration.md', sha256: digest(bytes) }] };
  const task = { task_id: randomUUID(), run_id: randomUUID(), revision: 2,
    candidates: [candidate], decisions: [{ stage: 4, candidate_id: candidate.candidate_id, sha256: candidate.sha256 }] };
  const directory = path.join(root, 'candidates', candidate.candidate_id);
  fs.mkdirSync(directory, { recursive: true });
  const source = path.join(directory, digest(bytes));
  fs.writeFileSync(source, bytes);
  return { root, workspace, task, source, bytes };
}

test('voice input comes from the approved immutable script, not the newer draft', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.workspace, 'narration.md'), '未确认的草稿');
  const relative = snapshotVoiceInput(f.task, f.root, f.workspace);
  const context = JSON.parse(fs.readFileSync(path.join(f.workspace, relative)));
  assert.equal(context.source_sha256, digest(f.bytes));
  assert.deepEqual(fs.readFileSync(path.join(f.workspace, path.dirname(relative), context.script_file)), f.bytes);
  assert.equal(context.candidate_id, f.task.candidates[0].candidate_id);
});

test('voice snapshot rejects changed bytes and stale approvals', t => {
  const f = fixture(t);
  fs.writeFileSync(f.source, '改过的内容');
  assert.throws(() => snapshotVoiceInput(f.task, f.root, f.workspace), /发生变化/);
  fs.writeFileSync(f.source, f.bytes);
  f.task.decisions[0].sha256 = 'b'.repeat(64);
  assert.throws(() => snapshotVoiceInput(f.task, f.root, f.workspace), /版本不符/);
});

test('tasks without approved narration do not gain a fabricated voice input', t => {
  const f = fixture(t);
  f.task.decisions = [];
  assert.equal(snapshotVoiceInput(f.task, f.root, f.workspace), null);
  assert.equal(fs.existsSync(path.join(f.workspace, 'voice-input')), false);
});

test('imported narration binds its immutable artifact version without a candidate approval', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'imported-voice-context-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const store = new TaskStore(root);
  const text = '# 缓存\n\n缓存能减少重复计算。\n';
  const task = store.create({start_from:'narration', goal:'video', audio_mode:'generate', review_points:['final_preview'],
    inputs:[{type:'narration', content:text}]});
  const run = store.start(task.task_id);
  assert.equal(run.stage, 7);
  assert.deepEqual(run.decisions, []);
  const directory = store.directory(task.task_id);
  const workspace = store.workspace(task.task_id);
  const artifact = run.artifacts.find(item => item.type === 'narration');
  const contextPath = snapshotVoiceInput(run, directory, workspace);
  const context = JSON.parse(fs.readFileSync(path.join(workspace, contextPath)));
  assert.equal(context.confirmed, false);
  assert.equal(context.candidate_id, undefined);
  assert.equal(context.artifact_id, artifact.artifact_id);
  assert.equal(context.artifact_version, artifact.version);
  assert.equal(context.source_sha256, digest(Buffer.from(text)));
  assert.equal(fs.readFileSync(path.join(workspace, path.dirname(contextPath), context.script_file), 'utf8'), text);
  fs.writeFileSync(path.join(directory, artifact.path), '被改变的原稿');
  assert.throws(() => snapshotVoiceInput(run, directory, workspace), /发生变化/);
});

test('requested narration audio must be bound to the imported script before render starts', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'imported-audio-binding-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const store = new TaskStore(root);
  const task = store.create({goal:'video', audio_mode:'generate', formats:['square'], review_points:['final_preview'],
    inputs:[{type:'narration', content:'缓存能减少重复计算。'}]});
  const run = store.start(task.task_id);
  const directory = store.directory(task.task_id);
  const workspace = store.workspace(task.task_id);
  const runDir = path.join(directory, 'runs', run.run_id);
  fs.mkdirSync(runDir, {recursive:true});
  fs.mkdirSync(path.join(workspace, 'motion'), {recursive:true});
  const planPath = path.join(workspace, 'motion', 'square.json');
  const input = {schema_version:2, engine:'mx-studio', width:96, height:96, fps:4,
    scene:'scene.js', assets:[], shots:[{name:'缓存', seconds:1, captions:[]}]};
  fs.writeFileSync(path.join(workspace, 'scene.js'), 'export function createScene() {}');
  fs.writeFileSync(path.join(workspace, 'voice.wav'), '未进入渲染的占位数据');
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify({artifacts:['motion/square.json', 'scene.js', 'voice.wav']}));
  const render = plan => {
    fs.writeFileSync(planPath, JSON.stringify(plan));
    return renderMedia({task:run, directory, workspace, report(){}});
  };

  await assert.rejects(render(input), /需要从本轮口播稿/);
  const artifact = run.artifacts.find(item => item.type === 'narration');
  await assert.rejects(render({...input, audio:'voice.wav', voice_sync:{
    artifact_id:artifact.artifact_id, artifact_version:artifact.version + 1, source_sha256:artifact.sha256,
  }}), /口播版本已过期/);

  const draft = `motion/${run.run_id}/narration.md`;
  fs.mkdirSync(path.dirname(path.join(workspace, draft)));
  fs.writeFileSync(path.join(workspace, draft), '改过的成片稿。');
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify({artifacts:['motion/square.json', 'scene.js', 'voice.wav', draft]}));
  await assert.rejects(render({...input, audio:'voice.wav', voice_sync:{
    artifact_id:artifact.artifact_id, artifact_version:artifact.version, source_sha256:artifact.sha256,
    audio_sha256:digest('未进入渲染的占位数据'),
  }}), /口播版本已过期/);
});

test('key shots and final video each bind a versioned edit, preserving approvals, forks and rewind', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-narration-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const store = new TaskStore(root);
  const task = store.create({goal:'video', formats:['square'], inputs:[{type:'narration', content:'原始稿。'}]});
  const id = task.task_id;
  const directory = store.directory(id);
  const workspace = store.workspace(id);
  const submit = (run, attachments) => {
    const preview = {id:run.stage + '-aaaaaaaa', stage:'scenes',
      directory:`.showreel-progress/revisions/${run.stage}-aaaaaaaa/project`};
    const folder = path.join(directory, 'preview', run.run_id, 'square');
    fs.mkdirSync(path.join(folder, preview.directory), {recursive:true});
    fs.writeFileSync(path.join(folder, preview.directory, 'index.html'), 'test');
    fs.writeFileSync(path.join(folder, '.showreel-progress/status.json'), JSON.stringify({preview}));
    return store.result(id, run.run_id, {kind:'candidate', summary:'预览', content:'口播稿已根据画面修订。',
      choices:[], artifacts:attachments}, {previewRun:run.run_id, revisions:{square:preview.id}, outputs:[]});
  };
  const write = (run, name, text) => {
    const filename = `motion/${run.run_id}/${name}`;
    fs.mkdirSync(path.dirname(path.join(workspace, filename)), {recursive:true});
    fs.writeFileSync(path.join(workspace, filename), text);
    return filename;
  };
  const context = run => JSON.parse(fs.readFileSync(path.join(workspace, snapshotVoiceInput(run, directory, workspace))));
  const full = '先看输入。再做转换。得到结果。';
  const keys = store.start(id);
  const targets = context(keys);
  assert.equal(targets.revision_target.version, 2);
  const draft = write(keys, 'narration.md', full);
  const excerpt = write(keys, 'excerpt.md', '其他内容。\n\n再做转换。\n\n得到结果。');
  const readExcerpt = () => readMotionNarration(keys, directory, workspace, [draft, excerpt]);
  assert.throws(readExcerpt, /三段原文/);
  write(keys, 'excerpt.md', '先看输入。\n\n再做转换。\n\n得到结果。');
  assert.equal(readExcerpt().artifact.artifact_id, targets.excerpt_target.artifact_id);
  const audio = write(keys, 'voice.wav', 'fixture');
  const wait = submit(keys, [draft, excerpt, audio]);
  const candidate = wait.candidate;
  assert.equal(candidate.narration_revision.content, full);
  assert.equal(readNarration(wait, directory).bytes.toString(), '原始稿。');
  const fragment = wait.artifacts.find(item => item.type === 'narration_excerpt');
  assert.equal(fragment.dependencies[0].version, 2);
  assert.equal(wait.artifacts.find(item => item.type === 'audio').dependencies[0].artifact_id, fragment.artifact_id);
  store.answer(id, {candidate_id:candidate.candidate_id, sha256:candidate.sha256});
  const film = store.start(id);
  assert.equal(film.stage, 7);
  assert.equal(readNarration(film, directory).bytes.toString(), full);
  const filmVoice = context(film);
  assert.equal(filmVoice.artifact_version, 2);
  assert.equal(filmVoice.revision_target.version, 3);
  const final = write(film, 'narration.md', '成片口播。');
  assert.equal(readMotionNarration(film, directory, workspace, []).bytes.toString(), full);
  assert.equal(readMotionNarration(film, directory, workspace, [final]).artifact.version, 3);
  submit(film, [final]);
  const review = store.start(id);
  assert.equal(readNarration(review, directory).bytes.toString(), '成片口播。');
  assert.deepEqual(review.artifacts.filter(item => item.type === 'narration').map(item => item.version), [1,2,3]);
  assert.equal(fs.readFileSync(path.join(directory, task.artifacts[0].path), 'utf8'), '原始稿。');
  const retry = {run_id:review.run_id, revision:review.revision, target_stage:7};
  const {task:fork} = store.fork(id, {...retry, client_request_id:randomUUID()});
  assert.equal(readNarration(fork, store.directory(fork.task_id)).bytes.toString(), full);
  const rewind = store.rewind(id, retry);
  assert.equal(readNarration(rewind, directory).bytes.toString(), full);
  const newRun = store.start(id);
  assert.equal(context(newRun).revision_target.version, 4);
});
