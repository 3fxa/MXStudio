import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {once} from 'node:events';
import {runHermes,taskSession} from '../scripts/hermes-runner.mjs';

function agent() {
  const send = packet => console.log(JSON.stringify({jsonrpc:'2.0',...packet}));
  const sessionId = 'acp-123';
  const update = (update, id=sessionId) => send({method:'session/update',params:{sessionId:id,update}});
  const text = (text,id) => update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}},id);
  let load = false;
  require('node:readline').createInterface({input:process.stdin}).on('line',line => {
    const {method,params,id} = JSON.parse(line);
    const reply = result => send({id,result});
    if (method === 'initialize') return reply({protocolVersion:1,agentCapabilities:{loadSession:true}});
    if (method === 'session/new' || method === 'session/load') {
      load = method === 'session/load';
      if (params.sessionId === 'missing') return send({id,error:{code:-32603,message:'private-value'}});
      if (load) text('{"content":"历史回复"}');
      return reply({sessionId:load ? undefined : sessionId,models:{currentModelId:load ? 'custom:reader' : 'other'},
        modes:{availableModes:[{id:'accept_edits'}]}});
    }
    if (method === 'session/set_mode' || method === 'session/set_model') return reply({});
    if (method !== 'session/prompt') return;
    const prompt = params.prompt[0].text;
    if (prompt === '限额') return send({id,error:{code:-32603,message:'quota exceeded private-value'}});
    if (prompt === '审批') {
      return send({method:'session/request_permission',id:100,params:{sessionId,toolCall:{title:'private-value'}}});
    }
    if (prompt === '取消') return update({sessionUpdate:'tool_call'});
    if (prompt === '错误') {
      console.error('Authorization: Bearer private-value\ninvalid model');
      return process.exit(1);
    }
    text('{"content":"其他任务"}','unrelated');
    if (prompt === '中文资料') {
      text('{"content":"临时结果"}');
      update({sessionUpdate:'tool_call',kind:'edit',title:'private-value'});
      text('{"content":"未完成"');
    } else if (prompt.startsWith('请仅修复') && prompt.includes('未完成')) {
      text('{"content":"已');
      text('修复"}');
    } else if (load && prompt === '下一阶段') text('{"content":"本轮"}');
    else text('收到');
    reply({stopReason:'end_turn'});
  });
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mx-acp-test-'));
  const calls = [], children = [], jobs = [];
  const spawn = childProcess.spawn;
  t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
    assert.equal(cmd,'hermes');
    assert.deepEqual(args,['acp']);
    assert.equal(opts.env.PYTHONUTF8,'1');
    assert.equal(opts.env.HERMES_SESSION_ID,undefined);
    const child = spawn(process.execPath,['-e','('+agent+')()'],opts);
    children.push(once(child,'close'));
    const write = child.stdin.write.bind(child.stdin);
    child.stdin.write = (line,...args) => {
      calls.push(JSON.parse(line));
      return write(line,...args);
    };
    return child;
  });
  t.after(async () => {
    for (const job of jobs) job.acp?.close();
    await Promise.all(children);
    fs.rmSync(root,{recursive:true,force:true});
  });
  function stage() {
    const job = {stage:{workspace:root,runDir:root},courseAbort:new AbortController(),session:taskSession(root,'reader',[],'acp')};
    jobs.push(job);
    return job;
  }
  const run = (job,prompt,progress = () => {}) => runHermes(job,{model:'reader',prompt,progress});
  return {root,calls,stage,run};
}

test('ACP repairs in place, then loads the task session without replaying old output', async t => {
  const {root,calls,stage,run} = fixture(t);
  const job = stage();
  const events = [];
  const first = await run(job,'中文资料',message => events.push(message));
  assert.deepEqual(first,{agentId:'acp-123',model:'reader',result:{content:'已修复'}});
  assert.deepEqual(events,['Hermes 正在保存整理结果','Hermes 正在修正返回格式']);
  await assert.rejects(run(job,'限额'),err => /模型服务限额/.test(err.message) && !err.message.includes('private-value'));
  job.acp.close();
  assert.throws(() => taskSession(root,'reader'),/原启动选项/);
  const second = await run(stage(),'下一阶段');
  assert.deepEqual(second.result,{content:'本轮'});
  assert.deepEqual(calls.map(call => call.method),['initialize','session/new','session/set_model','session/set_mode',
    'session/prompt','session/prompt','session/prompt','initialize','session/load','session/set_mode','session/prompt']);
  assert.equal(calls[2].params.modelId,'reader');
  assert.equal(calls[3].params.modeId,'accept_edits');
  assert.equal(calls[8].params.sessionId,'acp-123');
  assert.equal(calls[8].params.cwd,root);
});

test('ACP never replaces an unavailable session or retries rejected approvals', async t => {
  const {calls,stage,run} = fixture(t);
  const job = stage();
  job.session.remember('missing');
  await assert.rejects(run(job,'下一阶段'),err => /恢复原会话/.test(err.message) && !err.message.includes('private-value'));
  assert.deepEqual(calls.map(call => call.method),['initialize','session/load']);
  job.session.forget();
  await assert.rejects(run(stage(),'审批'),/需要交互审批/);
  assert.deepEqual(calls.at(-1).result,{outcome:{outcome:'cancelled'}});
  assert.equal(calls.filter(call => call.method === 'session/prompt').length,1);
});

test('ACP cancels an active turn and caps invalid replies at two attempts', async t => {
  const {calls,stage,run} = fixture(t);
  const job = stage();
  await assert.rejects(run(job,'取消',() => job.courseAbort.abort()),/已停止执行/);
  assert.equal(calls.at(-1).method,'session/cancel');
  await assert.rejects(run(stage(),'无效'),/未返回有效的阶段 JSON/);
  assert.equal(calls.filter(call => call.method === 'session/prompt').length,3);
});

test('ACP process failures keep filtered local diagnostics', async t => {
  const {root,stage,run} = fixture(t);
  await assert.rejects(run(stage(),'错误'),/hermes-1\.stderr\.log/);
  const log = fs.readFileSync(path.join(root,'hermes-1.stderr.log'),'utf8');
  assert.match(log,/invalid model/);
  assert.doesNotMatch(log,/private-value/);
});
