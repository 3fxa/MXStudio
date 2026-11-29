import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadChromium, launch } from '../../vendor/skills/motion-showreel/scripts/lib/browser.mjs';
import { courseUrl, hasSubtitleCues, readCourse } from '../scripts/course-input.mjs';
import { courseTranscriptPath } from '../public/production-workflow.mjs';
import { renderMedia } from '../scripts/motion-render.mjs';
import { stageDraftVideo } from '../scripts/xiaohongshu.mjs';
import { TaskStore, digest } from '../scripts/agent-store.mjs';
import { createAgentApi } from '../scripts/agent-api.mjs';
import { CodexRunner, makePrompt } from '../scripts/codex-runner.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const candidate = (content = '真实测试夹具，不代表模型产出') => ({ kind:'candidate', summary:'待审阅', content, choices:[], artifacts:[] });
function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xixi-agent-test-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true })); return root;
}

test('course input preserves the selected public Bilibili part', () => {
  assert.equal(courseUrl('课程 https://www.bilibili.com/video/BV123abc/?p=2&from=ignore'), 'https://www.bilibili.com/video/BV123abc?p=2');
  assert.equal(courseUrl('直接提供原文'),null);
});

test('a subtitle-backed course requires this run’s transcript and topics use its approved snapshot', async t => {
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
  assert.throws(() => store.result(id, initial.run_id, candidate()), /课程逐字稿尚未提交/);

  const firstArtifact = courseTranscriptPath(initial.run_id);
  fs.mkdirSync(path.dirname(path.join(workspace, firstArtifact)), { recursive: true });
  assert.match(makePrompt(initial, repositoryRoot, workspace), /删除字幕序号、时间戳/);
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
  assert.throws(() => store.result(id, revised.run_id, { ...candidate(), artifacts: [firstArtifact] }), /课程逐字稿尚未提交/);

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

  const imported = store.start(store.create({ request: raw }).task_id);
  assert.throws(() => store.result(imported.task_id, imported.run_id, candidate()), /课程逐字稿尚未提交/);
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
  fs.symlinkSync(path.join(store.directory(task.task_id),'task.json'), path.join(workspace,'link.md'));
  assert.throws(() => store.result(task.task_id, task.run_id, { ...candidate(), artifacts:['link.md'] }), /符号链接/);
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
    jobs:new Map(), availability:() => ({ id:'codex', available:true }),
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
    if (id === recover.client_request_id && !options) throw Error('模拟启动中断');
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

test('from course to a downloadable package, with independent style, frame and preview approvals', async t => {
  const store = new TaskStore(temporary(t));
  const task = store.create({request:'离线集成测试',formats:['portrait','landscape'],platforms:['xhs','bili']});
  const id = task.task_id, workspace = store.workspace(id);
  const refs = ['a','b','c'].map(tag => tag + '_t4.00.png');
  for (const ref of refs) fs.copyFileSync(path.join(repositoryRoot,'console/public/motion/style-examples',ref),path.join(workspace,ref));
  fs.writeFileSync(path.join(workspace,'narration.md'),'这是已确认的口播。');
  for (const platform of task.platforms) fs.writeFileSync(path.join(workspace,'copy-'+platform+'.md'),'标题：缓存\n正文：复用数据。');
  for (const format of task.formats) {
    const [width,height] = format === 'portrait' ? [90,160] : [160,90];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><circle cx="30" cy="40" r="12" fill="blue"/></svg>';
    fs.writeFileSync(path.join(workspace,'motion',format+'.json'),JSON.stringify({width,height,fps:4,shots:[{name:'缓存',seconds:1,layers:[{svg,from:[0,0,1,1],to:[12,8,1,1]}]}]}));
  }
  let approved;
  for (let stage=1;stage<=9;stage++) {
    const run=store.start(id), input=candidate('阶段 '+stage);
    assert.equal(run.stage,stage);
    if (stage===4) input.artifacts=['narration.md'];
    if (stage===2) {
      input.choices = Array.from({ length:5 }, (_, index) => `选题 ${index + 1}`);
      input.choice_details = input.choices.map((_, index) => `测试夹具的第 ${index + 1} 个知识点。`);
      assert.throws(() => store.result(id, run.run_id, { ...input, choices: input.choices.slice(0, 4) }), /五个不同/);
      assert.throws(() => store.result(id, run.run_id, { ...input, choice_details: [] }), /一句对应/);
    }
    if (stage===5) input.choices=['甲','乙','丙'];
    let media;
    if (stage===5 || stage===6) {
      assert.throws(()=>store.result(id,run.run_id,input),/参考图|关键帧/);
      if (stage===5) input.artifacts=refs;
      else {
        assert.throws(()=>store.result(id,run.run_id,{...input,artifacts:refs}),/本片关键帧/);
        input.artifacts=['first.svg','last.svg'];
        for (const [index,name] of input.artifacts.entries()) {
          fs.writeFileSync(path.join(workspace,name),'<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><circle cx="'+(20+index*30)+'" cy="40" r="12" fill="blue"/></svg>');
        }
        const runDir=path.join(store.directory(id),'runs',run.run_id);
        fs.mkdirSync(runDir,{recursive:true});
        fs.writeFileSync(path.join(runDir,'stills.json'),JSON.stringify(input.artifacts));
        media=await renderMedia({task:run,workspace,directory:store.directory(id),approved,report(){}});
      }
    }
    if (stage>=7) {
      assert.throws(()=>store.result(id,run.run_id,input),/渲染校验/);
      media=await renderMedia({task:run,workspace,directory:store.directory(id),approved,report(){}});
    }
    if (stage===9) {
      input.artifacts=['narration.md','copy-xhs.md','copy-bili.md'];
      assert.throws(()=>store.result(id,run.run_id,{...input,artifacts:[]},media),/缺少/);
    }
    approved=store.result(id,run.run_id,input,media).candidate;
    const next=store.answer(id,{candidate_id:approved.candidate_id,sha256:approved.sha256,choice:input.choices[0] || ''});
    assert.equal(next.task.status,stage===9?'complete':'idle');
  }
  assert.equal(approved.artifacts[0].path,'MXStudio.zip');
  const zip=fs.readFileSync(path.join(store.directory(id),'candidates',approved.candidate_id,approved.artifacts[0].sha256));
  for(const name of ['video-portrait.mp4','video-landscape.mp4','cover.png','copy-xhs.md','copy-bili.md','narration.md']) assert.ok(zip.includes(Buffer.from(name)));
  assert.throws(()=>store.start(id),/不能启动/);
});

test('API supports authenticated execution, SSE replay, feedback cancellation and role isolation', async t => {
  const root = temporary(t); let launches = 0, stops = 0;
  const api = createAgentApi({ root, repositoryRoot, uiToken:'ui-test-token', runnerFactory:store => ({
    jobs:new Map(), availability:() => ({ id:'codex', available:true, version:'test fixture' }),
    launch(task) { launches++; this.jobs.set(task.task_id, { runId:task.run_id, token:'run-test-token' }); },
    async stop(id) { stops++; this.jobs.delete(id); }, async close() {},
  }) });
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
  const call = async (route, body, token='ui-test-token', agent=false) => {
    const response = await fetch(origin+route, { method:body === undefined ? 'GET':'POST', headers:{ [agent ? 'Authorization':'X-Workbench-Token']:agent ? `Bearer ${token}`:token, 'Content-Type':'application/json' }, ...(body === undefined ? {}:{body:JSON.stringify(body)}) });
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
  assert.equal(launches,1); assert.equal((await call(base+'/start',{})).status,409);
  const agent = `${base}/runs/${runId}`;
  assert.equal((await call(agent+'/events',{message:'第一镜已自查',client_event_id:'shot1'},'run-test-token',true)).status,200);
  const events = api.store.get(id).events.length;
  await call(agent+'/events',{message:'第一镜已自查',client_event_id:'shot1'},'run-test-token',true);
  assert.equal(api.store.get(id).events.length,events);
  const abort = new AbortController();
  const stream = await fetch(origin+base+'/events?after=2',{ headers:{'X-Workbench-Token':'ui-test-token'}, signal:abort.signal });
  const reader = stream.body.getReader(); const frame = new TextDecoder().decode((await reader.read()).value);
  assert.match(frame,/第一镜已自查/); assert.doesNotMatch(frame, /"type":"created"/); abort.abort();
  const result = await call(agent+'/result',candidate(),'run-test-token',true);
  const approval = { candidate_id:result.task.candidate.candidate_id, sha256:result.task.candidate.sha256 };
  assert.equal((await call(base+'/approve',approval,'run-test-token',true)).status,401);
  await call(base+'/approve',approval); assert.equal(launches,2);
  await call(base+'/approve',approval); assert.equal(launches,2);
  assert.equal((await call(agent+'/events',{message:'迟到',client_event_id:'late'},'run-test-token',true)).status,403);
  const next = api.store.get(id);
  await call(base+'/feedback',{run_id:next.run_id,revision:next.revision,target_stage:1,message:'返修课程要求'});
  assert.equal(launches,3); assert.equal(stops,2);
  assert.equal((await call(base+'/motion',{})).status,400);
  // Style and keyframe review use an empty, task-specific native progress view.
  // It must not present the example video as an output of this task.
  let videoTask = api.store.get(id);
  videoTask.stage = 5;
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
  const framesCandidate = api.store.result(id,videoTask.run_id,{
    ...candidate('本片关键帧'),artifacts:frameNames,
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
  await call(base+'/cancel',{}); assert.equal(api.store.get(id).status,'cancelled');
});

test('Codex process adapter handles JSONL, real output files, cancellation and missing CLI', async t => {
  const root = temporary(t), store = new TaskStore(root);
  // Run JavaScript fixtures through Node on every OS; Windows does not execute shebangs.
  let launchedArgs;
  const spawnFixture = (executable, args, options) => {
    launchedArgs = args;
    return spawn(executable, args, options);
  };
  const fixture = path.join(root,'fake-codex.mjs');
  // This fixture tests process plumbing only; it is never selectable in the product.
  fs.writeFileSync(fixture, `#!/usr/bin/env node\nimport fs from 'node:fs';\nconst args=process.argv;let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',()=>{console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'测试进展'}}));fs.writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify(${JSON.stringify(candidate())}));});\n`);
  fs.chmodSync(fixture,0o755);
  const runner = new CodexRunner({ store, repositoryRoot, executable:fixture, permissions:'full-access', spawnProcess:spawnFixture });
  const task = store.start(store.create({ request:'adapter test' }).task_id);
  await runner.launch(task).done;
  assert.equal(launchedArgs[launchedArgs.indexOf('--sandbox') + 1], 'danger-full-access');
  const execution = JSON.parse(fs.readFileSync(path.join(store.directory(task.task_id), 'runs', task.run_id, 'execution.json'), 'utf8'));
  assert.equal(execution.permissions, 'full-access');
  assert.equal(store.get(task.task_id).status,'waiting');
  assert.ok(store.get(task.task_id).events.some(e => e.message === '测试进展'));
  const missing = new CodexRunner({ store, repositoryRoot, executable:path.join(root,'missing-codex') });
  const other = store.start(store.create({ request:'missing binary test' }).task_id);
  await missing.launch(other).done;
  assert.equal(store.get(other.task_id).status,'failed'); assert.match(store.get(other.task_id).error,/未找到/);
  const slow = path.join(root,'slow-codex.mjs');
  fs.writeFileSync(slow, '#!/usr/bin/env node\nprocess.stdin.resume();setInterval(()=>{},1000);\n'); fs.chmodSync(slow,0o755);
  const cancellable = new CodexRunner({ store, repositoryRoot, executable:slow, spawnProcess:spawnFixture });
  const cancelled = store.start(store.create({ request:'cancel fixture' }).task_id);
  cancellable.launch(cancelled); store.cancel(cancelled.task_id); await cancellable.stop(cancelled.task_id);
  assert.equal(cancellable.jobs.size,0); assert.equal(store.get(cancelled.task_id).status,'cancelled');
  const prompt = makePrompt(task,repositoryRoot,store.workspace(task.task_id));
  assert.match(prompt,/只执行第 1 步/); assert.match(prompt,/未经网页确认不导出/);
});

test('XHS draft handoff binds the human-reviewed video, draft text and browser receipt', async t => {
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
  const runDirectory = path.join(store.directory(id), 'runs', run.run_id);
  fs.mkdirSync(runDirectory, { recursive:true });
  stageDraftVideo(run, store, digest);
  assert.deepEqual(fs.readFileSync(path.join(runDirectory,'approved-video.mp4')), video);
  assert.match(makePrompt(run, repositoryRoot, workspace), /Browser Use（cua_repl）/);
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


test('topic tags and source times survive storage and reject mismatched metadata', t => {
  const store = new TaskStore(temporary(t));
  let task = store.start(store.create({ request: '选题来源元数据验证' }).task_id);
  task = store.result(task.task_id, task.run_id, candidate());
  store.answer(task.task_id, { candidate_id: task.candidate.candidate_id, sha256: task.candidate.sha256 });
  task = store.start(task.task_id);
  const choices = Array.from({ length: 5 }, (_, index) => `题目 ${index + 1}`);
  const result = {
    ...candidate(), choices,
    choice_details: choices.map(() => '本题的推荐理由。'),
    choice_tags: ['推荐首选 · 反直觉爆点', '悬念追问', '荒诞反差', '拆错觉', '避大坑'],
    choice_sources: choices.map(() => '第二课 36:00–40:00'),
  };
  assert.throws(() => store.result(task.task_id, task.run_id, { ...result, choice_tags: ['缺少四条'] }), /对应的特点标签与来源时间/);
  assert.throws(() => store.result(task.task_id, task.run_id, { ...result, choice_sources: choices.map(() => '第二课\n36:00') }), /单行/);
  task = store.result(task.task_id, task.run_id, result);
  const saved = new TaskStore(store.root).get(task.task_id).candidate;
  assert.deepEqual(saved.choice_tags, result.choice_tags);
  assert.deepEqual(saved.choice_sources, result.choice_sources);
  assert.equal(saved.sha256, task.candidate.sha256);
});
