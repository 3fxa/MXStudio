import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { loadChromium, launch } from '../../vendor/motion-showreel/scripts/lib/browser.mjs';
import { courseUrl, hasSubtitleCues, readCourse } from '../scripts/course-input.mjs';
import { courseSubtitleExcerpt } from '../scripts/course-subtitle-excerpt.mjs';
import { courseTranscriptPath } from '../public/production-workflow.mjs';
import { renderMedia } from '../scripts/motion-render.mjs';
import { videoPreviewProgress } from '../scripts/video-preview-progress.mjs';
import { TaskStore, digest } from '../scripts/agent-store.mjs';
import { createAgentApi } from '../scripts/agent-api.mjs';
import { makePrompt, prepareStage, resultSchema, freezeFinalSubmission, recordTopicPrompt } from '../scripts/stage-runner.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const candidate = (content = '真实测试夹具，不代表模型产出') => ({ kind:'candidate', summary:'待审阅', content, choices:[], artifacts:[] });
function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xixi-agent-test-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true })); return root;
}

function approveTranscript(store, intake) {
  const {task_id, run_id} = intake;
  const transcript = courseTranscriptPath(run_id);
  const file = path.join(store.workspace(task_id), transcript);
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, '已确认逐字稿。\n');
  const {candidate: approved} = store.result(task_id, run_id, {...candidate(), artifacts:[transcript]});
  return store.answer(task_id, {candidate_id:approved.candidate_id, sha256:approved.sha256}).task;
}

test('attention is emitted once per real candidate or blocked run', t => {
  const store = new TaskStore(temporary(t));
  const notifications = [];
  store.on('attention', event => {
    const saved = store.get(event.task_id);
    notifications.push([event.type, saved.status, event.run_id]);
  });

  const run = store.start(store.create({request:'课程原文'}).task_id);
  store.progress(run.task_id,run.run_id,{message:'正在整理',client_event_id:'progress'});
  assert.deepEqual(notifications, []);
  const result = candidate();
  const ready = store.result(run.task_id,run.run_id,result);
  store.result(run.task_id,run.run_id,result);
  assert.deepEqual(notifications, [['candidate','waiting',run.run_id]]);

  store.answer(run.task_id,ready.candidate);
  const next = store.start(run.task_id);
  store.fail(next.task_id,next.run_id,'需要扫码','bilibili_login_required');
  assert.throws(() => store.fail(next.task_id,next.run_id,'迟到的失败回报'), /已结束或版本已过期/);
  assert.deepEqual(notifications, [['candidate','waiting',run.run_id],['failed','failed',next.run_id]]);

  const retry = store.start(next.task_id);
  store.cancel(retry.task_id,retry);
  const bootstrap = store.start(store.create({request:'示例'}, {provenance:{bootstrap:true}}).task_id);
  store.result(bootstrap.task_id,bootstrap.run_id,candidate());
  assert.equal(notifications.length,2);
});

test('course input preserves the selected public Bilibili part', () => {
  assert.equal(courseUrl('课程 https://www.bilibili.com/video/BV123abc/?p=2&from=ignore'), 'https://www.bilibili.com/video/BV123abc?p=2');
  assert.equal(courseUrl('直接提供原文'),null);
});

test('persisted production tasks resume review under the current workflow identifier', t => {
  const root = temporary(t);
  const store = new TaskStore(root);
  const task = store.start(store.create({request:'历史课程'}).task_id);
  const waiting = store.result(task.task_id, task.run_id, candidate());
  const record = path.join(store.directory(task.task_id), 'task.json');
  const historical = JSON.parse(fs.readFileSync(record, 'utf8'));
  assert.equal(historical.workflow, 'mxstudio-materials-v1');
  historical.workflow = 'codex-materials-v1';
  historical.provider = 'former-runner';
  fs.writeFileSync(record, JSON.stringify(historical));
  const reopened = new TaskStore(root);
  const restored = reopened.get(task.task_id);
  assert.equal(restored.workflow, 'mxstudio-materials-v1');
  assert.equal(restored.candidate.candidate_id, waiting.candidate.candidate_id);
  reopened.answer(task.task_id, waiting.candidate);
  const next = reopened.start(task.task_id);
  assert.equal(next.provider, 'host');
  assert.equal(next.stage, 2);
  assert.match(prepareStage(next, reopened, repositoryRoot).prompt, /<workbench-topic-skill /);
});

test('waiting legacy style candidates continue to keyframes after restart', t => {
  const root = temporary(t);
  const store = new TaskStore(root);
  const task = store.create({request:'测试旧任务'});
  task.stage = 5;
  task.status = 'waiting';
  task.candidate = {candidate_id:'old-style', stage:5};
  task.candidates.push(task.candidate);
  store.write(task);
  const updated = new TaskStore(root).get(task.task_id);
  assert.equal(updated.stage, 6);
  assert.equal(updated.status, 'idle');
  assert.equal(updated.candidate, null);
  assert.equal(updated.candidates[0].candidate_id, 'old-style');
  assert.equal(updated.events.at(-1).type, 'style_stage_removed');
});

test('planned tasks serve unmodified imports and resume automatic progression', async t => {
  const root = temporary(t);
  const uiToken = 'ui-test-token';
  const launches = [];
  const runnerFactory = () => ({ launch: (task, options) => launches.push({...task, options}), async close() {} });
  let api = createAgentApi({root, repositoryRoot, uiToken, runnerFactory});
  const server = http.createServer((req,res) => api.handle(req,res,new URL(req.url,'http://localhost')));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => { await api.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = (route, input, token = uiToken) => fetch(origin + route, {
    method:input ? 'POST' : 'GET', headers:{'X-Workbench-Token':token, 'Content-Type':'application/json'},
    body:input ? JSON.stringify(input) : undefined,
  });
  const content = ' 缓存命中，直接使用已有数据。\r\n';
  const imported = await call('/api/tasks', {
    start_from:'narration', goal:'narration', inputs:[{type:'narration', content}], auto_start:true,
  });
  assert.equal(imported.status, 201);
  const {task:script} = await imported.json();
  assert.equal(script.status, 'complete');
  assert.deepEqual(script.decisions, []);
  assert.equal(launches.length, 0);
  const inputPath = `/api/tasks/${script.task_id}/inputs/${script.artifacts[0].artifact_id}`;
  assert.equal((await call(inputPath, undefined, 'wrong')).status, 401);
  const download = await call(inputPath);
  assert.equal(download.status, 200);
  assert.equal(await download.text(), content);
  fs.writeFileSync(path.join(api.store.directory(script.task_id), script.artifacts[0].path), 'changed');
  assert.equal((await call(inputPath)).status, 409);

  const course = await call('/api/tasks', {course_material:'缓存课程', goal:'topics', auto_start:true});
  assert.equal(course.status, 201);
  const {task:intake} = await course.json();
  assert.equal(intake.status, 'running');
  assert.equal(intake.stage, 1);
  const {task:idle} = await (await call('/api/tasks', {course_material:'另一个课程', goal:'topics'})).json();
  const advanced = api.store.result(intake.task_id, intake.run_id, candidate());
  assert.equal(advanced.status, 'idle');
  await api.close();
  api = createAgentApi({root, repositoryRoot, uiToken, runnerFactory, automaticLuna:true});
  await nextTurn();
  assert.equal(launches[1].options.automaticLuna, true);
  assert.deepEqual(launches.map(task => [task.task_id, task.stage]), [[intake.task_id, 1], [intake.task_id, 2]]);
  assert.equal(api.store.get(idle.task_id).status, 'idle');
  assert.deepEqual(api.store.get(intake.task_id).decisions, []);

  const {task:savedScript} = await (await call('/api/tasks', {
    progression:'manual', start_from:'narration', inputs:[{type:'narration',content}], auto_start:true,
  })).json();
  assert.equal(savedScript.status, 'complete');
  assert.equal(savedScript.next.goal, 'video');
  assert.equal(savedScript.run_id, null);
  assert.equal(launches.length, 2);
  const nextPath = `/api/tasks/${savedScript.task_id}/continue`;
  const settings = {run_id:savedScript.run_id, revision:savedScript.revision, audio_mode:'silent', review_points:[]};
  const continued = await call(nextPath, settings);
  assert.equal(continued.status, 200);
  const {task:production} = await continued.json();
  assert.equal(production.task_id, savedScript.task_id);
  assert.equal(production.stage, 7);
  assert.equal(production.status, 'running');
  assert.equal(production.plan.goal, 'video');
  assert.deepEqual(production.decisions, []);
  const retried = await call(nextPath, settings);
  assert.equal(retried.status, 200);
  assert.equal((await retried.json()).duplicate, true);
  assert.equal(launches.length, 3);
});

test('planned video progress displays the scheduled results and their readiness', () => {
  const task = {
    stage:8, status:'waiting', decisions:[], accepted:[{stage:7}], events:[],
    plan:{steps:[7,8,9], goal:'video'},
  };
  const media = {stages:[{id:'scenes', done:2, total:2}], preview:{id:'review-result', stage:'review'}};
  const progress = videoPreviewProgress(task, media, false);
  assert.equal(progress.current, 'review');
  assert.deepEqual(progress.stages.map(({id, status}) => [id, status]), [['scenes','ready'],['review','waiting'],['delivery','pending']]);
  assert.equal(progress.stages[0].done, 2);
  assert.equal(progress.stages[2].name, '导出视频与工程');
  assert.equal(progress.preview, media.preview);
  assert.deepEqual(task.decisions, []);
  const publishing = videoPreviewProgress({...task, stage:10, status:'running',
    plan:{progression:'manual', steps:[7,8,9,10], goal:'publishing_materials'},
    accepted:[{stage:7}, {stage:8}, {stage:9}],
  }, media, false);
  assert.equal(publishing.current, 'publishing');
  assert.deepEqual(publishing.stages.slice(-2).map(({name, status}) => [name,status]),
    [['导出视频与工程','ready'],['发布材料','running']]);
});

test('feedback from the imported narration step revises the script in the same task', async t => {
  const uiToken = 'ui-test-token';
  const api = createAgentApi({root:temporary(t), repositoryRoot, uiToken});
  const server = http.createServer((req,res) => api.handle(req,res,new URL(req.url,'http://localhost')));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => { await api.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = async (pathname, input) => {
    const response = await fetch(origin + pathname, {
      method:input === undefined ? 'GET' : 'POST', headers:{'X-Workbench-Token':uiToken, 'Content-Type':'application/json'},
      body:input === undefined ? undefined : JSON.stringify(input),
    });
    assert.ok(response.ok, `${pathname} ${response.status}: ${response.ok ? '' : await response.text()}`);
    return response;
  };
  const original = '这段开场后再介绍缓存。\r\n';
  const {task:saved} = await (await call('/api/tasks', {
    start_from:'narration', progression:'manual', inputs:[{type:'narration',content:original}],
  })).json();
  const base = `/api/tasks/${saved.task_id}`;
  assert.equal(saved.status,'complete');
  assert.equal(saved.run_id,null);
  const {task:video} = await (await call(base + '/continue', {
    run_id:saved.run_id, revision:saved.revision, audio_mode:'silent', review_points:[],
  })).json();
  assert.equal(video.stage,7);
  const {task:revision} = await (await call(base + '/feedback', {
    run_id:video.run_id, revision:video.revision, target_stage:4, message:'请精简开头。',
  })).json();
  assert.equal(revision.task_id,saved.task_id);
  assert.equal(revision.stage,4);
  assert.equal(revision.status,'running');
  assert.notEqual(revision.run_id,video.run_id);
  assert.equal(revision.run_inputs[0].sha256, saved.artifacts[0].sha256);
  const {stage:work} = await (await call(base + '/host-stage')).json();
  assert.match(work.prompt,/精简开头/);
  assert.deepEqual(work.required_artifacts,['narration.md']);
  const revisedText = '我们先看缓存怎样命中。';
  fs.writeFileSync(path.join(work.workspace,'narration.md'),revisedText);
  await call(base + '/host-stage', {run_id:revision.run_id, result:{...candidate(revisedText),artifacts:['narration.md']}});
  let current;
  for (let attempt = 0; attempt < 80; attempt++) {
    ({task:current} = await (await call(base)).json());
    if (current.status !== 'running') break;
    await new Promise(resolve => setTimeout(resolve,25));
  }
  assert.equal(current.status,'complete',current.error);
  assert.equal(current.stage,4);
  assert.equal(current.next.goal,'video');
  assert.equal(current.candidates.find(item=>item.run_id===revision.run_id).content,revisedText);
  const originalFile = await call(`${base}/inputs/${saved.artifacts[0].artifact_id}`);
  assert.equal(await originalFile.text(),original);
  const {task:restartedVideo} = await (await call(base + '/continue', {
    run_id:current.run_id, revision:current.revision, audio_mode:'silent', review_points:[],
  })).json();
  assert.equal(restartedVideo.stage,7);
  assert.equal(restartedVideo.run_inputs[0].sha256,digest(revisedText));
});

test('confirmed playable sample is frozen and passed to full production', async t => {
  const store = new TaskStore(temporary(t));
  const task = store.create({request:'讲解缓存', formats:['portrait_3_4']});
  for (const stage of [1, 2, 3]) {
    const item = {candidate_id:randomUUID(), stage, sha256:'a'.repeat(64), artifacts:[]};
    task.candidates.push(item);
    task.decisions.push({stage, candidate_id:item.candidate_id, sha256:item.sha256});
  }
  task.stage = 4;
  store.write(task);
  const workspace = store.workspace(task.task_id);
  fs.writeFileSync(path.join(workspace, 'narration.md'), '缓存能减少重复计算。');
  const scriptRun = store.start(task.task_id);
  const script = store.result(task.task_id, scriptRun.run_id, {...candidate(), artifacts:['narration.md']}).candidate;
  store.answer(task.task_id, {candidate_id:script.candidate_id, sha256:script.sha256});
  const run = store.start(task.task_id);
  assert.equal(run.stage, 6);
  assert.match(makePrompt(run, repositoryRoot, workspace), /代表性动态短段/);
  const runDir = path.join(store.directory(task.task_id), 'runs', run.run_id);
  const motionDir = path.join(workspace, 'motion', run.run_id);
  fs.mkdirSync(motionDir, {recursive:true});
  fs.mkdirSync(runDir, {recursive:true});
  const scene = 'motion/' + run.run_id + '/scene.js';
  const plan = 'motion/' + run.run_id + '/portrait_3_4.json';
  const source = 'export function createScene({ctx,width,height}) { return {render(t) {ctx.clearRect(0,0,width,height);ctx.fillRect(t*10,0,width/3,height/3);}}; }';
  fs.writeFileSync(path.join(workspace, scene), source);
  fs.writeFileSync(path.join(workspace, plan), JSON.stringify({schema_version:2, engine:'mx-studio',
    scene, assets:[], width:96, height:128, fps:4,
    shots:[{name:'缓存', seconds:1, captions:[[0,1,'缓存能减少重复计算。']]}]}));
  const submission = {...candidate(), artifacts:[scene, plan]};
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(submission));
  const media = await renderMedia({task:run, workspace, directory:store.directory(task.task_id), report(){}});
  const status = JSON.parse(fs.readFileSync(path.join(store.directory(task.task_id), 'preview', run.run_id, 'portrait_3_4', '.showreel-progress/status.json'), 'utf8'));
  assert.equal(status.stages.find(item => item.id === 'scenes').status, 'waiting');
  const sample = store.result(task.task_id, run.run_id, submission, media).candidate;
  assert.equal(sample.preview_run, run.run_id);
  assert.ok(sample.motion_revision);
  store.answer(task.task_id, {candidate_id:sample.candidate_id, sha256:sample.sha256});
  fs.writeFileSync(path.join(workspace, scene), 'changed after approval');
  const production = store.start(task.task_id);
  prepareStage(production, store, repositoryRoot);
  assert.equal(fs.readFileSync(path.join(workspace, 'approved-sample', sample.candidate_id, scene), 'utf8'), source);
  const fork = store.fork(task.task_id, {run_id:production.run_id, revision:production.revision,
    target_stage:7, client_request_id:randomUUID()}).task;
  assert.equal(fork.decisions.find(item => item.stage === 6).candidate_id, sample.candidate_id);
  assert.ok(fs.existsSync(path.join(store.directory(fork.task_id), 'preview', run.run_id, 'portrait_3_4', '.showreel-progress/status.json')));
  const draft = 'motion/' + production.run_id + '/portrait_3_4.json';
  fs.mkdirSync(path.dirname(path.join(workspace, draft)), {recursive:true});
  fs.copyFileSync(path.join(workspace, plan), path.join(workspace, draft));
  store.fail(task.task_id, production.run_id, 'iteration limit');
  const resumed = prepareStage(store.start(task.task_id), store, repositoryRoot);
  assert.ok(resumed.prompt.includes(JSON.stringify({path:draft, shots:1})));
});

test('a subtitle-backed course requires this run’s reading and topics use its approved snapshot', async t => {
  const store = new TaskStore(temporary(t));
  const request = '课程 https://www.bilibili.com/video/BV123abc/?p=2';
  const raw = '1\n00:00:01,000 --> 00:00:03,000\n这里讲缓存命中\n';
  assert.ok(hasSubtitleCues(`lecture.srt\n${raw}`));
  assert.ok(hasSubtitleCues('WEBVTT\n\n00:01.000 --> 00:03.000 align:start\n这里讲缓存命中'));
  assert.equal(hasSubtitleCues('课程中的 00:01 出现了缓存命中。'), false);

  const initial = store.start(store.create({ request }).task_id);
  const id = initial.task_id;
  const workspace = store.workspace(id);
  const initialRun = path.join(store.directory(id), 'runs', initial.run_id);
  const source = path.join(initialRun, 'course', 'course.zh.srt');
  fs.mkdirSync(path.dirname(source), { recursive: true });
  fs.writeFileSync(source, raw);
  assert.throws(() => store.result(id, initial.run_id, candidate()), /本轮资料正文/);

  const firstArtifact = courseTranscriptPath(initial.run_id);
  fs.mkdirSync(path.dirname(path.join(workspace, firstArtifact)), { recursive: true });
  assert.match(makePrompt(initial, repositoryRoot, workspace), /自主选择工具/);
  fs.writeFileSync(path.join(workspace, firstArtifact), '## 缓存命中\n\n这里讲缓存命中。\n');
  store.result(id, initial.run_id, { ...candidate(), artifacts: [firstArtifact] });
  store.feedback(id, { run_id: initial.run_id, revision: initial.revision, target_stage: 1, message: '调整分段' });
  const revised = store.start(id);
  const runDirectory = path.join(store.directory(id), 'runs', revised.run_id);
  const reused = await readCourse(request, runDirectory, new AbortController().signal, {
    previousRunDirectory: initialRun,
    session: { credential: () => assert.fail('Previously saved subtitles should be used before login') },
  });
  assert.equal(reused.hasSubtitles, true);
  assert.match(reused.context, /\?p=2/);
  assert.equal(fs.readFileSync(path.join(runDirectory, 'course', 'course.zh.srt'), 'utf8'), raw);
  assert.throws(() => store.result(id, revised.run_id, { ...candidate(), artifacts: [firstArtifact] }), /本轮资料正文/);

  const revisedArtifact = courseTranscriptPath(revised.run_id);
  const revisedFile = path.join(workspace, revisedArtifact);
  fs.mkdirSync(path.dirname(revisedFile), { recursive: true });
  fs.writeFileSync(revisedFile, ' \n');
  assert.throws(() => store.result(id, revised.run_id, { ...candidate(), artifacts: [revisedArtifact] }), /内容为空/);
  const markdown = '## 缓存命中\n\n这里讲缓存命中。\n\n确认命中之后，就能读取缓存中的数据。\n';
  fs.writeFileSync(revisedFile, markdown);
  const { candidate: current } = store.result(id, revised.run_id, { ...candidate(), artifacts: [revisedArtifact] });
  const { task: next } = store.answer(id, { candidate_id: current.candidate_id, sha256: current.sha256 });
  fs.writeFileSync(revisedFile, '尚未确认的改动');
  const snapshot = path.join(store.directory(id), 'candidates', current.candidate_id, current.artifacts[0].sha256);
  assert.equal(fs.readFileSync(snapshot, 'utf8'), markdown);
  assert.ok(makePrompt(next, repositoryRoot, workspace).includes(snapshot));
  const { task:fork } = store.fork(id, { run_id:next.run_id, revision:next.revision,
    target_stage:2, client_request_id:randomUUID() });
  const forkDirectory = store.directory(fork.task_id);
  const copiedSubtitles = path.join(forkDirectory, 'runs', revised.run_id, 'course', 'course.zh.srt');
  assert.equal(fs.readFileSync(copiedSubtitles, 'utf8'), raw);
  const copiedTranscript = path.join(forkDirectory, 'candidates', current.candidate_id, current.artifacts[0].sha256);
  assert.equal(fs.readFileSync(copiedTranscript, 'utf8'), markdown);
  const forkPrompt = makePrompt(fork, repositoryRoot, store.workspace(fork.task_id), [copiedSubtitles]);
  assert.ok(forkPrompt.includes(copiedTranscript));
  assert.ok(!forkPrompt.includes(copiedSubtitles));
  fs.writeFileSync(copiedSubtitles, '分叉字幕');
  assert.equal(fs.readFileSync(path.join(runDirectory, 'course', 'course.zh.srt'), 'utf8'), raw);
  assert.deepEqual(store.get(id), next);

  const imported = store.start(store.create({ request: raw }).task_id);
  assert.throws(() => store.result(imported.task_id, imported.run_id, candidate()), /本轮资料正文/);
});

test('confirmed transcripts replace inline subtitles while preserving user directions', t => {
  const store = new TaskStore(temporary(t));
  const directions = '制作一条 60 秒竖屏视频。';
  const audience = '面向初学者。';
  const subtitle = '课堂演示：生成 10 个选题。';
  const srt = '1\r\n00:00:01,000 --> 00:00:03,000\r\n' + subtitle
    + '\r\n\r\n2\r\n00:00:03,000 --> 00:00:05,000\r\n第二段原字幕';
  const vtt = 'WEBVTT\n\nNOTE 原字幕备注\n\ncue-1\n00:01.000 --> 00:03.000 align:start\n' + subtitle
    + '\n\n00:03.000 --> 00:05.000\n第二段原字幕';
  for (const [subtitles, topicCount] of [[srt, 3], ['lecture.vtt\n' + vtt, 20], ['lecture.srt\n' + srt, 3]]) {
    const brief = topicCount === 20 ? directions : '生成 3 个选题。\n' + directions;
    const request = [brief, subtitles, audience].join('\n\n');
    const intake = store.start(store.create({request}).task_id);
    const id = intake.task_id;
    const workspace = store.workspace(id);
    assert.ok(makePrompt(intake, repositoryRoot, workspace).includes(subtitle));
    approveTranscript(store, intake);
    const started = store.start(id);
    assert.equal(started.topic_count, topicCount);
    for (const stage of [2, 4, 9]) {
      const prompt = makePrompt({...started, stage}, repositoryRoot, workspace);
      const data = JSON.parse(prompt.split('\n').at(-1).replace(/^任务资料：/, ''));
      assert.equal(data.request, brief + '\n\n' + audience);
      assert.doesNotMatch(prompt, /第二段原字幕|cue-1|原字幕备注/);
    }
    assert.equal(store.get(id).request, request);
    store.feedback(id, {run_id:started.run_id, revision:started.revision, target_stage:1, message:'修订逐字稿'});
    assert.ok(makePrompt(store.start(id), repositoryRoot, workspace).includes(subtitle));
  }
});

test('later stages only receive timed subtitle excerpts when asking for the original source', t => {
  const store = new TaskStore(temporary(t));
  const task = store.create({request:'做一个 60 秒视频。\n\n1\n00:00:01,000 --> 00:00:03,000\n原字幕里的开场。'
    + '\n\n2\n00:51:44,000 --> 00:51:46,000\n原字幕里的实例名 Node 01。'});
  const intake = store.start(task.task_id);
  approveTranscript(store, intake);
  const started = store.start(task.task_id);
  const directory = store.directory(task.task_id);
  const normal = prepareStage(started, store, repositoryRoot).prompt;
  assert.doesNotMatch(normal, /原片字幕回查结果|Node 01/);
  assert.equal(courseSubtitleExcerpt(started, directory, '不用标注原片时间点。'), '');

  store.feedback(task.task_id, {run_id:started.run_id, revision:started.revision, target_stage:2,
    message:'请核对原片第 51 分 45 秒的原话。'});
  const next = store.start(task.task_id);
  const withExcerpt = prepareStage(next, store, repositoryRoot).prompt;
  assert.match(withExcerpt, /原片字幕回查结果.*00:51:44,000.*Node 01/);
  assert.doesNotMatch(withExcerpt, /原字幕里的开场/);
  assert.match(courseSubtitleExcerpt(next, directory, '请核对原片 99:59。'), /未找到可核对/);

  const source = path.join(directory, 'runs', intake.run_id, 'course', 'course.zh.vtt');
  fs.mkdirSync(path.dirname(source), {recursive:true});
  fs.writeFileSync(source, 'WEBVTT\n\n00:06.000 --> 00:08.000\n这里讲交叉\n\n00:08.000 --> 00:09.000\n注意力的数据流\n');
  const byKeyword = courseSubtitleExcerpt(next, directory, '请查原片里「交叉注意力」的时间点。');
  assert.match(byKeyword, /00:06\.000.*这里讲交叉.*00:08\.000.*注意力的数据流/);
  assert.doesNotMatch(byKeyword, /Node 01/);
  assert.equal(courseSubtitleExcerpt(next, directory, '查原片讲交叉注意力那一段。'), byKeyword);
  const withTopic = {...next, decisions:[...next.decisions, {stage:2, choice:'用「交叉注意力」读原句'}]};
  assert.equal(courseSubtitleExcerpt(withTopic, directory, '标一下已选题目的原片时间。'), byKeyword);
  fs.renameSync(source, source.replace('course.zh', 'course.source-1.zh'));
  fs.writeFileSync(source.replace('course.zh', 'course.source-2.zh'), 'WEBVTT\n\n00:06.000 --> 00:08.000\n第二段视频的原话\n');
  const both = courseSubtitleExcerpt(next, directory, '请核对原片 00:07 的原话。');
  assert.match(both, /"source":"1".*这里讲交叉.*"source":"2".*第二段视频的原话/);
});

test('course material and production instructions stay separate from intake to later stages', async t => {
  const store = new TaskStore(temporary(t));
  const course = '1\n00:51:44,000 --> 00:51:46,000\n老师举例说，生成 20 个选题。';
  const brief = '生成 3 个选题。额外要求：用竖屏。';
  const intake = store.start(store.create({request:brief, course_material:course, goal:'topics', review_points:['course_outline']}).task_id);
  const id = intake.task_id;
  const workspace = store.workspace(id);
  const prepared = prepareStage(intake, store, repositoryRoot);
  const intakeData = JSON.parse(makePrompt(intake, repositoryRoot, workspace).split('\n').at(-1));
  assert.equal(intakeData.course_material, course);
  assert.equal(intakeData.request, brief);
  const input = await readCourse(intake.course_material, prepared.runDir, new AbortController().signal);
  assert.equal(input.hasSubtitles, true);
  assert.throws(() => store.result(id, intake.run_id, candidate()), /本轮资料正文/);
  const next = approveTranscript(store, intake);
  const {task:fork} = store.fork(id, {run_id:next.run_id, revision:next.revision, target_stage:2, client_request_id:randomUUID()});
  const started = store.start(fork.task_id);
  const prompt = makePrompt(started, repositoryRoot, store.workspace(fork.task_id));
  assert.equal(started.topic_count, 3);
  assert.equal(started.course_material, course);
  assert.match(prompt, /额外要求：用竖屏/);
  assert.doesNotMatch(prompt, /课程资料.*00:51:44|生成 20 个选题/);
  assert.match(courseSubtitleExcerpt(started, store.directory(fork.task_id), '请核对原片 51:45 的原话。'), /生成 20 个选题/);
});

test('gates bind to candidate versions, approvals are idempotent, feedback invalidates downstream', t => {
  const store = new TaskStore(temporary(t));
  let task = store.create({ request:'课程测试' }); const id = task.task_id;
  task = store.start(id); const firstRun = task.run_id;
  assert.throws(() => store.start(id), /状态不能启动/);
  task = store.result(id, firstRun, candidate());
  assert.equal(task.status, 'waiting'); assert.equal(task.stage, 1);
  assert.throws(() => store.answer(id, { candidate_id:'stale', sha256:task.candidate.sha256 }), /过期/);
  const answer = { candidate_id:task.candidate.candidate_id, sha256:task.candidate.sha256 };
  assert.equal(store.answer(id, answer).task.stage, 2);
  assert.equal(store.answer(id, answer).duplicate, true);
  task = store.start(id);
  assert.throws(() => store.result(id, firstRun, candidate('迟到结果')), /过期/);
  store.feedback(id, { run_id:task.run_id, revision:task.revision, target_stage:1, message:'改成另一个方向', time_seconds:12.5, shot:'s01' });
  task = store.start(id); assert.equal(task.stage, 1); assert.equal(task.decisions.length, 0);
  assert.throws(() => store.answer(id, answer), /过期/);
  const restored = new TaskStore(store.root).get(id);
  assert.equal(restored.status, 'interrupted'); assert.equal(restored.feedback[0].time_seconds, 12.5);
  assert.deepEqual(restored.events.map(e => e.event_id), restored.events.map((_, i) => i + 1));
});

test('choice required, attachment snapshots are immutable, unsafe paths are rejected', t => {
  const store = new TaskStore(temporary(t)); const task = store.start(store.create({ request:'选择测试' }).task_id);
  const workspace = store.workspace(task.task_id); fs.writeFileSync(path.join(workspace,'draft.md'), '第一版');
  assert.throws(() => store.result(task.task_id, task.run_id, { ...candidate(), artifacts:['../task.json'] }), /路径/);
  fs.symlinkSync(store.directory(task.task_id), path.join(workspace,'linked'), 'junction');
  assert.throws(() => store.result(task.task_id, task.run_id, { ...candidate(), artifacts:['linked/task.json'] }), /符号链接/);
  const result = store.result(task.task_id, task.run_id, { ...candidate(), choices:['甲','乙'], artifacts:['draft.md'] });
  const c = result.candidate;
  fs.writeFileSync(path.join(workspace,'draft.md'), '第二版');
  assert.equal(fs.readFileSync(path.join(store.directory(task.task_id),'candidates',c.candidate_id,c.artifacts[0].sha256),'utf8'), '第一版');
  assert.throws(() => store.answer(task.task_id, { candidate_id:c.candidate_id, sha256:c.sha256 }), /请选择/);
  assert.equal(store.answer(task.task_id, { candidate_id:c.candidate_id, sha256:c.sha256, choice:'甲' }).task.decisions[0].choice, '甲');
});

test('demo research feedback starts one real task with the reviewed example and comment', async t => {
  const root = temporary(t);
  const launches = [];
  const api = createAgentApi({ root, repositoryRoot, uiToken:'ui-test-token', runnerFactory:() => ({
    jobs:new Map(), availability:() => ({ id:'host', available:true }),
    launch(task) { launches.push(task); }, async stop() {}, async close() {},
  }) });
  const server = http.createServer((req,res) => api.handle(req,res,new URL(req.url,'http://localhost')));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => { await api.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const url = `http://127.0.0.1:${server.address().port}/api/tasks/demo-feedback`;
  const input = { topic:0, message:'加入缓存占用显存的具体例子', client_request_id:'c29c66bf-5fd7-4500-b4e8-162c33afcf01' };
  const send = async (data, token='ui-test-token') => {
    const response = await fetch(url,{ method:'POST', headers:{'X-Workbench-Token':token,'Content-Type':'application/json'}, body:JSON.stringify(data) });
    return { status:response.status, body:await response.json() };
  };
  assert.equal((await send(input,'wrong')).status,401);
  assert.equal((await send({...input,topic:1})).status,400);
  const first = await send(input);
  assert.equal(first.status,200);
  assert.equal(first.body.task.status,'running');
  assert.equal(first.body.task.stage,3);
  assert.equal(first.body.task.provenance.kind,'demo-feedback');
  assert.equal(first.body.task.decisions.length,2);
  assert.equal(first.body.task.decisions[1].choice,'KV Cache：大模型如何记住上下文？');
  assert.equal(first.body.task.feedback[0].message,input.message);
  const example = first.body.task.candidates.find(c => c.candidate_id === first.body.task.feedback[0].candidate_id);
  assert.match(example.summary,/示例研究计划/);
  assert.match(example.content,/为什么接着生成一个 token/);
  assert.match(example.content,/演示读取与追加缓存/);
  assert.match(example.content,/注意力匹配和访存仍然存在/);
  assert.match(example.content,/用空间换取一部分重复计算的减少/);
  assert.equal(launches.length,1);
  const repeated = await send(input);
  assert.equal(repeated.body.task.task_id,first.body.task.task_id);
  assert.equal(launches.length,1);
  assert.equal((await send({...input,message:'另一条意见'})).status,409);
  assert.equal(api.store.list().length,1);
  const recover = { ...input, client_request_id:'dfec842b-8143-4311-a0dd-781c7952b254' };
  const originalStart = api.store.start.bind(api.store);
  api.store.start = (id, options) => {
    if (id === recover.client_request_id && !options?.example) throw Error('模拟启动中断');
    return originalStart(id, options);
  };
  assert.equal((await send(recover)).status,400);
  assert.equal(api.store.get(recover.client_request_id).status,'cancelled');
  api.store.start = originalStart;
  const resumed = await send(recover);
  assert.equal(resumed.body.task.stage,3);
  assert.equal(resumed.body.task.status,'running');
  assert.equal(resumed.body.task.feedback.length,1);
  assert.equal(launches.length,2);
  await send(recover);
  assert.equal(launches.length,2);
});

test('from course to a downloadable package, with frame and preview approvals', async t => {
  const store = new TaskStore(temporary(t));
  const task = store.create({request:'离线集成测试',formats:['portrait','landscape'],platforms:['xhs','bili']});
  delete task.video_flow;
  store.write(task);
  const id = task.task_id, workspace = store.workspace(id);
  const refs = ['a','b','c'].map(tag => tag + '_t4.00.png');
  for (const ref of refs) fs.copyFileSync(path.join(repositoryRoot,'console/public/motion/style-examples',ref),path.join(workspace,ref));
  fs.writeFileSync(path.join(workspace,'narration.md'),'这是已确认的口播。');
  const audio = path.join(workspace, 'voice.wav');
  const tone = spawnSync('ffmpeg', ['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=16000:duration=1','-c:a','pcm_s16le',audio], {windowsHide:true});
  assert.equal(tone.status, 0, tone.stderr?.toString());
  const audioHash = digest(fs.readFileSync(audio));
  for (const platform of task.platforms) fs.writeFileSync(path.join(workspace,'copy-'+platform+'.md'),'标题：缓存\n正文：复用数据。');
  for (const format of task.formats) {
    const [width,height] = format === 'portrait' ? [90,160] : [160,90];
    fs.writeFileSync(path.join(workspace,'scene.js'), `export function createScene({ctx,width,height}) { return {render(t) {ctx.fillStyle='white';ctx.fillRect(0,0,width,height);ctx.fillStyle='blue';ctx.fillRect(10+t*12,20,20,20);}}; }`);
    fs.writeFileSync(path.join(workspace,'motion',format+'.json'),JSON.stringify({schema_version:2,engine:'mx-studio',scene:'scene.js',assets:[],width,height,fps:4,shots:[{name:'缓存',seconds:1,captions:[]}]}));
  }
  let approved;
  for (const stage of [1, 2, 3, 4, 6, 7, 8, 9]) {
    const run=store.start(id), input=candidate('阶段 '+stage);
    assert.equal(run.stage,stage);
    if (stage===4) input.artifacts=['narration.md'];
    if (stage===2) {
      input.choices = Array.from({ length:run.topic_count }, (_, index) => `选题 ${index + 1}`);
      input.choice_details = input.choices.map((_, index) => `测试夹具的第 ${index + 1} 个知识点。`);
      assert.throws(() => store.result(id, run.run_id, { ...input, choices: input.choices.slice(0, 4) }), /20 个不同/);
      assert.throws(() => store.result(id, run.run_id, { ...input, choice_details: [] }), /一段对应/);
    }
    let media;
    if (stage===6) {
      assert.throws(()=>store.result(id,run.run_id,input),/关键帧/);
      {
        input.artifacts=['first.svg','last.png'];
        fs.writeFileSync(path.join(workspace,'first.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><circle cx="20" cy="40" r="12" fill="blue"/></svg>');
        fs.writeFileSync(path.join(workspace,'last.png'),Buffer.concat([fs.readFileSync(path.join(workspace,refs[1])),Buffer.from('last frame')]));
        const runDir=path.join(store.directory(id),'runs',run.run_id);
        fs.mkdirSync(runDir,{recursive:true});
        fs.writeFileSync(path.join(runDir,'stills.json'),JSON.stringify(['first.svg']));
        media=await renderMedia({task:run,workspace,directory:store.directory(id),approved,report(){}});
        assert.throws(()=>store.result(id,run.run_id,{...input,artifacts:['first.svg']},media),/至少两张/);
      }
    }
    if (stage===7) {
      const runDir=path.join(store.directory(id),'runs',run.run_id);
      fs.mkdirSync(runDir,{recursive:true});
      const resultFile=path.join(runDir,'result.json');
      fs.writeFileSync(resultFile,JSON.stringify(input));
      await assert.rejects(renderMedia({task:run,workspace,directory:store.directory(id),approved,report(){}}), /本轮附件/);
      // Retrying can submit a previous draft path; the new frozen snapshot binds its version.
      const relative='motion/'+randomUUID()+'/portrait.json';
      const draft=path.join(workspace,'motion/portrait.json');
      fs.mkdirSync(path.dirname(path.join(workspace,relative)),{recursive:true});
      fs.copyFileSync(draft,path.join(workspace,relative));
      fs.writeFileSync(draft,'{}');
      input.artifacts=[relative,'motion/landscape.json','scene.js','voice.wav'];
      fs.writeFileSync(resultFile,JSON.stringify({...input,artifacts:[...input.artifacts,'motion/portrait.json']}));
      await assert.rejects(renderMedia({task:run,workspace,directory:store.directory(id),approved,report(){}}), /一份 portrait/);
      fs.writeFileSync(resultFile,JSON.stringify(input));
      const planFile=path.join(workspace,relative), plan=JSON.parse(fs.readFileSync(planFile));
      plan.audio='voice.wav';
      plan.voice_sync={candidate_id:'old-script',audio_sha256:audioHash};
      fs.writeFileSync(planFile,JSON.stringify(plan));
      await assert.rejects(renderMedia({task:run,workspace,directory:store.directory(id),approved,report(){}}), /口播版本已过期/);
      plan.voice_sync.candidate_id=run.decisions.find(item=>item.stage===4).candidate_id;
      plan.voice_sync.audio_sha256='0'.repeat(64);
      fs.writeFileSync(planFile,JSON.stringify(plan));
      await assert.rejects(renderMedia({task:run,workspace,directory:store.directory(id),approved,report(){}}), /音轨版本不符/);
      plan.voice_sync.audio_sha256=audioHash;
      fs.writeFileSync(planFile,JSON.stringify(plan));
    }
    if (stage>=7) {
      assert.throws(()=>store.result(id,run.run_id,input),/渲染校验/);
      media=await renderMedia({task:run,workspace,directory:store.directory(id),approved,report(){}});
    }
    if (stage===9) {
      fs.writeFileSync(path.join(workspace,'narration.md'),'工作目录里另有一份未确认草稿。');
      input.artifacts=['copy-xhs.md','copy-bili.md','narration.md','unused.md'];
      assert.throws(()=>store.result(id,run.run_id,{...input,artifacts:[]},media),/缺少/);
      assert.throws(() => store.playbackSettings(id, 1), /导出倍速已锁定/);
      for (const output of media.outputs.filter(file=>file.path.endsWith('.mp4'))) {
        const probe = spawnSync('ffprobe', ['-v','error','-show_entries','stream=codec_type,duration','-of','json',output.file]);
        assert.equal(probe.status, 0, probe.stderr?.toString());
        const {streams} = JSON.parse(probe.stdout);
        assert.equal(Number(streams.find(stream=>stream.codec_type==='video').duration), .5);
        if (output.path === 'video-portrait.mp4')
          assert.ok(Math.abs(Number(streams.find(stream=>stream.codec_type==='audio').duration) - .5) < .1);
      }
    }
    approved=store.result(id,run.run_id,input,media).candidate;
    if (stage===6) assert.deepEqual(approved.artifacts.filter(file=>/\.png$/.test(file.path)).map(file=>file.path), ['keyframe-01.png','last.png']);
    if (stage===7) {
      const renderedAudio=path.join(store.directory(id),'preview',run.run_id,'portrait','.showreel-progress/revisions',media.revisions.portrait,'project/audio/final.wav');
      assert.equal(digest(fs.readFileSync(renderedAudio)),audioHash);
    }
    if (stage===4) {
      assert.notEqual(input.content, '这是已确认的口播。');
      assert.equal(approved.content, '这是已确认的口播。');
    }
    if (stage === 8) {
      assert.deepEqual(store.playbackSettings(id), {rate:1,editable:true});
      assert.throws(() => store.playbackSettings(id, 1.3), /倍速/);
      store.playbackSettings(id, 2);
    }
    const next=store.answer(id,{candidate_id:approved.candidate_id,sha256:approved.sha256,choice:input.choices[0] || ''});
    if (stage === 8) assert.equal(next.task.decisions.find(decision=>decision.stage===8).playback_rate, 2);
    assert.equal(next.task.status,stage===9?'complete':'idle');
    if (stage === 4) {
      const historical = store.get(id);
      delete historical.video_flow;
      store.write(historical);
    }
  }
  assert.equal(approved.artifacts[0].path,'MXStudio.zip');
  const zip=fs.readFileSync(path.join(store.directory(id),'candidates',approved.candidate_id,approved.artifacts[0].sha256));
  const packageFiles = ['video-portrait.mp4','video-landscape.mp4','cover.png','copy-xhs.md','copy-bili.md'];
  assert.deepEqual(Object.keys(unzipSync(zip)), packageFiles);
  assert.deepEqual(approved.artifacts.map(file=>file.path), ['MXStudio.zip', ...packageFiles]);
  assert.throws(()=>store.start(id),/不能启动/);
  const completed = store.get(id);
  const fromCompleted = target_stage => store.fork(id, { run_id:completed.run_id, revision:completed.revision,
    target_stage, client_request_id:randomUUID() }).task;
  const approvedFilm = completed.candidates.find(item => item.stage === 7);
  const originalPreview = path.join(store.directory(id), 'preview', approvedFilm.preview_run, 'portrait');
  const statusFile = path.join(originalPreview,'.showreel-progress/status.json');
  const originalState = JSON.parse(fs.readFileSync(statusFile,'utf8'));
  assert.ok(originalState.shots.length > 0);
  const shot = originalState.shots[0], laterId = '9999999999999-f0110a00';
  const later = { ...shot.preview, id:laterId, directory:'.showreel-progress/revisions/'+laterId+'/project' };
  fs.cpSync(path.join(originalPreview,shot.preview.directory), path.join(originalPreview,later.directory), {recursive:true});
  originalState.shots[0] = { ...shot, preview:later };
  originalState.previews.push(later);
  fs.writeFileSync(statusFile, JSON.stringify(originalState));
  const forkedReview = fromCompleted(8);
  const reviewRoot = path.join(store.directory(forkedReview.task_id), 'preview', approvedFilm.preview_run, 'portrait');
  const reviewState = JSON.parse(fs.readFileSync(path.join(reviewRoot,'.showreel-progress/status.json'), 'utf8'));
  assert.equal(reviewState.preview.id, approvedFilm.motion_revisions.portrait);
  assert.equal(reviewState.shots.length, originalState.shots.length);
  assert.equal(reviewState.shots[0].preview.id, shot.preview.id);
  assert.deepEqual(reviewState.previews.map(item => item.id), [...reviewState.shots.map(item => item.preview.id), approvedFilm.motion_revisions.portrait]);
  assert.ok(reviewState.shots.every(item => fs.existsSync(path.join(reviewRoot,item.preview.directory,'index.html'))));
  assert.equal(fs.existsSync(path.join(reviewRoot,later.directory)),false);
  const fork = fromCompleted(9);
  assert.deepEqual(fork.decisions, completed.decisions.filter(decision => decision.stage < 9));
  assert.ok(fork.candidates.every(item => item.stage < 9));
  const forkDirectory = store.directory(fork.task_id), forkWorkspace = store.workspace(fork.task_id);
  for (const platform of fork.platforms) fs.writeFileSync(path.join(forkWorkspace, 'copy-'+platform+'.md'), '分叉发布文案');
  const forkRun = store.start(fork.task_id);
  const forkPreview = fork.candidates.find(item => item.stage === 8);
  const forkMedia = await renderMedia({ task:forkRun, workspace:forkWorkspace, directory:forkDirectory, approved:forkPreview, report(){} });
  const forkPackage = store.result(fork.task_id, forkRun.run_id, { ...candidate(),
    artifacts:fork.platforms.map(platform => 'copy-'+platform+'.md') }, forkMedia).candidate;
  const ownZip = fs.readFileSync(path.join(forkDirectory,'candidates',forkPackage.candidate_id,forkPackage.artifacts[0].sha256));
  assert.equal(Buffer.from(unzipSync(ownZip)['copy-xhs.md']).toString('utf8'), '分叉发布文案');
  assert.deepEqual(Object.keys(unzipSync(ownZip)), packageFiles);
  assert.deepEqual(store.get(id), completed);
  assert.deepEqual(fs.readFileSync(path.join(store.directory(id),'candidates',approved.candidate_id,approved.artifacts[0].sha256)),zip);
  store.rewind(id,{run_id:completed.run_id,revision:completed.revision,target_stage:6});
  const rerun = store.start(id);
  assert.equal(rerun.stage,6);
  assert.deepEqual(rerun.decisions,completed.decisions.filter(decision => decision.stage < 6));
  assert.deepEqual(rerun.candidates,completed.candidates);
  assert.deepEqual(fs.readFileSync(path.join(store.directory(id),'candidates',approved.candidate_id,approved.artifacts[0].sha256)),zip);
});

test('host submission, SSE replay, feedback, retry and forks use the current task run', async t => {
  const root = temporary(t);
  const api = createAgentApi({root, repositoryRoot, uiToken:'ui-test-token'});
  assert.throws(() => createAgentApi({ root, repositoryRoot }), /已有/);
  const server = http.createServer((req,res) => {
    if (req.url === '/preview-test') {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      res.end('<!doctype html><iframe id="preview"></iframe>');
      return;
    }
    api.handle(req,res,new URL(req.url,'http://localhost'));
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async () => { await api.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = async (route, body, token='ui-test-token') => {
    const response = await fetch(origin+route, { method:body === undefined ? 'GET':'POST', headers:{ 'X-Workbench-Token':token, 'Content-Type':'application/json' }, ...(body === undefined ? {}:{body:JSON.stringify(body)}) });
    return { status:response.status, ...(await response.json()) };
  };
  assert.equal((await call('/api/tasks', undefined,'wrong')).status,401);
  const longRequest = '课'.repeat(50_000) + '\u0001'.repeat(50_000);
  assert.ok(Buffer.byteLength(JSON.stringify({ request:longRequest })) > 256_000);
  const longTask = await call('/api/tasks', { request:longRequest });
  assert.equal(longTask.status, 201);
  assert.ok(longTask.task.request === longRequest);
  const tooLong = await call('/api/tasks', { request:longRequest + '课' });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.error, /最多 10 万字/);

  const created = await call('/api/tasks',{request:'集成夹具'}); const id = created.task.task_id, base = `/api/tasks/${id}`;
  const running = await call(base+'/start',{}); const runId = running.task.run_id;
  assert.equal((await call(base+'/start',{})).status,409);
  const submission = {run_id:runId, result:candidate()};
  const stage = (await call(base+'/host-stage')).stage;
  submission.result.artifacts = [`course/${runId}/content-summary.md`];
  fs.writeFileSync(path.join(stage.workspace, submission.result.artifacts[0]), '集成测试的内容总结');
  assert.equal(stage.run_id, runId);
  assert.equal(stage.task_id, id);
  assert.match(stage.prompt, /只执行第 1 步/);
  assert.equal((await call(base+'/host-stage',undefined,'wrong')).status,401);
  assert.equal((await call(base+'/host-stage',submission,'wrong')).status,401);
  const shotProgress = {message:'第一镜已自查',client_event_id:'shot1'};
  api.store.progress(id, runId, shotProgress);
  const events = api.store.get(id).events.length;
  api.store.progress(id, runId, shotProgress);
  assert.equal(api.store.get(id).events.length,events);
  const abort = new AbortController();
  const stream = await fetch(origin+base+'/events?after=2',{ headers:{'X-Workbench-Token':'ui-test-token'}, signal:abort.signal });
  const reader = stream.body.getReader(); const frame = new TextDecoder().decode((await reader.read()).value);
  assert.match(frame,/第一镜已自查/); assert.doesNotMatch(frame, /"type":"created"/); abort.abort();
  assert.equal((await call(base+'/host-stage',submission)).status,202);
  const {task:waiting} = await call(base);
  assert.equal(waiting.status, 'waiting');
  const approval = {candidate_id:waiting.candidate.candidate_id, sha256:waiting.candidate.sha256};
  assert.equal((await call(base+'/approve',approval,'wrong')).status,401);
  const approved = await call(base+'/approve',approval);
  assert.equal(approved.task.stage,2);
  assert.equal((await call(base+'/approve',approval)).task.run_id,approved.task.run_id);
  assert.equal((await call(base+'/host-stage',submission)).status,409);
  const next = api.store.get(id);
  await call(base+'/feedback',{run_id:next.run_id,revision:next.revision,target_stage:1,message:'返修课程要求'});
  assert.notEqual((await call(base+'/host-stage')).stage.run_id, next.run_id);
  const active = api.store.get(id);
  assert.equal(active.feedback.at(-1).candidate_id, approval.candidate_id);
  const retry = { run_id:active.run_id, revision:active.revision, target_stage:1 };
  assert.equal((await call(base+'/retry', {...retry,target_stage:2})).status,400);
  const retried = await call(base+'/retry',retry);
  assert.equal(retried.status,200);
  assert.equal(retried.task.status,'running');
  assert.equal(retried.task.stage,1);
  assert.notEqual(retried.task.run_id,active.run_id);
  assert.deepEqual(retried.task.feedback,active.feedback);
  assert.equal((await call(base+'/retry',retry)).status,409);
  assert.equal((await call(base+'/cancel',{run_id:active.run_id,revision:active.revision})).status,409);
  assert.equal(api.store.get(id).status,'running');
  assert.equal((await call(base+'/host-stage',{run_id:active.run_id,result:candidate()})).status,409);
  const original = api.store.get(id);
  const fork = { run_id:original.run_id, revision:original.revision, target_stage:1, client_request_id:randomUUID() };
  assert.equal((await call(base+'/fork',fork,'wrong')).status,401);
  assert.equal((await call(base+'/fork',{...fork,revision:fork.revision-1})).status,409);
  assert.equal((await call(base+'/fork',{...fork,target_stage:2})).status,400);
  const branched = await call(base+'/fork',fork);
  assert.equal(branched.status,201);
  assert.equal(branched.task.task_id,fork.client_request_id);
  assert.equal(branched.task.status,'running');
  assert.equal(branched.task.provenance.parent_task_id,id);
  assert.notEqual(branched.task.run_id,original.run_id);
  const replay = await call(base+'/fork',fork);
  assert.equal(replay.status,200);
  assert.equal(replay.duplicate,true);
  assert.equal(replay.task.run_id,branched.task.run_id);
  assert.deepEqual(api.store.get(id),original);
  assert.equal((await call(base+'/host-stage')).stage.run_id,original.run_id);
  const forkRoute = '/api/tasks/'+branched.task.task_id+'/host-stage';
  assert.equal((await call(forkRoute,{run_id:original.run_id,result:candidate()})).status,409);
  assert.equal((await call(forkRoute)).stage.run_id,branched.task.run_id);
  assert.equal((await call(base+'/motion',{})).status,400);
  const sample = api.store.create({request:'制作代表短段', formats:['portrait']});
  sample.stage = 6;
  sample.decisions = [{stage:4}];
  api.store.write(sample);
  const sampleRun = api.store.start(sample.task_id);
  const sampleRoute = '/api/tasks/' + sample.task_id;
  const sampleView = await call(sampleRoute+'/motion',{format:'portrait',view_stage:6});
  assert.equal(sampleView.status,200);
  const progressUrl = new URL('/api/progress',sampleView.url);
  const readProgress = async () => (await fetch(progressUrl)).json();
  const initial = await readProgress();
  assert.equal(initial.current,'sample');
  assert.equal(initial.preview,null);
  assert.deepEqual(initial.stages.map(s=>s.name),['口播稿','代表短段','完整视频制作','整片审阅','材料包导出']);
  assert.deepEqual(initial.stages.map(s=>s.status),['ready','running','pending','pending','pending']);
  api.store.progress(sample.task_id,sampleRun.run_id,{message:'正在制作第二镜',client_event_id:'scene-2'});
  assert.equal((await readProgress()).stages[1].message,'正在制作第二镜');
  assert.equal((await call(sampleRoute+'/motion-state')).progress.stages[1].message,'正在制作第二镜');
  api.store.fail(sample.task_id,sampleRun.run_id,'场景文件缺失');
  const failedSample = (await readProgress()).stages[1];
  assert.equal(failedSample.status,'failed');
  assert.equal(failedSample.message,'场景文件缺失');
  assert.equal((await fetch(progressUrl,{headers:{Origin:'https://example.org'}})).status,403);
  // Style and keyframe review use an empty, task-specific native progress view.
  // It must not present the example video as an output of this task.
  let videoTask = api.store.get(id);
  videoTask.stage = 5;
  delete videoTask.video_flow;
  videoTask.formats = ['portrait', 'landscape'];
  api.store.write(videoTask);
  const styleMotion = await call(base+'/motion',{format:'portrait'});
  assert.equal(styleMotion.status,200);
  assert.match(styleMotion.url,/^http:\/\/127\.0\.0\.1:\d+\/progress$/);
  let earlyProgress = await (await fetch(new URL('/api/progress',styleMotion.url))).json();
  assert.equal(earlyProgress.preview,null);
  assert.equal(earlyProgress.artifacts.length,0);
  assert.equal((await call(base+'/motion',{format:'square'})).status,400);
  assert.equal((await call(base+'/motion',{format:'portrait',view_stage:6})).status,400);
  const otherFormat = await call(base+'/motion',{format:'landscape'});
  assert.notEqual(otherFormat.url,styleMotion.url);

  const images = ['a','b','c'].map((letter,index) => {
    const name = `style-${index}.png`;
    fs.copyFileSync(path.join(repositoryRoot,'console/public/motion/style-examples',letter+'_t4.00.png'),path.join(api.store.workspace(id),name));
    return name;
  });
  const styleCandidate = api.store.result(id,videoTask.run_id,{
    ...candidate('风格参考'),choices:['甲','乙','丙'],artifacts:images,
  }).candidate;
  async function awaitArtifacts(url, count, ready = () => true) {
    for (let attempt=0; attempt<100; attempt++) {
      const state = await (await fetch(new URL('/api/progress',url))).json();
      if (state.artifacts.length === count && ready(state)) return state;
      await new Promise(resolve => setTimeout(resolve,20));
    }
    throw Error('Motion 素材未同步');
  }
  earlyProgress = await awaitArtifacts(styleMotion.url,3);
  assert.ok(earlyProgress.artifacts.every(item => item.stage === 'style' && item.type === 'image'));
  assert.equal(earlyProgress.artifacts.at(-1).name,'风格 1 · 甲');
  const firstImage = await fetch(new URL(earlyProgress.artifacts.at(-1).url,styleMotion.url));
  assert.equal(digest(Buffer.from(await firstImage.arrayBuffer())),styleCandidate.artifacts[0].sha256);
  const scriptUrl = new URL('/__showreel-editor/progress.js',styleMotion.url);
  assert.equal((await fetch(scriptUrl,{headers:{Origin:'http://example.com'}})).status,403);
  assert.equal((await fetch(scriptUrl,{method:'POST'})).status,405);
  const browser = await launch(await loadChromium(path.join(repositoryRoot,'console')));
  try {
    const page = await browser.newPage();
    await page.goto(origin+'/preview-test');
    await page.locator('#preview').evaluate((element,url) => { element.src=url; },styleMotion.url);
    const progressFrame = page.frameLocator('#preview');
    assert.equal(await progressFrame.locator('.topbar .brand').count(), 0);
    const displayedImage = progressFrame.locator('#artifact-content img');
    await displayedImage.waitFor({state:'attached'});
    const selectedHash = styleCandidate.artifacts[1].sha256;
    await page.locator('#preview').evaluate((element,sha256) => {
      element.contentWindow.postMessage({type:'mxstudio-preview-style',sha256},new URL(element.src).origin);
    },selectedHash);
    await page.waitForTimeout(1200);
    assert.match(await displayedImage.getAttribute('src'),new RegExp(selectedHash));
    assert.equal(await progressFrame.locator('#artifact-view').getAttribute('hidden'),null);
    assert.equal(api.store.get(id).status,'waiting');
    assert.equal(api.store.get(id).decisions.some(decision=>decision.stage===5),false);
  } finally { await browser.close(); }
  videoTask = api.store.answer(id,{candidate_id:styleCandidate.candidate_id,sha256:styleCandidate.sha256,choice:'甲'}).task;
  earlyProgress = await awaitArtifacts(styleMotion.url,3,state=>state.stages.find(stage=>stage.id==='style').status==='ready');
  assert.equal(earlyProgress.artifacts.at(-1).name,'风格 1 · 甲');
  videoTask = api.store.start(id);
  const frameNames = ['frame-1.png','frame-2.png'];
  frameNames.forEach((name,index) => {
    const original=fs.readFileSync(path.join(api.store.workspace(id),images[index]));
    fs.writeFileSync(path.join(api.store.workspace(id),name),Buffer.concat([original,Buffer.from(name)]));
  });
  fs.writeFileSync(path.join(api.store.workspace(id),'storyboard.md'),'两镜分镜说明。');
  const framesCandidate = api.store.result(id,videoTask.run_id,{
    ...candidate('本片关键帧'),artifacts:[...frameNames,'storyboard.md'],
  }).candidate;
  const frameMotion = await call(base+'/motion',{format:'portrait',view_stage:6});
  assert.notEqual(frameMotion.url,styleMotion.url);
  earlyProgress = await awaitArtifacts(frameMotion.url,2);
  assert.deepEqual(earlyProgress.artifacts.map(item => item.name),frameNames.map((name,index) => `关键帧 ${index+1} · ${name}`));
  assert.equal(styleMotion.url,(await call(base+'/motion',{format:'portrait',view_stage:5})).url);
  assert.equal((await awaitArtifacts(styleMotion.url,3)).artifacts.at(-1).name,'风格 1 · 甲');

  // A returned stage no longer displays a superseded, unconfirmed candidate.
  api.store.feedback(id,{run_id:videoTask.run_id,revision:videoTask.revision,target_stage:5,message:'换一种风格'});
  await awaitArtifacts(styleMotion.url,0);
  await awaitArtifacts(frameMotion.url,0);
  videoTask = api.store.start(id);
  const revisedStyle = api.store.result(id,videoTask.run_id,{
    ...candidate('新风格参考'),choices:['甲','乙','丙'],artifacts:images,
  }).candidate;
  earlyProgress = await awaitArtifacts(styleMotion.url,3,state=>state.stages.find(stage=>stage.id==='style').status==='waiting');
  assert.equal(earlyProgress.artifacts.at(-1).name,'风格 1 · 甲');
  videoTask = api.store.answer(id,{candidate_id:revisedStyle.candidate_id,sha256:revisedStyle.sha256,choice:'乙'}).task;
  earlyProgress = await awaitArtifacts(styleMotion.url,3,state=>state.stages.find(stage=>stage.id==='style').status==='ready');
  assert.equal(earlyProgress.artifacts.at(-1).name,'风格 2 · 乙');
  assert.equal(earlyProgress.artifacts.length,3);
  videoTask = api.store.get(id);
  videoTask.stage = 6;
  videoTask.candidate = framesCandidate;
  api.store.write(videoTask);
  assert.equal((await call(base+'/motion',{format:'portrait'})).url,frameMotion.url);

  // The film's actual run receives its own progress source, retained for review.
  videoTask.stage = 7;
  videoTask.status = 'running';
  api.store.write(videoTask);
  const videoMotion = await call(base+'/motion',{format:'portrait'});
  assert.notEqual(videoMotion.url,styleMotion.url);
  earlyProgress = await (await fetch(new URL('/api/progress',videoMotion.url))).json();
  assert.equal(earlyProgress.preview,null);
  const videoRun = videoTask.run_id;
  videoTask.stage = 8;
  videoTask.decisions.push({stage:7,candidate_id:'approved-film'});
  videoTask.candidates.push({candidate_id:'approved-film',preview_run:videoRun});
  api.store.write(videoTask);
  assert.equal((await call(base+'/motion',{format:'portrait'})).url,videoMotion.url);
  const legacy = api.store.get(id); delete legacy.workflow; api.store.write(legacy);
  const motion = await call(base+'/motion',{});
  assert.match(motion.url,/^http:\/\/127.0.0.1:\d+\/progress$/);
  const progress = await (await fetch(new URL('/api/progress',motion.url))).json();
  assert.equal(progress.preview,null); // No placeholder film pretending to be a result.
  assert.equal((await call(base+'/cancel',{run_id:legacy.run_id,revision:legacy.revision})).status,200);
  assert.equal(api.store.get(id).status,'cancelled');
});

test('stage submissions requires explicit structure and safe artifacts before freezing', t => {
  const root = temporary(t);
  const runDir=path.join(root,'run'), workspace=path.join(root,'workspace');
  fs.mkdirSync(runDir); fs.mkdirSync(workspace);
  fs.writeFileSync(path.join(workspace,'narration.md'),'confirmed');
  const options={schema:resultSchema,workspace,runDir,requiredArtifacts:['narration.md']};
  const result={kind:'candidate',summary:'done',content:'done',choices:[],artifacts:['narration.md']};
  assert.throws(()=>freezeFinalSubmission('文件已写好',options));
  assert.throws(()=>freezeFinalSubmission({...result,artifacts:[]},options),/必要附件/);
  assert.throws(()=>freezeFinalSubmission({...result,artifacts:['narration.md','../run/secret']},options),/非法/);
  assert.ok(!fs.existsSync(path.join(runDir,'submission')));
  const frozen=freezeFinalSubmission(result,options);
  fs.writeFileSync(path.join(workspace,'narration.md'),'new draft');
  assert.equal(fs.readFileSync(path.join(frozen.artifactRoot,'narration.md'),'utf8'),'confirmed');
});

test('topics use original links, not links in production instructions or the generated outline', t => {
  const source = 'https://github.com/example/course/tree/main/docs#intro';
  const request = '制作要求参考 https://example.org/style';
  const store = new TaskStore(temporary(t));
  const intake = store.start(store.create({
    request, course_material:`课程 ${source}，${source}`, goal:'topics', review_points:['course_outline'],
  }).task_id);
  const task = approveTranscript(store, intake);
  const topicData = input => JSON.parse(makePrompt(input, repositoryRoot, store.workspace(input.task_id)).split('任务资料：').at(-1));
  task.candidates[0].content = '大纲引用 https://example.org/extra';
  assert.deepEqual(topicData(task).links, [source]);
  assert.deepEqual(topicData({...task, course_material:undefined, request:source}).links, [source]);
  assert.deepEqual(topicData({...task, course_material:''}).links, []);
});

test('topic runs reload the Skill and preserve the previous snapshot and dispatched prompt', t => {
  const root = temporary(t);
  const store = new TaskStore(path.join(root, 'tasks'));
  const task = store.start(store.create({request:'课程'}).task_id);
  task.stage = 2;
  const skillPath = path.join(root, 'skills/select-course-topics/SKILL.md');
  fs.mkdirSync(path.dirname(skillPath), {recursive:true});
  const first = '在文档中指定 3–5 分钟的讲解。';
  const second = '换个角度，演示一次实际操作。';
  fs.writeFileSync(skillPath, first);
  const prepared = prepareStage(task, store, root, [], true);
  const dispatched = prepared.prompt + '\n执行器附加格式';
  recordTopicPrompt(task, prepared.runDir, dispatched);

  fs.writeFileSync(skillPath, second);
  const next = prepareStage({...task, run_id:randomUUID()}, store, root, [], true);
  assert.ok(prepared.prompt.includes(first));
  assert.equal(next.prompt, prepared.prompt.replace(first, second));
  assert.doesNotMatch(next.prompt, /3–5 分钟|30～50 字|推荐顺序/);
  assert.equal(fs.readFileSync(path.join(next.runDir, 'topic-skill.md'), 'utf8'), second);
  assert.equal(fs.readFileSync(path.join(prepared.runDir, 'topic-skill.md'), 'utf8'), first);
  assert.equal(fs.readFileSync(path.join(prepared.runDir, 'prompt.txt'), 'utf8'), dispatched);
});

test('legacy XHS draft receipts remain readable and cannot start browser automation', t => {
  const store = new TaskStore(temporary(t));
  assert.throws(() => store.create({ request:'草稿', platforms:['bili'], save_xhs_draft:true }), /选择小红书/);
  assert.throws(()=>store.create({request:'新建草稿',save_xhs_draft:true}),/材料包/);
  const legacy=store.create({request:'既有草稿'}); delete legacy.workflow; legacy.save_xhs_draft=true; store.write(legacy);
  const id=legacy.task_id;
  const workspace = store.workspace(id);
  for (let stage = 1; stage < 8; stage++) {
    const r = store.start(id);
    const { candidate:c } = store.result(id, r.run_id, candidate());
    store.answer(id, { candidate_id:c.candidate_id, sha256:c.sha256 });
  }
  const packRun = store.start(id);
  assert.throws(() => store.result(id, packRun.run_id, candidate()), /xhs-draft/);
  const video = Buffer.from('000000186674797069736f6d', 'hex');
  fs.writeFileSync(path.join(workspace, 'video.mp4'), video);
  const manifest = { schema_version:1, title:'测试草稿', content:'测试正文', video:'video.mp4' };
  fs.writeFileSync(path.join(workspace, 'xhs-draft.json'), JSON.stringify(manifest));
  const pack = store.result(id, packRun.run_id, { ...candidate(), artifacts:['xhs-draft.json','video.mp4'] }).candidate;
  store.answer(id, { candidate_id:pack.candidate_id, sha256:pack.sha256 });
  fs.writeFileSync(path.join(workspace, 'video.mp4'), 'changed');
  const run = store.start(id);
  assert.throws(() => prepareStage(run, store, repositoryRoot), /手动发布/);
  assert.throws(() => store.result(id, run.run_id, candidate()), /回执/);
  const receipt = { schema_version:1, title:manifest.title, account:'测试账号', saved_at:'2026-11-18T10:05:38+08:00',
    package_sha256:pack.sha256, video_sha256:pack.xhs_draft.video_sha256, evidence:'draft.jpg' };
  fs.writeFileSync(path.join(workspace,'draft.jpg'), Buffer.from([0xff,0xd8,0xff,0xe0]));
  const submit = value => {
    fs.writeFileSync(path.join(workspace,'xhs-draft-receipt.json'), JSON.stringify(value));
    return store.result(id, run.run_id, { ...candidate(), artifacts:['draft.jpg','xhs-draft-receipt.json'] });
  };
  assert.throws(() => submit({ ...receipt, package_sha256:'old' }), /版本不符/);
  assert.throws(() => submit({ ...receipt, evidence:'missing.jpg' }), /截图/);
  const saved = submit(receipt);
  assert.equal(saved.candidate.draft_receipt.title, manifest.title);
  assert.equal(saved.status, 'waiting');
  assert.equal(submit(receipt).candidate.candidate_id, saved.candidate.candidate_id);
});


test('twenty requested topics require matching paragraphs', t => {
  const store = new TaskStore(temporary(t));
  let task = store.start(store.create({ request: '请给我 20 个短视频选题' }).task_id);
  task = store.result(task.task_id, task.run_id, candidate());
  store.answer(task.task_id, { candidate_id: task.candidate.candidate_id, sha256: task.candidate.sha256 });
  task = store.start(task.task_id);
  const choices = Array.from({ length: 20 }, (_, index) => `题目 ${index + 1}`);
  const result = {
    ...candidate(), choices,
    choice_details: choices.map(() => '先讲缓存如何复用。再用具体读取过程说明什么时候能省掉一次计算。'),
  };
  result.choice_details[6] = '先讲缓存如何复用。'.repeat(30) + '再说明适用条件。';
  assert.ok(result.choice_details[6].length > 240);
  assert.throws(() => store.result(task.task_id, task.run_id, { ...result, choices:choices.slice(0,10) }), /20 个不同/);
  assert.throws(() => store.result(task.task_id, task.run_id, { ...result, choice_details:result.choice_details.slice(0,10) }), /一段对应/);
  const missing = result.choice_details.with(6, '  ');
  assert.throws(() => store.result(task.task_id, task.run_id, { ...result, choice_details:missing }), /第 7 个选题缺少知识点/);
  task = store.result(task.task_id, task.run_id, result);
  const saved = new TaskStore(store.root).get(task.task_id).candidate;
  assert.deepEqual(saved.choices, choices);
  assert.deepEqual(saved.choice_details, result.choice_details);
  assert.equal(saved.sha256, task.candidate.sha256);
  for (const message of ['第 18 题看不懂', '第二十个标题换成日常说法']) {
    const revised = {...task, feedback:[{target_stage:2, message}]};
    const prompt = makePrompt(revised, repositoryRoot, store.workspace(task.task_id));
    const data = JSON.parse(prompt.split('任务资料：').at(-1));
    assert.deepEqual(data.previous_candidates, [{choices, choice_details:result.choice_details}]);
  }
});
