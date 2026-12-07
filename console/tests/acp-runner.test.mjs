import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { AcpRunner, acpConfig } from '../scripts/acp-runner.mjs';
import { TaskStore } from '../scripts/agent-store.mjs';
import { createAgentApi } from '../scripts/agent-api.mjs';
import { agentModelSettings } from '../scripts/agent-model-settings.mjs';
import { courseTranscriptPath } from '../public/production-workflow.mjs';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/acp-agent.mjs', import.meta.url));
const config = (mode = 'normal', permissions = 'deny') => ({command:process.execPath,args:[fixture,mode],permissions,name:'Fixture ACP',connectTimeout:2000});
function setup(t, mode = 'normal', stage = 4, permissions = 'deny') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-acp-'));
  const store = new TaskStore(path.join(root,'tasks'));
  const runner = new AcpRunner({store, repositoryRoot, config:config(mode,permissions)});
  t.after(async () => { await runner.close(); fs.rmSync(root,{recursive:true,force:true}); });
  const task = store.create({request:'讲清缓存命中的机制。',provider:'acp'});
  task.stage = stage; store.write(task);
  return {store,runner,task,root};
}
async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) { if (predicate()) return; await delay(30); }
  assert.fail('Timed out waiting for ACP activity');
}

test('ACP command config rejects shells and invalid parameters', () => {
  assert.throws(() => acpConfig({}), /COMMAND/);
  assert.throws(() => acpConfig({MXSTUDIO_ACP_COMMAND:'agent',MXSTUDIO_ACP_ARGS:'--foo'}), /JSON/);
  assert.throws(() => acpConfig({MXSTUDIO_ACP_COMMAND:'agent.ps1'}), /shell/);
  assert.equal(acpConfig({MXSTUDIO_ACP_COMMAND:'agent'}).permissions,'deny');
  assert.equal(acpConfig({MXSTUDIO_ACP_COMMAND:'codex-acp'}).name,'Codex');
  assert.equal(acpConfig({MXSTUDIO_ACP_COMMAND:'codex-acp.exe', MXSTUDIO_ACP_NAME:'Local Agent'}).name,'Local Agent');
});

test('shutting down the workbench also closes an in-flight ACP availability check', async () => {
  const runner = new AcpRunner({repositoryRoot, config:config()});
  const probe = runner.availability();
  await runner.close();
  assert.equal((await probe).available,false);
});

test('ACP model choices persist and are applied before a stage prompt', async t => {
  const {root, store, runner, task} = setup(t, 'settings');
  const settings = agentModelSettings(root, runner);
  assert.equal((await settings.get()).model.value, 'fixture-fast');
  assert.equal((await settings.get({effort:'high'})).effort.value, 'high');
  assert.equal((await settings.get({fast:'on'})).fast.value, 'on');
  const restored = agentModelSettings(root, runner);
  const started = store.start(task.task_id, {provider:'acp'});
  await runner.launch(started, {modelSettings:restored.selection()}).done;
  assert.equal(store.get(task.task_id).status, 'waiting');
  const {model, effort, fast} = JSON.parse(fs.readFileSync(path.join(store.directory(task.task_id), 'runs', started.run_id, 'execution.json')));
  assert.deepEqual({model, effort, fast}, {model:'fixture-fast', effort:'high', fast:'on'});
  const next = await restored.get({model:'fixture-standard'});
  assert.equal(next.effort.value, 'low');
  assert.equal(next.fast, undefined);
  await assert.rejects(restored.get({fast:'on'}), /不支持此选项/);
  assert.deepEqual(restored.selection(), {model:'fixture-standard'});
});

test('production launcher starts an ACP workbench from environment and serves its provider', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-acp-launch-'));
  const launcher = path.join(repositoryRoot,'.agents/skills/mxstudio/scripts/start.mjs');
  const child = spawn(process.execPath,[launcher,'--port','0'], {env:{...process.env, XIXI_DATA_DIR:root,
    MXSTUDIO_RUNNER:'acp', MXSTUDIO_ACP_NAME:'ACP Agent', MXSTUDIO_ACP_COMMAND:process.execPath, MXSTUDIO_ACP_ARGS:JSON.stringify([fixture])},
    stdio:['ignore','pipe','pipe','ipc'],windowsHide:true});
  // Windows may emit exit without close after the parent disconnects the IPC pipe.
  const exited = once(child,'exit');
  child.stderr.resume();
  t.after(async () => {
    if (child.connected) child.disconnect();
    await exited;
    fs.rmSync(root,{recursive:true,force:true});
  });
  const address = await new Promise((resolve,reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('ACP launcher timed out')),20000);
    exited.then(() => { clearTimeout(timer); reject(Error('ACP launcher exited before listening')); },reject);
    child.stdout.on('data',chunk => {
      output += chunk;
      const match = output.match(/(http:\/\/127\.0\.0\.1:\d+)\/#token=([a-f0-9]{64})/);
      if (match) { clearTimeout(timer); resolve(match); }
    });
  });
  const response = await fetch(address[1]+'/api/agent/session',{headers:{'X-Workbench-Token':address[2]}});
  const {providers} = await response.json();
  assert.equal(providers[0].id,'acp');
  assert.equal(providers[0].available,true);
  assert.equal(providers[0].name,'fixture');
});

test('ACP handshake, file callbacks, progress and immutable narration work through normal approval API', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-acp-api-'));
  const api = createAgentApi({root, repositoryRoot, uiToken:'fixture',runnerFactory:store => new AcpRunner({store,repositoryRoot,config:config()})});
  const server = http.createServer((req,res) => { void api.handle(req,res,new URL(req.url,'http://localhost')); });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await api.close(); fs.rmSync(root,{recursive:true,force:true}); });
  const call = async (route,body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {method:body ? 'POST' : 'GET',
      headers:{'X-Workbench-Token':'fixture','Content-Type':'application/json'},body:body ? JSON.stringify(body) : undefined});
    const value = await response.json(); assert.equal(response.ok,true,JSON.stringify(value)); return value;
  };
  assert.equal((await call('/api/agent/session')).providers[0].id,'acp');
  const {task} = await call('/api/tasks',{request:'缓存命中课程'});
  assert.equal(task.provider,'acp');
  task.stage = 4; api.store.write(task);
  await call(`/api/tasks/${task.task_id}/start`,{});
  await api.runner.jobs.get(task.task_id)?.done;
  const current = api.store.get(task.task_id);
  assert.equal(current.status,'waiting',current.error);
  assert.equal(current.stage,4);
  assert.equal(current.provider,'acp');
  assert.ok(current.events.some(event => event.message?.includes('ACP 已连接')));
  assert.ok(!JSON.stringify(current.events).includes('secret command'));
  const candidate = current.candidate;
  const snapshot = path.join(api.store.directory(task.task_id),'candidates',candidate.candidate_id,candidate.artifacts[0].sha256);
  fs.writeFileSync(path.join(api.store.workspace(task.task_id),'narration.md'),'unapproved draft');
  assert.match(fs.readFileSync(snapshot,'utf8'),/缓存命中/);
  await call(`/api/tasks/${task.task_id}/approve`,{candidate_id:candidate.candidate_id,sha256:candidate.sha256});
  await api.runner.jobs.get(task.task_id)?.done;
  const next = api.store.get(task.task_id);
  assert.equal(next.stage,6);
  assert.equal(next.status,'waiting',next.error);
  assert.equal(next.candidate.choices.length,0);
  assert.ok(next.candidate.preview_run);
  assert.equal(next.decisions[0].candidate_id,candidate.candidate_id);
});

test('ACP publishes main Agent topics directly and preserves requested counts', async t => {
  const {store,runner,task} = setup(t,'topic-revision',1);
  task.request = '课程选题\n\n1\n00:00:01,000 --> 00:00:03,000\n字幕中说生成 15 个选题。';
  store.write(task);
  const intake = store.start(task.task_id,{provider:'acp'});
  const transcript = courseTranscriptPath(intake.run_id);
  const file = path.join(store.workspace(task.task_id),transcript);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,'课程专有正文\n');
  const {candidate} = store.result(task.task_id,intake.run_id,{
    kind:'candidate',summary:'课程资料',content:'课程大纲',choices:[],artifacts:[transcript]
  });
  store.answer(task.task_id,{candidate_id:candidate.candidate_id,sha256:candidate.sha256});

  await runner.launch(store.start(task.task_id,{provider:'acp'})).done;
  const current = store.get(task.task_id);
  assert.equal(current.status,'waiting',current.error);
  assert.equal(current.candidate.choices.length,10);
  assert.equal(current.candidate.choices[0],'改写后更具体的标题');
  assert.equal(current.candidate.choices[1],'标题 2');
  assert.ok(!current.events.some(event => event.message?.includes('正在盲审')));
  const prompt = fs.readFileSync(path.join(store.directory(task.task_id),'runs',current.run_id,'prompt.txt'),'utf8');
  assert.doesNotMatch(prompt,/字幕中说|00:00:01,000/);
  assert.ok(prompt.includes(candidate.artifacts[0].sha256));
  store.feedback(task.task_id, {target_stage:2, run_id:current.run_id, revision:current.revision, message:'我需要 20 个'});
  await runner.launch(store.start(task.task_id,{provider:'acp'})).done;
  const revised = store.get(task.task_id);
  assert.equal(revised.status,'waiting',revised.error);
  assert.equal(revised.candidate.choices.length,20);
  assert.equal(revised.candidate.choice_details.length,20);
  assert.equal(revised.candidate.choices[0],'改写后更具体的标题');
});

test('ACP supports terminal JSON without a result file and scopes client file access', async t => {
  for (const mode of ['text-only','scope']) {
    const {store,runner,task} = setup(t,mode);
    await runner.launch(store.start(task.task_id,{provider:'acp'})).done;
    assert.equal(store.get(task.task_id).status,'waiting',store.get(task.task_id).error);
    if (mode === 'scope') {
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(store.workspace(task.task_id),'scope.json'))),[true,true,true]);
      assert.equal(fs.existsSync(path.join(store.workspace(task.task_id),'wrong-session.txt')),false);
    }
  }
});

test('ACP grants one-time tool requests in video production with stage-specific defaults', async t => {
  for (const [stage,permissions,expected] of [[4,'deny','no'],[4,'allow-once','yes'],[6,'deny','yes']]) {
    const {store,runner,task} = setup(t,'permission',stage === 6 ? 4 : stage,permissions);
    if (stage === 6) {
      const narration = store.start(task.task_id,{provider:'acp'});
      fs.writeFileSync(path.join(store.workspace(task.task_id),'narration.md'),'测试口播。');
      const {candidate} = store.result(task.task_id,narration.run_id,{kind:'candidate',summary:'口播',
        content:'测试口播。',choices:[],artifacts:['narration.md']});
      assert.equal(store.answer(task.task_id,candidate).task.stage,6);
    }
    await runner.launch(store.start(task.task_id,{provider:'acp'})).done;
    assert.equal(store.get(task.task_id).status,'waiting',store.get(task.task_id).error);
    const permission = JSON.parse(fs.readFileSync(path.join(store.workspace(task.task_id),'permission.json')));
    assert.equal(permission.outcome.optionId,expected);
  }
});

test('ACP incomplete turns, invalid output, crashes and protocol errors never commit candidates', async t => {
  for (const mode of ['incomplete','invalid','crash','bad-wire','version','oversize']) {
    const {store,runner,task} = setup(t,mode);
    await runner.launch(store.start(task.task_id,{provider:'acp'})).done;
    const current = store.get(task.task_id);
    assert.equal(current.status,'failed',mode+': '+current.error);
    assert.equal(current.candidate,null);
    assert.equal(current.stage,4);
  }
});

test('ACP cancellation and timeout preserve drafts and reject stale submissions on retry', async t => {
  const {store,runner,task} = setup(t,'hang');
  const first = store.start(task.task_id,{provider:'acp'});
  const job = runner.launch(first);
  const output = path.join(store.workspace(task.task_id),'.mxstudio-results',first.run_id+'.json');
  await waitFor(() => fs.existsSync(output));
  await runner.stop(task.task_id);
  assert.equal(fs.readFileSync(path.join(store.workspace(task.task_id),'cancelled.txt'),'utf8'), 'yes');
  store.cancel(task.task_id,{run_id:first.run_id,revision:first.revision});
  await job.done;
  assert.equal(store.get(task.task_id).candidate,null);
  assert.ok(fs.existsSync(path.join(store.workspace(task.task_id),'narration.md')));
  runner.config = config('invalid');
  await runner.launch(store.start(task.task_id,{provider:'acp'})).done;
  assert.equal(store.get(task.task_id).status,'failed');
  assert.equal(store.get(task.task_id).candidate,null);
  runner.config = config('hang');
  const previous = process.env.MXSTUDIO_STAGE_TIMEOUT_MS;
  process.env.MXSTUDIO_STAGE_TIMEOUT_MS = '1000';
  try { await runner.launch(store.start(task.task_id,{provider:'acp'})).done; }
  finally { if (previous === undefined) delete process.env.MXSTUDIO_STAGE_TIMEOUT_MS; else process.env.MXSTUDIO_STAGE_TIMEOUT_MS = previous; }
  assert.match(store.get(task.task_id).error,/总执行时限/);
  assert.equal(store.get(task.task_id).candidate,null);
});
