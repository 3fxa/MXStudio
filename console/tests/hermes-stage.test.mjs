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
import {prepareStage} from '../scripts/stage-runner.mjs';

const repositoryRoot = path.resolve(import.meta.dirname,'../..');

function setup(t, input = {progression:'manual',inputs:[{type:'topic',content:'缓存'}]}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-native-'));
  const store = new TaskStore(root);
  const runner = new HostRunner({store,repositoryRoot});
  t.after(async () => {await runner.close(); fs.rmSync(root,{recursive:true,force:true});});
  const id = store.create(input).task_id;
  if (input.inputs) store.continue(id,{run_id:null,revision:0});
  return {store,runner,id,task:store.start(id)};
}

function deliver(job,name,text) {
  fs.writeFileSync(path.join(job.stage.workspace,job.stage.context.output_dir,name),text);
  return {agentId:'main',text:'已完成，供审阅。'};
}

test('only a fresh narration file counts, even when chat claims success',async t => {
  const {store,runner,id,task} = setup(t);
  fs.writeFileSync(path.join(store.workspace(id),'narration.md'),'旧稿');
  let calls = 0;
  runner.executeHermes = async job => {
    if (!calls++) return {agentId:'main',text:'{"kind":"candidate"}'};
    return deliver(job,'narration.md','真正的新稿');
  };
  runner.launch(task,{hermes:{}});
  await runner.jobs.get(id).done;
  assert.equal(calls,2);
  assert.equal(store.get(id).candidates.at(-1)?.content,'真正的新稿',store.get(id).error);
});

test('full request and consecutive feedback survive session recovery',t=>{
  const {store,id,task} = setup(t);
  task.request = '第一行\n00:00.000 --> 00:01.000\n原句';
  task.feedback = ['保留例子','只改最后一句'].map((message,revision)=>({message,target_stage:4,revision}));
  const stage = prepareStage(task,store,repositoryRoot,[],true);
  assert.equal(fs.readFileSync(stage.context.request_file,'utf8'),task.request);
  assert.deepEqual(stage.context.feedback.map(item=>item.message),['保留例子','只改最后一句']);
  assert.ok(!stage.prompt.includes('原句'));
});

test('stage transitions expose full approved source files without putting them in notifications', async t => {
  const original = '原文中的例子和适用条件需要完整保留。'.repeat(3000);
  const {store,runner,id,task} = setup(t,{course_material:original,goal:'topics',progression:'manual'});
  runner.executeHermes = async (job,{prompt}) => {
    assert.ok(prompt.length < 200);
    assert.ok(!prompt.includes(original.slice(0,30)));
    if (job.stage.task.stage === 1) {
      deliver(job,'full-source.md',original);
      deliver(job,'outline.md','课程大纲');
    } else {
      const context = JSON.parse(fs.readFileSync(job.stage.contextFile,'utf8'));
      const source = context.approved.find(item=>item.stage === 1).files[0];
      assert.equal(path.basename(source.path),'full-source.md');
      assert.equal(fs.readFileSync(source.path,'utf8'),original);
      const choices = Array.from({length:job.stage.task.topic_count},(_,index)=>'选题 ' + index);
      deliver(job,'topics.json',JSON.stringify(choices.map(title=>({title,detail:title+'的例子'}))));
    }
    return {agentId:'main',model:'fixture'};
  };
  runner.launch(task,{hermes:{}});
  await runner.jobs.get(id).done;
  assert.equal(store.get(id).stage,2,store.get(id).error);
  runner.launch(store.start(id),{hermes:{}});
  await runner.jobs.get(id).done;
  const saved = store.get(id);
  assert.equal(saved.candidates.at(-1).stage,2,saved.error);
  store.continue(id,{run_id:saved.run_id,revision:saved.revision,choice:saved.next.choices[1]});
  const next = prepareStage(store.start(id),store,repositoryRoot,[],true);
  const topic = next.context.inputs.find(item=>item.type === 'topic');
  assert.equal(fs.readFileSync(topic.content_file,'utf8'),saved.next.choices[1]);
  assert.equal(topic.detail,saved.next.choices[1]+'的例子');
});

test('native video handoff preserves bound narration and installed production interfaces', t => {
  const {store,task} = setup(t,{progression:'manual',inputs:[{type:'narration',content:'这是一段已提供的口播。'}]});
  const stage = prepareStage(task,store,repositoryRoot,[],true);
  const context = JSON.parse(fs.readFileSync(stage.contextFile,'utf8'));
  assert.equal(task.stage,6);
  assert.equal(context.video.directory,'motion/' + task.run_id);
  assert.ok(fs.existsSync(context.narration_context));
  assert.ok(fs.existsSync(path.join(stage.workspace,context.video.cues)));
  for (const file of [...context.skills,context.video.storyboard_guide,context.video.audio_guide])
    assert.ok(fs.existsSync(file),file);
  assert.doesNotMatch(stage.prompt,/这是一段|storyboard|JSON|sha256/);
});

test('waiting for workers uses the original session and respects its budget',async t=>{
  const {store,runner,id,task} = setup(t);
  let waits = 0;
  runner.executeHermes = async job => {
    job.limits.wait = 5000;
    job.acp = {wait:async()=>{waits++;}};
    return deliver(job,'waiting.txt','等待中');
  };
  runner.launch(task,{hermes:{}});
  await runner.jobs.get(id).done;
  assert.equal(waits,1);
  assert.match(store.get(id).error,/等待子任务/);
});

test('ACP loads the saved session without additional tools and accepts natural final text', async t => {
  const {store,runner,id,task} = setup(t);
  store.bindHermesSession(id,task.run_id,'main','saved-main');
  const updated = store.get(id);
  const spawn = childProcess.spawn;
  function agent() {
    const fs = require('node:fs');
    const path = require('node:path');
    const send = packet => console.log(JSON.stringify({jsonrpc:'2.0',...packet}));
    require('node:readline').createInterface({input:process.stdin}).on('line',async line => {
      const {method,id,params} = JSON.parse(line);
      if (method === 'initialize') return send({id,result:{protocolVersion:1,agentCapabilities:{loadSession:true}}});
      if (method === 'session/new') process.exit(9);
      if (method === 'session/load') {
        if (params.sessionId !== 'saved-main' || params.mcpServers.length !== 0) process.exit(8);
        return send({id,result:{}});
      }
      if (method === 'session/prompt') {
        const status = params.prompt[0].text.match(/[^\n]+status\.json/)[0].split('任务文件 ')[1];
        const current = JSON.parse(fs.readFileSync(status,'utf8'));
        fs.writeFileSync(path.join(current.workspace,current.output_dir,'narration.md'),'中文口播稿');
        send({method:'session/update',params:{sessionId:'saved-main',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'口播已交付，请查收。'}}}});
        return send({id,result:{stopReason:'end_turn'}});
      }
    });
  }
  const closed = [];
  t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
    assert.equal(cmd,'hermes');
    assert.equal(opts.env.PYTHONUTF8,'1');
    const child = spawn(process.execPath,['-e','('+agent+')()'],opts);
    closed.push(once(child,'close'));
    return child;
  });
  runner.launch(updated,{hermes:{}});
  await runner.jobs.get(id).done;
  await Promise.all(closed);
  assert.equal(store.get(id).status,'complete',store.get(id).error);
  assert.equal(store.get(id).hermes_sessions.main,'saved-main');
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

test('ACP denies permission request, cancels active prompt, and records sanitized diagnostics', async t => {
  const cases = [
    {
      name:'selected-deny',
      options:[
        {optionId:'allow_once',kind:'allow_once',name:'Allow edit'},
        {optionId:'deny',kind:'reject_once',name:'Deny'},
      ],
      expectedOutcome:{outcome:'selected',optionId:'deny'},
    },
    {
      name:'fallback-cancelled',
      options:[{optionId:'allow_once',kind:'allow_once',name:'Allow edit'}],
      expectedOutcome:{outcome:'cancelled'},
    },
  ];
  const spawn = childProcess.spawn;
  for (const item of cases) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'mx-acp-perm-'));
    const traceFile = path.join(root,'trace.json');
    const job = {stage:{workspace:root,runDir:root,task:{stage:1}},courseAbort:new AbortController()};
    function agent(options, outFile) {
      const fsMod = require('node:fs');
      const send = packet => console.log(JSON.stringify({jsonrpc:'2.0',...packet}));
      const received = [];
      let promptId = null;
      const rl = require('node:readline').createInterface({input:process.stdin});
      rl.on('line',line => {
        const msg = JSON.parse(line);
        received.push(msg);
        if (msg.method === 'initialize') return send({id:msg.id,result:{protocolVersion:1}});
        if (msg.method === 'session/new') return send({id:msg.id,result:{sessionId:'perm-session'}});
        if (msg.method === 'session/prompt') {
          promptId = msg.id;
          return send({
            id:99,
            method:'session/request_permission',
            params:{
              sessionId:'perm-session',
              toolCall:{
                kind:'edit',
                title:'Approve edit: C:/outside/transcribe.py https://secret.example/x',
                rawInput:{
                  tool:'write_file',
                  arguments:{path:'C:/outside/transcribe.py',content:'Authorization: Bearer leaked-secret'},
                },
              },
              options,
            },
          });
        }
        if (msg.method === 'session/cancel' && promptId !== null) {
          send({id:promptId,result:{stopReason:'cancelled'}});
        }
      });
      rl.on('close',() => {
        fsMod.writeFileSync(outFile,JSON.stringify(received));
      });
    }
    let closed;
    const mock = t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
      assert.equal(cmd,'hermes');
      assert.deepEqual(args,['acp']);
      const script = `(${agent})(${JSON.stringify(item.options)},${JSON.stringify(traceFile)})`;
      const child = spawn(process.execPath,['-e',script],opts);
      closed = once(child,'close');
      return child;
    });
    try {
      await assert.rejects(runHermes(job,{prompt:'课程',progress(){}}),err => {
        assert.match(err.message,/Hermes 请求额外授权，请在 Hermes 中确认权限后重试。本机诊断见 runs\/.*\/hermes\.stderr\.log$/);
        assert.doesNotMatch(err.message,/。。|transcribe\.py|secret\.example|leaked-secret/);
        return true;
      });
      await closed;
      const log = fs.readFileSync(path.join(root,'hermes.stderr.log'),'utf8');
      assert.match(log,/\[permission_request\]/);
      assert.match(log,/kind=edit/);
      assert.match(log,/tool=write_file/);
      assert.match(log,/C:\/outside\/transcribe\.py/);
      assert.match(log,/\[URL\]/);
      assert.doesNotMatch(log,/secret\.example|leaked-secret/);
      const trace = JSON.parse(fs.readFileSync(traceFile,'utf8'));
      const permReplyIndex = trace.findIndex(m => m.id === 99 && m.result);
      const cancelIndex = trace.findIndex(m => m.method === 'session/cancel');
      assert.ok(permReplyIndex >= 0,`${item.name}: missing permission reply`);
      assert.deepEqual(trace[permReplyIndex].result,{outcome:item.expectedOutcome});
      assert.ok(cancelIndex > permReplyIndex,`${item.name}: session/cancel must follow permission reply`);
      assert.deepEqual(trace[cancelIndex].params,{sessionId:'perm-session'});
    } finally {
      mock.mock.restore();
      job.closeHermes?.();
      await closed;
      fs.rmSync(root,{recursive:true,force:true});
    }
  }
});
