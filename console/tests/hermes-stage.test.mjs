import assert from 'node:assert/strict';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import {once} from 'node:events';
import {runHermes, hermesLimits} from '../scripts/hermes-runner.mjs';
import {openHermesTools} from '../scripts/hermes-tools.mjs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {TaskStore} from '../scripts/agent-store.mjs';
import {HostRunner} from '../scripts/host-runner.mjs';
import {prepareStage} from '../scripts/stage-runner.mjs';

const emptyTools = () => ({active:()=>true,list:()=>[],call:async()=>({})});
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

async function rpc(config, method, params, headers = {}) {
  const response = await fetch(config.url,{method:'POST',headers:{
    'Content-Type':'application/json',...Object.fromEntries(config.headers.map(h=>[h.name,h.value])),...headers},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  return {status:response.status,packet:await response.json()};
}

test('native submission corrects missing attachments in the same turn without parsing chat', async t => {
  const {store,runner,id,task} = setup(t);
  let calls = 0;
  runner.executeHermes = async (job,{prompt}) => {
    calls++;
    assert.doesNotMatch(prompt,/缓存|JSON|sha256/);
    const current = await job.nativeTools.call('current_task',{});
    assert.equal(current.selected_topic,'缓存');
    assert.match(current.delivery,/narration.md/);
    const context = JSON.parse(fs.readFileSync(current.context_file,'utf8'));
    assert.equal(context.stage,4);
    assert.ok(context.inputs.some(item=>item.content_file && fs.readFileSync(item.content_file,'utf8') === '缓存'));
    const candidate = {kind:'candidate',summary:'稿件',content:'交付说明',choices:[],artifacts:['narration.md']};
    await assert.rejects(job.nativeTools.call('submit_result',candidate),/缺少正文/);
    fs.writeFileSync(path.join(job.stage.workspace,'narration.md'),'以一次缓存命中为例。');
    fs.writeFileSync(path.join(job.stage.workspace,'delivery.md'),'已按用户要求完成。');
    delete candidate.content;
    candidate.content_file = 'delivery.md';
    assert.equal((await job.nativeTools.call('submit_result',candidate)).received,true);
    assert.equal(job.nativeResult.result.content,'已按用户要求完成。');
    assert.equal((await job.nativeTools.call('submit_result',candidate)).duplicate,true);
    await assert.rejects(job.nativeTools.call('submit_result',{...candidate,summary:'不同版本'}),/已接收/);
    return {agentId:'native-main',model:'fixture'};
  };
  runner.launch(task,{hermes:{model:'fixture'}});
  await runner.jobs.get(id).done;
  assert.equal(calls,1);
  const saved = store.get(id);
  assert.equal(saved.status,'complete',saved.error);
  assert.equal(saved.candidates.at(-1).content,'以一次缓存命中为例。');
  assert.equal(saved.candidates.at(-1).agent_id,'native-main');
});

test('native tools reject stale runs, path escape and unknown tools', async t => {
  const {store,runner,id,task} = setup(t);
  let toolCall;
  runner.executeHermes = async job => {
    toolCall = job.nativeTools.call;
    await assert.rejects(toolCall('unknown',{}),/未知工具/);
    await assert.rejects(toolCall('submit_result',{kind:'candidate',summary:'稿件',content_file:'../task.json',choices:[],artifacts:[]}),/非法文件路径/);
    job.stopped = true;
    await assert.rejects(toolCall('submit_result',{}),/停止或过期/);
    return {agentId:'s'};
  };
  runner.launch(task,{hermes:{}});
  await runner.jobs.get(id).done;
  assert.equal(store.get(id).candidates.length,0);
  await assert.rejects(toolCall('current_task',{}),/停止或过期/);
});

test('stage transitions expose full approved source files without putting them in notifications', async t => {
  const original = '原文中的例子和适用条件需要完整保留。'.repeat(3000);
  const {store,runner,id,task} = setup(t,{course_material:original,goal:'topics'});
  runner.executeHermes = async (job,{prompt}) => {
    assert.ok(prompt.length < 200);
    assert.ok(!prompt.includes(original.slice(0,30)));
    if (job.stage.task.stage === 1) {
      fs.writeFileSync(path.join(job.stage.workspace,'full-source.md'),original);
      await job.nativeTools.call('submit_result',{kind:'candidate',summary:'原文',content:'课程大纲',choices:[],artifacts:['full-source.md']});
    } else {
      const context = JSON.parse(fs.readFileSync(job.stage.contextFile,'utf8'));
      const source = context.approved.find(item=>item.stage === 1).files[0];
      assert.equal(path.basename(source.path),'full-source.md');
      assert.equal(fs.readFileSync(source.path,'utf8'),original);
      const choices = Array.from({length:job.stage.task.topic_count},(_,index)=>'选题 ' + index);
      await job.nativeTools.call('submit_result',{kind:'candidate',summary:'选题',content:'候选方向',choices,
        choice_details:choices.map(title=>title + '的具体例子'),artifacts:[]});
    }
    return {agentId:'main',model:'fixture'};
  };
  runner.launch(task,{hermes:{}});
  await runner.jobs.get(id).done;
  assert.equal(store.get(id).stage,2,store.get(id).error);
  runner.launch(store.start(id),{hermes:{}});
  await runner.jobs.get(id).done;
  assert.equal(store.get(id).candidates.at(-1).stage,2,store.get(id).error);
});

test('MCP transport provides structured errors and rejects unauthenticated or expired access', async t => {
  let active = true;
  const bridge = await openHermesTools({active:()=>active,list:()=>[{name:'submit_result',inputSchema:{type:'object'}}],
    call:async()=>{throw Error('缺少 narration.md');}});
  t.after(()=>bridge.close());
  assert.equal((await rpc(bridge.config,'initialize',{})).packet.result.serverInfo.name,'mxstudio');
  assert.equal((await rpc(bridge.config,'tools/list')).packet.result.tools[0].name,'submit_result');
  const error = (await rpc(bridge.config,'tools/call',{name:'submit_result',arguments:{}})).packet.result;
  assert.equal(error.isError,true);
  assert.match(error.content[0].text,/narration.md/);
  assert.equal((await rpc(bridge.config,'tools/list',{}, {Authorization:'Bearer wrong'})).status,403);
  assert.equal((await rpc(bridge.config,'tools/list',{}, {Origin:'https://example.org'})).status,403);
  active = false;
  assert.equal((await rpc(bridge.config,'tools/list')).status,410);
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

test('native runner ignores prose, preserves worker continuation and bounds missing submissions', async t => {
  const events = [], prompts = [], waits = [];
  const job = {stage:{task:{stage:1}},nativeTools:emptyTools(),acp:{
    start:async()=>({agentId:'main'}),close(){},timeout(){},wait:async ms=>waits.push(ms),
    turn:async text=>{prompts.push(text); if (prompts.length < 3) job.waitingForWorkers = true;
      else job.nativeResult = {result:{kind:'candidate',content:'汇总'}}; return '自然语言回复，完全不是 JSON。';}
  }};
  t.after(()=>job.closeHermes?.());
  const reply = await runHermes(job,{prompt:'任务已更新',progress:message=>events.push(message)});
  assert.equal(reply.result.content,'汇总');
  assert.deepEqual(waits,[5000,10000]);
  assert.equal(events.length,1);
  assert.match(prompts[0],/原生工具/);
  for (const waiting of [false,true]) {
    let turns = 0;
    const bounded = {stage:{task:{stage:1}},nativeTools:emptyTools(),limits:{timeout:5000,wait:6000,repairs:2},
      acp:{start:async()=>({agentId:'bounded'}),close(){},timeout(){},wait:async()=>{},
        turn:async()=>{turns++; bounded.waitingForWorkers = waiting; return '{"kind":"candidate"}';}}};
    t.after(()=>bounded.closeHermes?.());
    await assert.rejects(runHermes(bounded,{prompt:'任务',progress(){}}),waiting ? /等待子任务/ : /submit_result/);
    assert.ok(turns <= 3);
  }
  assert.equal(hermesLimits({stage:4}).timeout,1800000);
  assert.equal(hermesLimits({stage:7}).timeout,3600000);
});

test('ACP loads the saved session with fresh MCP tools and accepts natural final text', async t => {
  const {store,runner,id,task} = setup(t);
  store.bindHermesSession(id,task.run_id,'main','saved-main');
  const updated = store.get(id);
  const spawn = childProcess.spawn;
  function agent() {
    const fs = require('node:fs');
    const path = require('node:path');
    let config;
    const send = packet => console.log(JSON.stringify({jsonrpc:'2.0',...packet}));
    async function call(name,args) {
      const response = await fetch(config.url,{method:'POST',headers:{'Content-Type':'application/json',
        ...Object.fromEntries(config.headers.map(h=>[h.name,h.value]))},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
      const reply = await response.json();
      if (reply.result.isError) throw Error(reply.result.content[0].text);
      return JSON.parse(reply.result.content[0].text);
    }
    require('node:readline').createInterface({input:process.stdin}).on('line',async line => {
      const {method,id,params} = JSON.parse(line);
      if (method === 'initialize') return send({id,result:{protocolVersion:1,agentCapabilities:{loadSession:true}}});
      if (method === 'session/new') process.exit(9);
      if (method === 'session/load') {
        if (params.sessionId !== 'saved-main' || params.mcpServers.length !== 1) process.exit(8);
        config = params.mcpServers[0]; return send({id,result:{}});
      }
      if (method === 'session/prompt') {
        const current = await call('current_task',{});
        fs.writeFileSync(path.join(current.workspace,'narration.md'),'中文口播稿');
        await call('submit_result',{kind:'candidate',summary:'口播',content:'已完成',choices:[],artifacts:['narration.md']});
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
    const job = {stage:{workspace:root,runDir:root,task:{stage:1}},courseAbort:new AbortController(),nativeTools:emptyTools()};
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
