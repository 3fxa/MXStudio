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
  assert.match(prompts[0],/写入文件与临时脚本仅限当前工作目录内/);
  assert.match(prompts[0],/终端保持在当前工作目录/);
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

test('Hermes prompt restricts file writes and terminal cwd for material_reader', async () => {
  const prompts = [];
  const job = {stage:{agent:{role:'material_reader'}}, acp:{
    start:async () => ({agentId:'reader'}),
    turn:async prompt => {prompts.push(prompt); return '{"kind":"candidate","content":"大纲","choices":[],"artifacts":[]}';},
  }};
  await runHermes(job,{prompt:'课程链接',progress(){}});
  assert.match(prompts[0],/写入文件与临时脚本仅限当前工作目录内/);
  assert.match(prompts[0],/终端保持在当前工作目录/);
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
