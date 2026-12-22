import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  const {runHermes} = await import('../scripts/hermes-runner.mjs');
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
  const {runHermes,hermesLimits} = await import('../scripts/hermes-runner.mjs');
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
