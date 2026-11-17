import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TaskStore } from '../scripts/agent-store.mjs';
import { createAgentApi } from '../scripts/agent-api.mjs';
import { CodexRunner, makePrompt } from '../scripts/codex-runner.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const candidate = (content = '真实测试夹具，不代表模型产出') => ({ kind:'candidate', summary:'待审阅', content, choices:[], artifacts:[] });
function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xixi-agent-test-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true })); return root;
}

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

test('all nine gates stay independent, and another task cannot consume their confirmations', t => {
  const store = new TaskStore(temporary(t));
  const id = store.create({ request:'九步门控测试' }).task_id;
  const other = store.create({ request:'隔离任务' }).task_id;
  for (let stage = 1; stage <= 9; stage++) {
    const run = store.start(id);
    const task = store.result(id, run.run_id, candidate(`第${stage}步夹具`));
    assert.equal(task.stage, stage); assert.equal(task.status, 'waiting');
    const answer = { candidate_id:task.candidate.candidate_id, sha256:task.candidate.sha256 };
    assert.throws(() => store.answer(other, answer), /过期/);
    const result = store.answer(id, answer);
    assert.equal(result.task.status, stage === 9 ? 'complete' : 'idle');
  }
  assert.equal(store.get(id).decisions.length, 9);
  assert.throws(() => store.start(id), /状态不能启动/);
  assert.equal(store.get(other).stage,1);
});

test('API supports authenticated execution, SSE replay, feedback cancellation and role isolation', async t => {
  const root = temporary(t); let launches = 0, stops = 0;
  const api = createAgentApi({ root, repositoryRoot, uiToken:'ui-test-token', runnerFactory:store => ({
    jobs:new Map(), availability:() => ({ id:'codex', available:true, version:'test fixture' }),
    launch(task) { launches++; this.jobs.set(task.task_id, { runId:task.run_id, token:'run-test-token' }); },
    async stop(id) { stops++; this.jobs.delete(id); }, async close() {},
  }) });
  assert.throws(() => createAgentApi({ root, repositoryRoot }), /已有/);
  const server = http.createServer((req,res) => api.handle(req,res,new URL(req.url,'http://localhost')));
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async () => { await api.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = async (route, body, token='ui-test-token', agent=false) => {
    const response = await fetch(origin+route, { method:body === undefined ? 'GET':'POST', headers:{ [agent ? 'Authorization':'X-Workbench-Token']:agent ? `Bearer ${token}`:token, 'Content-Type':'application/json' }, ...(body === undefined ? {}:{body:JSON.stringify(body)}) });
    return { status:response.status, ...(await response.json()) };
  };
  assert.equal((await call('/api/tasks', undefined,'wrong')).status,401);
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
    return spawn(process.execPath, [executable, ...args], options);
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
  assert.match(prompt,/只执行第 1 步/); assert.match(prompt,/正式目录 narration、episodes、resources/);
});
