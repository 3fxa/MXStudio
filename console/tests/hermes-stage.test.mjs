import assert from 'node:assert/strict';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import {once} from 'node:events';
import {runHermes} from '../scripts/hermes-runner.mjs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createAgentApi} from '../scripts/agent-api.mjs';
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
  assert.equal(fs.readFileSync(path.join(store.workspace(id),'project','narration.md'),'utf8'),'真正的新稿');
});

test('cancelled writers cannot publish and a retry cannot inherit their delivery', async t=>{
  const {store,runner,id,task} = setup(t);
  let release;
  runner.executeHermes = job=>new Promise(resolve=>{release=()=>resolve(deliver(job,'narration.md','迟到的稿件'));});
  runner.launch(task,{hermes:{}});
  const stopped = runner.stop(id);
  store.cancel(id,{run_id:task.run_id,revision:task.revision});
  release();
  await stopped;
  assert.equal(store.get(id).candidates.length,0);
  runner.executeHermes = async job=>{
    assert.equal(fs.readFileSync(path.join(job.stage.workspace,'project','narration.md'),'utf8'),'');
    assert.deepEqual(fs.readdirSync(path.join(job.stage.workspace,job.stage.context.output_dir)),[]);
    return deliver(job,'narration.md','新一轮');
  };
  runner.launch(store.start(id),{hermes:{}});
  await runner.jobs.get(id).done;
  assert.equal(store.get(id).candidates.at(-1)?.content,'新一轮',store.get(id).error);
});

test('imported narration revisions read the bound script and restore edits to the working copy',t=>{
  const {store,id,task} = setup(t,{progression:'manual',inputs:[{type:'narration',content:'原文。'}]});
  store.feedback(id,{run_id:task.run_id,revision:task.revision,target_stage:4,message:'改结尾'});
  const first = prepareStage(store.start(id),store,repositoryRoot,[],true);
  const file = path.join(first.workspace,'project','narration.md');
  assert.equal(fs.readFileSync(file,'utf8'),'原文。');
  fs.writeFileSync(file,'不应继承的改动');
  store.feedback(id,{run_id:first.runId,revision:first.task.revision,target_stage:4,message:'保留例子'});
  const second = prepareStage(store.start(id),store,repositoryRoot,[],true);
  assert.equal(fs.readFileSync(file,'utf8'),'原文。');
  assert.ok(second.prompt.endsWith('保留例子'));
  assert.doesNotMatch(second.prompt,/改结尾/);
});

test('existing user project files are never adopted as managed drafts',t=>{
  const {store,id,task} = setup(t);
  const project = path.join(store.workspace(id),'project');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project,'narration.md'),'已有文件');
  assert.throws(()=>prepareStage(task,store,repositoryRoot,[],true),/已有其他文件/);
  assert.equal(fs.readFileSync(path.join(project,'narration.md'),'utf8'),'已有文件');
});

test('full request and consecutive feedback survive session recovery',t=>{
  const {store,id,task} = setup(t);
  task.request = '第一行\n00:00.000 --> 00:01.000\n原句';
  task.feedback = ['保留例子','只改最后一句'].map((message,revision)=>({message,target_stage:4,revision}));
  const stage = prepareStage(task,store,repositoryRoot,[],true);
  assert.ok(stage.opening().includes(task.request));
  assert.match(stage.opening(),/保留例子/);
  assert.doesNotMatch(stage.prompt,/保留例子|status\.json/);
  assert.ok(stage.prompt.endsWith('只改最后一句'));
  assert.ok(!stage.prompt.includes('原句'));
});

test('stage transitions expose full approved source files without putting them in notifications', async t => {
  const original = '原文中的例子和适用条件需要完整保留。'.repeat(3000);
  const {store,runner,id,task} = setup(t,{course_material:original,goal:'topics',progression:'manual'});
  runner.executeHermes = async (job,{prompt}) => {
    assert.doesNotMatch(prompt,/status\.json|current_task|submit_result/);
    assert.ok(!fs.existsSync(path.join(job.stage.runDir,'context','status.json')));
    assert.ok(!prompt.includes(original.slice(0,30)));
    if (job.stage.task.stage === 1) {
      deliver(job,'full-source.md',original);
      deliver(job,'outline.md','课程大纲');
    } else {
      const source = path.join(job.stage.workspace,'project','transcript.md');
      assert.equal(fs.readFileSync(source,'utf8'),original);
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
  assert.ok(next.prompt.includes(saved.next.choices[1]+'的例子'));
  assert.ok(!next.prompt.includes(saved.next.choices[0]+'的例子'));
});

test('manual course automatically reaches cards and stops until a valid selection',async t=>{
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mx-chat-'));
  const api = createAgentApi({root,repositoryRoot,automaticHermes:true});
  t.after(async()=>{await api.close();fs.rmSync(root,{recursive:true,force:true});});
  const {runner,store} = api;
  const id = store.create({progression:'manual',goal:'topics',course_material:'缓存课程',request:'给我 3 个选题'}).task_id;
  const stages = [];
  runner.executeHermes = async (job,{prompt})=>{
    const stage = job.stage.task.stage;
    stages.push(stage);
    if (stage === 1) {
      job.saveSession('main');
      deliver(job,'outline.md','课程大纲');
      return deliver(job,'body.md','课程正文');
    }
    assert.equal(job.savedSession,'main');
    assert.doesNotMatch(prompt,/status\.json|课程正文|给我 3 个选题/);
    if (stage === 2) return deliver(job,'topics.json',JSON.stringify(['命中','淘汰','回源'].map(title=>({title,detail:title+'说明'}))));
    assert.match(prompt,/淘汰说明/);
    return deliver(job,'narration.md','缓存淘汰。');
  };
  const done = once(store,'attention',{signal:AbortSignal.timeout(5000)});
  runner.launch(store.start(id),{hermes:{}});
  await done;
  await new Promise(resolve=>setImmediate(resolve));
  const cards = store.get(id);
  assert.equal(cards.status,'complete',cards.error);
  assert.deepEqual(stages,[1,2]);
  const input = {run_id:cards.run_id,revision:cards.revision};
  assert.throws(()=>store.continue(id,input),/选题/);
  assert.throws(()=>store.continue(id,{...input,choice:'旧选题'}),/选题/);
  store.continue(id,{...input,choice:'淘汰'});
  runner.launch(store.start(id),{hermes:{}});
  await runner.jobs.get(id).done;
  assert.deepEqual(stages,[1,2,4]);
  assert.equal(store.get(id).status,'complete',store.get(id).error);
  assert.deepEqual(store.get(id).hermes_sessions,{main:'main'});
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

for (const recover of [false,true]) test('ACP resumes without repeating the brief or recovers on load failure: '+recover, async t => {
  const {store,runner,id,task} = setup(t,{progression:'manual',inputs:[{type:'topic',content:'缓存'}],request:'用两句讲清'});
  fs.mkdirSync(path.join(store.workspace(id),'project'));
  store.bindHermesSession(id,task.run_id,'main','saved-main');
  const updated = store.get(id);
  const spawn = childProcess.spawn;
  function agent(recover) {
    const fs = require('node:fs');
    const path = require('node:path');
    const send = packet => console.log(JSON.stringify({jsonrpc:'2.0',...packet}));
    require('node:readline').createInterface({input:process.stdin}).on('line',async line => {
      const {method,id,params} = JSON.parse(line);
      if (method === 'initialize') return send({id,result:{protocolVersion:1,agentCapabilities:{loadSession:true}}});
      if (method === 'session/new') return send({id,result:{sessionId:'replacement'}});
      if (method === 'session/load') {
        if (params.sessionId !== 'saved-main' || params.mcpServers.length !== 0) process.exit(8);
        return send(recover ? {id,error:{code:-1,message:'missing'}} : {id,result:{}});
      }
      if (method === 'session/prompt') {
        const text = params.prompt[0].text;
        if (/status\.json/.test(text) || text.includes('用两句讲清') !== recover || !text.includes('选定题目：缓存')) process.exit(6);
        fs.writeFileSync(path.join(text.match(/交付目录：(delivery-[a-f0-9-]+)/)[1],'narration.md'),'中文口播稿');
        send({method:'session/update',params:{sessionId:'saved-main',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'口播已交付，请查收。'}}}});
        return send({id,result:{stopReason:'end_turn'}});
      }
    });
  }
  const closed = [];
  t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
    assert.equal(cmd,'hermes');
    assert.equal(opts.env.PYTHONUTF8,'1');
    const child = spawn(process.execPath,['-e','('+agent+')('+recover+')'],opts);
    closed.push(once(child,'close'));
    return child;
  });
  runner.launch(updated,{hermes:{}});
  await runner.jobs.get(id).done;
  await runner.close();
  await Promise.all(closed);
  assert.equal(store.get(id).status,'complete',store.get(id).error);
  assert.equal(store.get(id).hermes_sessions.main,recover ? 'replacement' : 'saved-main');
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

for (const allow of [true,false]) test('main Hermes permission resumes same prompt, allow=' + allow,async t => {
  const {runner,store,id,task} = setup(t);
  const spawn = childProcess.spawn;
  function agent() {
    const send = packet => console.log(JSON.stringify({jsonrpc:'2.0',...packet}));
    let promptId;
    require('node:readline').createInterface({input:process.stdin}).on('line',line => {
      const msg = JSON.parse(line);
      if (msg.method === 'initialize') send({id:msg.id,result:{protocolVersion:1}});
      if (msg.method === 'session/new') send({id:msg.id,result:{sessionId:'main'}});
      if (msg.method === 'session/prompt') {
        promptId = msg.id;
        send({id:101,method:'session/request_permission',params:{sessionId:'main',
          toolCall:{kind:'edit',title:'Approve edit',rawInput:{arguments:{path:'C:/outside/asr.py',content:'private'}}},
          options:[{kind:'allow_once',optionId:'allow_once'},{kind:'reject_once',optionId:'deny'}]}});
      }
      if (msg.id === 101) {
        send({method:'session/update',params:{sessionId:'main',update:{sessionUpdate:'agent_message_chunk',
          content:{type:'text',text:msg.result.outcome.optionId}}}});
        send({id:promptId,result:{stopReason:'end_turn'}});
      }
    });
  }
  t.mock.method(childProcess,'spawn',(_cmd,_args,opts)=>spawn(process.execPath,['-e','('+agent+')()'],opts));
  const job = {runId:task.run_id,stage:{workspace:store.workspace(id),task},interactive:true,courseAbort:new AbortController()};
  runner.jobs.set(id,job);
  try {
    const result = await runHermes(job,{prompt:'测试',progress:() => {
      if (!job.permission) return;
      assert.match(job.permission.description,/asr\.py/);
      assert.doesNotMatch(job.permission.description,/private/);
      const input = {run_id:task.run_id,permission_id:job.permission.id,allow};
      assert.throws(()=>runner.answerPermission(task,{...input,run_id:'stale'}),/已结束/);
      runner.answerPermission(task,input);
      assert.throws(()=>runner.answerPermission(task,input),/已结束/);
    }});
    assert.equal(result.text,allow ? 'allow_once' : 'deny');
  } finally {
    const closed = once(job.child,'close');
    job.closeHermes?.();
    await closed;
    runner.jobs.delete(id);
  }
});

function observeAcp(t) {
  const spawn = childProcess.spawn;
  const children = [];
  function agent() {
    const fs = require('node:fs');
    const path = require('node:path');
    const send = msg => console.log(JSON.stringify({jsonrpc:'2.0',...msg}));
    require('node:readline').createInterface({input:process.stdin}).on('line',line => {
      const {id,method,params} = JSON.parse(line);
      fs.appendFileSync('acp.log',method + '\n');
      if (method === 'initialize') return send({id,result:{agentCapabilities:{loadSession:true}}});
      if (method === 'session/new') return send({id,result:{sessionId:'main-'+process.pid}});
      if (method !== 'session/prompt') return send({id,result:{}});
      const text = params.prompt[0].text;
      const dir = text.match(/交付目录：(delivery-[a-f0-9-]+)/)[1];
      const write = (name,body) => fs.writeFileSync(path.join(dir,name),body);
      send({method:'session/update',params:{sessionId:params.sessionId,update:{sessionUpdate:'tool_call',kind:'edit'}}});
      if (text.includes('整理资料')) {
        write('outline.md','缓存大纲');
        write('body.md','缓存原文');
      } else if (text.includes('个选题')) {
        write('topics.json',JSON.stringify(['命中','淘汰','回源'].map(title=>({title,detail:title+'说明'}))));
      } else write('narration.md','缓存口播稿');
      send({id,result:{stopReason:'end_turn'}});
    });
  }
  t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
    assert.equal(cmd,'hermes');
    const child = spawn(process.execPath,['-e','('+agent+')()'],opts);
    children.push(child);
    return child;
  });
  return children;
}

test('one main ACP serves automatic topics, user selection and revision, then closes before video',async t => {
  const children = observeAcp(t);
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mx-main-'));
  const api = createAgentApi({root,repositoryRoot,automaticHermes:true});
  t.after(async()=>{await api.close();fs.rmSync(root,{recursive:true,force:true});});
  const {store,runner} = api;
  const id = store.create({progression:'manual',goal:'topics',course_material:'缓存课程',request:'给我 3 个选题'}).task_id;
  const ready = once(store,'attention',{signal:AbortSignal.timeout(10000)});
  runner.launch(store.start(id),{hermes:{}});
  await ready;
  await new Promise(resolve=>setImmediate(resolve));
  const cards = store.get(id);
  assert.equal(cards.stage,2,cards.error);
  assert.equal(runner.mainSessions.size,1);
  assert.equal(children.length,1);
  assert.equal(children[0].exitCode,null);
  store.continue(id,{run_id:cards.run_id,revision:cards.revision,choice:'淘汰'});
  const run = async () => {
    runner.launch(store.start(id),{hermes:{}});
    await runner.jobs.get(id).done;
    const saved = store.get(id);
    assert.equal(saved.status,'complete',saved.error);
    assert.equal(saved.hermes_sessions.main,cards.hermes_sessions.main);
    return saved;
  };
  const narration = await run();
  store.feedback(id,{run_id:narration.run_id,revision:narration.revision,target_stage:4,message:'简短一些'});
  await runner.stop(id,{keepMain:true});
  const revised = await run();
  assert.equal(children.length,1);
  assert.equal(revised.events.filter(e=>e.client_event_id==='hermes-tool-1').length,4);
  assert.deepEqual(fs.readFileSync(path.join(store.workspace(id),'acp.log'),'utf8').trim().split('\n'),
    ['initialize','session/new',...Array(4).fill('session/prompt')]);
  const exited = once(children[0],'close');
  store.continue(id,{run_id:revised.run_id,revision:revised.revision});
  runner.executeHermes = async job=>{
    assert.equal(job.mainSessions,undefined);
    assert.equal(job.savedSession,undefined);
    throw Error('video boundary');
  };
  runner.launch(store.start(id),{hermes:{}});
  await runner.jobs.get(id).done;
  await exited;
  assert.equal(runner.mainSessions.size,0);
  assert.equal(store.get(id).error,'video boundary');
});

for (const mode of ['idle','disconnect','model']) test('main ACP restores saved session after '+mode,async t=>{
  const children = observeAcp(t);
  const {store,runner,id,task} = setup(t);
  runner.launch(task,{hermes:{}});
  const job = runner.jobs.get(id);
  if (mode === 'idle') job.limits.idle = 30;
  const exited = once(children[0],'close',{signal:AbortSignal.timeout(10000)});
  await job.done;
  const first = store.get(id);
  assert.equal(first.status,'complete',first.error);
  if (mode === 'disconnect') children[0].kill();
  if (mode !== 'model') await exited;
  store.feedback(id,{run_id:first.run_id,revision:first.revision,target_stage:4,message:'更短'});
  runner.launch(store.start(id),{hermes:mode === 'model' ? {model:'another'} : {}});
  await runner.jobs.get(id).done;
  await exited;
  assert.equal(children.length,2);
  assert.equal(store.get(id).hermes_sessions.main,first.hermes_sessions.main);
  assert.equal(store.get(id).status,'complete',store.get(id).error);
  assert.match(fs.readFileSync(path.join(store.workspace(id),'acp.log'),'utf8'),/initialize\nsession\/load\n/);
  await runner.stop(id);
  assert.equal(runner.mainSessions.size,0);
  assert.notEqual(children[1].exitCode,null);
});
