import assert from 'node:assert/strict';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import {once} from 'node:events';
import {runHermes} from '../scripts/hermes-runner.mjs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {TaskStore} from '../scripts/agent-store.mjs';
import {HostRunner} from '../scripts/host-runner.mjs';

test('Hermes automatically owns narration after imported topics and releases its session', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-acp-stage-'));
  const store = new TaskStore(root);
  const runner = new HostRunner({store,repositoryRoot:path.resolve(import.meta.dirname,'../..')});
  t.after(async () => {await runner.close(); fs.rmSync(root,{recursive:true,force:true});});
  const {task_id:id} = store.create({progression:'manual',inputs:[{type:'topic',content:'缓存'}]});
  store.continue(id,{run_id:null,revision:0});
  const task = store.start(id);
  assert.equal(task.stage,4);
  let released = false;
  runner.executeHermes = async (job,{prompt}) => {
    job.closeHermes = () => {released = true;};
    assert.match(prompt,/缓存/);
    assert.equal(prompt.match(/仅返回 JSON/g)?.length,1);
    assert.doesNotMatch(prompt,/本阶段交付 JSON 结构|本轮必要附件|additionalProperties/);
    fs.writeFileSync(path.join(job.stage.workspace,'narration.md'),'以一次缓存命中为例。');
    return {agentId:'narration',model:'fixture',result:{
      kind:'candidate',summary:'口播稿',content:'以一次缓存命中为例。',choices:[],artifacts:['narration.md']}};
  };
  runner.launch(task,{hermes:{model:'fixture'}});
  await runner.jobs.get(id).done;
  const saved = store.get(id);
  assert.equal(saved.status,'complete',saved.error);
  assert.equal(saved.candidates.at(-1).agent_id,'narration');
  assert.ok(released);
});

test('only the parent submits after background reports, in the original session', async () => {
  const prompts = [], waits = [], events = [];
  const replies = ['{"kind":"waiting"}','{"kind":"waiting"}','{"kind":"candidate","content":"甲乙汇总"}'];
  const job = {acp:{
    start:async () => ({agentId:'parent'}),
    turn:async prompt => {prompts.push(prompt); return replies.shift();},
    wait:async ms => waits.push(ms)
  }};
  const reply = await runHermes(job,{prompt:'整理资料',progress:message=>events.push(message)});
  assert.equal(reply.agentId,'parent');
  assert.equal(reply.result.content,'甲乙汇总');
  assert.match(prompts[0],/按需决定是否委派子 Agent/);
  assert.match(prompts[1],/勿重复委派/);
  assert.deepEqual(waits,[5000,10000]);
  assert.equal(events.length,1);
  assert.match(events[0],/等待子 Agent/);
});

test('Hermes bounds distinct malformed replies and repeated waiting', async () => {
  const {hermesLimits} = await import('../scripts/hermes-runner.mjs');
  for (const waiting of [false,true]) {
    let turns = 0;
    const job = {stage:{task:{stage:1}}, acp:{start:async()=>({agentId:'s'}),
      wait:async()=>{}, turn:async()=> {
        if (++turns > 50) throw Error('unbounded');
        return waiting ? '{"kind":"waiting"}' : 'bad-' + turns;
      }}};
    await assert.rejects(runHermes(job,{prompt:'test',progress(){}}),waiting ? /等待子任务达到上限/ : /JSON/);
    assert.ok(waiting ? turns < 40 : turns === 4);
  }
  assert.equal(hermesLimits({stage:4}).timeout,1800000);
  assert.equal(hermesLimits({stage:7}).timeout,3600000);
});

test('task sessions survive restart, stay separate and do not transfer to forks', async t => {
  const {hermesLane} = await import('../scripts/hermes-runner.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-session-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const store = new TaskStore(root);
  const id = store.create({request:'测试'}).task_id;
  const task = store.start(id);
  for (const stage of [1,2,4,9,10]) assert.equal(hermesLane({stage}),'main');
  for (const stage of [5,6,7,8,9]) assert.equal(hermesLane({stage,plan:{progression:'manual'}}),'video');
  store.bindHermesSession(id,task.run_id,'main','content-1');
  assert.throws(()=>store.bindHermesSession(id,task.run_id,'video','content-1'),/独立/);
  store.bindHermesSession(id,task.run_id,'video','video-1');
  const reopened = new TaskStore(root);
  const saved = reopened.get(id);
  assert.deepEqual(saved.hermes_sessions,{main:'content-1',video:'video-1'});
  assert.throws(()=>reopened.bindHermesSession(id,task.run_id,'main','stale'),/过期/);
  const fork = reopened.fork(id,{target_stage:1,run_id:saved.run_id,revision:saved.revision,client_request_id:crypto.randomUUID()});
  assert.equal(fork.task.hermes_sessions,undefined);
});

test('ACP accepts a single JSON object with commentary and rejects ambiguous output', async () => {
  const replies = ['已完成整理：\n~~~json\n{"kind":"candidate","content":"中文 }","choices":[]}\n~~~\n请查收',
    '[{"kind":"candidate"}]', '{"kind":"waiting"} {"kind":"candidate"}', '{"kind":"blocked"}'];
  const job = {acp:{start:async()=>({agentId:'main'}),turn:async()=>replies.shift()}};
  const run = () => runHermes(job,{prompt:'课程',progress(){}});
  assert.equal((await run()).result.content,'中文 }');
  assert.equal(job.jsonRepairs,0);
  assert.equal((await run()).result.kind,'blocked');
  assert.equal(job.jsonRepairs,2);
});

test('ACP sends Chinese via UTF-8 and filters diagnostics before writing a run log', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mx-acp-log-'));
  const job = {stage:{workspace:root,runDir:root,task:{stage:1}},courseAbort:new AbortController()};
  const spawn = childProcess.spawn;
  function agent() {
    const send = packet => console.log(JSON.stringify({jsonrpc:'2.0',...packet}));
    require('node:readline').createInterface({input:process.stdin}).on('line',line => {
      const {method,id,params} = JSON.parse(line);
      if (method === 'initialize') return send({id,result:{protocolVersion:1}});
      if (method === 'session/new') return send({id,result:{sessionId:'test-session'}});
      if (!params.prompt[0].text.includes('中文资料')) process.exit(2);
      console.error('Authorization: Bearer hidden-value\nhttps://example.net/hidden-value\n连接失败 ECONNRESET');
      process.exitCode = 1;
      process.stdin.destroy();
    });
  }
  let closed;
  t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
    assert.equal(cmd,'hermes');
    assert.deepEqual(args,['acp']);
    assert.equal(opts.env.PYTHONUTF8,'1');
    assert.equal(opts.env.PYTHONIOENCODING,'utf-8');
    const child = spawn(process.execPath,['-e','('+agent+')()'],opts);
    closed = once(child,'close');
    return child;
  });
  t.after(async () => {
    job.closeHermes?.();
    await closed;
    fs.rmSync(root,{recursive:true,force:true});
  });
  await assert.rejects(runHermes(job,{prompt:'中文资料',progress(){}}),err => {
    assert.match(err.message,/模型服务的连接.*hermes\.stderr\.log/);
    assert.doesNotMatch(err.message,/hidden-value|ECONNRESET/);
    return true;
  });
  const log = fs.readFileSync(path.join(root,'hermes.stderr.log'),'utf8');
  assert.match(log,/连接失败 ECONNRESET/);
  assert.doesNotMatch(log,/hidden-value|中文资料/);
});

test('Hermes requests missing reading or narration files once in the original job', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mx-attachments-'));
  const store = new TaskStore(root);
  const runner = new HostRunner({store,repositoryRoot:path.resolve(import.meta.dirname,'../..')});
  t.after(async () => {await runner.close(); fs.rmSync(root,{recursive:true,force:true});});
  for (const stage of [1,4]) for (const recover of [true,false]) {
    const input = stage === 1 ? {course_material:'课程',goal:'course_outline'} :
      {progression:'manual',inputs:[{type:'topic',content:'缓存'}]};
    const {task_id:id} = store.create(input);
    if (stage === 4) store.continue(id,{run_id:null,revision:0});
    const file = stage === 1 ? 'notes.md' : 'narration.md';
    const jobs = [];
    runner.executeHermes = async (job,{prompt}) => {
      jobs.push(job);
      if (jobs.length === 2) {
        assert.match(prompt,/补写缺失文件/);
        if (recover) fs.writeFileSync(path.join(job.stage.workspace,file),'正文');
      }
      return {agentId:'reader',model:'fixture',result:{kind:'candidate',summary:'稿件',content:'内容',
        choices:[],artifacts:stage === 4 && jobs.length === 1 ? [] : [file]}};
    };
    runner.launch(store.start(id),{hermes:{model:'fixture'}});
    await runner.jobs.get(id).done;
    const saved = store.get(id);
    assert.equal(jobs.length,2,saved.error);
    assert.equal(jobs[0],jobs[1]);
    if (recover) assert.equal(saved.candidates.at(-1)?.artifacts[0].path,file,saved.error);
    else assert.match(saved.error,/工作目录中缺少正文文件/);
  }
});
