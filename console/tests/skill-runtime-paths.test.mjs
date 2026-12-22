import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { courseTranscriptPath } from '../public/production-workflow.mjs';
import { workbenchPaths } from '../scripts/runtime-paths.mjs';

test('the local task directory is independent of the port and accepts a custom location', () => {
  const data = path.join(os.homedir(), '.mxstudio', 'workbench', 'executors', 'host');
  assert.deepEqual(workbenchPaths({XIXI_PORT:'4173'}), {data, executor:'host', previews:path.join(data,'demo-previews')});
  assert.equal(workbenchPaths({XIXI_PORT:'64701'}).data, data);
  const custom = path.resolve('custom team location');
  assert.equal(workbenchPaths({XIXI_DATA_DIR:custom}).data, custom);
});

test('local launches open the system browser once, including on reuse, unless suppressed', async t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-browser-'));
  const launcher = path.resolve(import.meta.dirname, '../../scripts/start.mjs');
  // Exercise the real service and model registration without launching a desktop app.
  const stub = path.join(data, 'capture-opener.mjs');
  fs.writeFileSync(stub, `
    import processes from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const spawn = processes.spawn;
    processes.spawn = (command, args, options) => {
      if (command === process.execPath) return spawn(command, args, options);
      console.log(JSON.stringify([command, ...args]));
      return spawn(process.execPath, ['-e', ''], options);
    };
    syncBuiltinESMExports();
  `);
  function run(...args) {
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, launcher, ...args], {
      env:{...process.env, XIXI_DATA_DIR:data, XIXI_PORT:'0'}, encoding:'utf8', timeout:12000, windowsHide:true,
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout.trim().split(/\r?\n/);
  }
  t.after(async () => {
    try {
      run('--stop');
      for (let i = 0; i < 40 && fs.existsSync(path.join(data, 'server.lock')); i++) await delay(50);
    } finally {
      fs.rmSync(data, {recursive:true, force:true});
    }
  });
  const command = {darwin:'open', win32:'explorer.exe'}[process.platform] ?? 'xdg-open';
  const lines = run('--background');
  const link = lines[0].match(/http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]{64}$/)?.[0];
  assert.ok(link);
  assert.deepEqual(lines, [lines[0], JSON.stringify([command, link])]);
  assert.deepEqual(run('--background', '--open', '--luna'), lines);
  assert.deepEqual(run('--background', '--no-open'), [lines[0]]);
  assert.deepEqual(run('--port', '0').slice(-1), [lines[0]]);
});

test('a second launch reuses the authenticated workbench and its existing task list', { timeout:20000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-shared-'));
  const cwd = path.resolve(import.meta.dirname, '..');
  const children = [];
  t.after(async () => {
    for (const { process:child } of children) {
      if (child.exitCode === null) child.kill();
    }
    await Promise.all(children.map(child => child.done));
    fs.rmSync(root, {recursive:true, force:true});
  });
  function start(port) {
    const child = spawn(process.execPath, ['scripts/serve-workbench.mjs'], {
      cwd, env:{...process.env, XIXI_DATA_DIR:root, XIXI_PORT:port},
      stdio:['ignore','pipe','pipe'],
    });
    let stdout = '', stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const ready = new Promise((resolve, reject) => {
      child.stdout.setEncoding('utf8').on('data', chunk => {
        stdout += chunk;
        const url = stdout.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]{64}/)?.[0];
        if (url) resolve(url);
      });
      child.once('error', reject);
      child.once('close', () => reject(Error(stderr || 'Workbench closed before providing its link')));
    });
    const done = new Promise(resolve => child.once('close', resolve));
    children.push({ process:child, done });
    return { ready, done };
  }
  const first = start('0');
  const link = new URL(await first.ready);
  const headers = { 'X-Workbench-Token':link.hash.slice('#token='.length), 'content-type':'application/json' };
  const endpoint = new URL('/api/tasks', link);
  const created = await fetch(endpoint, { method:'POST', headers,
    body:JSON.stringify({ request:'Shared course', platforms:['xhs'], formats:['portrait'] }) });
  assert.equal(created.status, 201);
  const taskId = (await created.json()).task.task_id;
  const second = start(link.port === '4173' ? '4174' : '4173');
  assert.equal(await second.ready, link.href);
  assert.equal(await second.done, 0);
  const { tasks } = await (await fetch(endpoint, { headers })).json();
  assert.deepEqual(tasks.map(task => task.task_id), [taskId]);
});

test('the launcher keeps the token and prefers the last port after a restart', { timeout:20000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-restart-'));
  const launcher = path.join(path.resolve(import.meta.dirname, '../..'), 'scripts/start.mjs');
  const env = { ...process.env, XIXI_DATA_DIR:root, XIXI_LEGACY_PORT:'0' };
  delete env.XIXI_PORT;
  const stop = async (child, done) => {
    if (child.connected) child.disconnect();
    await done;
  };
  const children = [];
  const occupied = net.createServer(socket => socket.destroy());
  t.after(async () => {
    await Promise.all(children.map(({ child, done }) => stop(child, done)));
    if (occupied.listening) await new Promise(resolve => occupied.close(resolve));
    fs.rmSync(root, { recursive:true, force:true });
  });
  function start(args, data = root) {
    const child = spawn(process.execPath, [launcher, ...args], {
      env:{ ...env, XIXI_DATA_DIR:data }, stdio:['ignore','pipe','pipe','ipc'], windowsHide:true,
    });
    const done = once(child, 'exit');
    children.push({ child, done });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    async function address() {
      const link = await new Promise((resolve, reject) => {
        child.stdout.on('data', () => {
          const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]{64}/);
          if (match) resolve(match[0]);
        });
        done.then(() => reject(Error(stderr || 'Workbench closed before providing its link')), reject);
      });
      return new URL(link);
    }
    return { address, stop:() => stop(child, done), done, error:() => stderr };
  }
  const first = start(['--port', '0']);
  const link = await first.address();
  await first.stop();
  assert.equal(fs.existsSync(path.join(root, 'server.json')), false);
  const preferences = path.join(root, 'connection-preferences.json');
  if (process.platform !== 'win32') assert.equal(fs.statSync(preferences).mode & 0o777, 0o600);

  const second = start([]);
  assert.equal((await second.address()).href, link.href);
  const endpoint = new URL('/api/agent/connection', link);
  assert.equal((await fetch(endpoint)).status, 401);
  const headers = { 'X-Workbench-Token':link.hash.slice('#token='.length) };
  assert.equal((await fetch(endpoint, { headers })).status, 200);
  await second.stop();

  occupied.listen(Number(link.port), '127.0.0.1');
  await once(occupied, 'listening');
  const fixed = start(['--port', link.port]);
  assert.equal((await fixed.done)[0], 1);
  assert.match(fixed.error(), /EADDRINUSE/);
  assert.equal(JSON.parse(fs.readFileSync(preferences, 'utf8')).port, Number(link.port));

  const fallback = start(['--port', '0']);
  const alternative = await fallback.address();
  assert.notEqual(alternative.port, link.port);
  assert.equal(alternative.hash, link.hash);
  await fallback.stop();
  assert.equal((await start([]).address()).href, alternative.href);
  assert.notEqual((await start(['--port', '0'], path.join(root, 'separate')).address()).hash, link.hash);
});

test('host CLI hands a material run to a new worker on the same model without an approval', async t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-handoff-'));
  const cwd = path.resolve(import.meta.dirname,'../..');
  function run(script,...args) {
    const result = spawnSync(process.execPath,['scripts/' + script + '.mjs',...args],{
      cwd,env:{...process.env,XIXI_DATA_DIR:data,XIXI_PORT:'0'},encoding:'utf8',timeout:12000,windowsHide:true,
    });
    assert.equal(result.status,0,result.stderr || result.error?.message);
    return result.stdout;
  }
  t.after(async () => {
    run('start','--stop');
    for (let i=0; i<40 && fs.existsSync(path.join(data,'server.lock')); i++) await delay(50);
    fs.rmSync(data,{force:true,recursive:true});
  });
  run('start','--background','--no-open');
  const host = (...args) => JSON.parse(run('host', ...args));
  const file = path.join(data,'fixture.json');
  const save = value => fs.writeFileSync(file,JSON.stringify(value));
  const course_material = 'https://www.bilibili.com/video/BV1Be8X6RE2X/';
  save({course_material,request:'请给我 3 个选题'});
  const {task:{task_id:id}} = host('create',file,'--start');
  const {stage:first} = host('wait',id);
  assert.equal(first.agent.role,'material_reader');
  assert.ok(first.prompt.includes(course_material));
  assert.match(first.prompt,/bilibili_subtitles/);
  // Simulate a reader that already has the text and chooses not to call the tool.
  const transcript = courseTranscriptPath(first.run_id);
  fs.writeFileSync(path.join(first.workspace,transcript),'## 缓存原理\n\n缓存可以减少重复请求。');
  save({kind:'candidate',summary:'资料已整理',content:'**内容名称**：缓存入门\n**一句话介绍**：介绍缓存的原理。\n\n## 内容大纲\n- **缓存原理**\n  缓存可以减少重复请求。',choices:[],artifacts:[transcript]});
  host('submit',id,first.run_id,file,'--model','fixture','--agent-id','reader');
  const {stage:second} = host('wait',id);
  assert.equal(second.agent.role,'topic_planner');
  assert.match(second.prompt,/缓存原理/);
  assert.match(second.prompt,/请给我 3 个选题/);
  assert.ok(second.prompt.includes(course_material));
  assert.doesNotMatch(second.prompt,/bilibili_subtitles/);
  const choices = ['缓存在哪里','什么时候过期','为什么更快'];
  save({kind:'candidate',summary:'选题',content:'缓存的三个角度',choices,
    choice_details:choices.map(title => title + '的例子'),artifacts:[]});
  host('submit',id,second.run_id,file,'--agent-id','planner','--model','fixture');
  const {task} = host('get',id);
  assert.equal(task.status,'complete');
  assert.deepEqual(task.next.choices,choices);
  assert.deepEqual(task.candidates.map(c => [c.agent_id,c.model]),[['reader','fixture'],['planner','fixture']]);
});

test('Hermes restores the content session across fresh ACP processes', {skip:process.platform === 'win32'}, async t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-hermes-'));
  const cwd = path.resolve(import.meta.dirname,'../..');
  const env = {...process.env,XIXI_DATA_DIR:data,XIXI_PORT:'0',PATH:data+path.delimiter+process.env.PATH};
  delete env.HERMES_SESSION_ID;
  function run(script,...args) {
    const result = spawnSync(process.execPath,['scripts/' + script + '.mjs',...args],{
      cwd,env,encoding:'utf8',timeout:12000,windowsHide:true,
    });
    assert.equal(result.status,0,result.stderr || result.error?.message);
    return result.stdout;
  }
  t.after(async () => {
    run('start','--stop');
    for (let i=0; i<40 && fs.existsSync(path.join(data,'server.lock')); i++) await delay(50);
    fs.rmSync(data,{force:true,recursive:true});
  });
  fs.writeFileSync(path.join(data,'hermes'),`#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.join(' ') !== 'acp') process.exit(1);
let sessionId = 's-'+process.pid;
const send = data => console.log(JSON.stringify({jsonrpc:'2.0',...data}));
let selected = false;
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
const {id,method,params} = JSON.parse(line);
if (method==='initialize') return send({id,result:{protocolVersion:1}});
if (method==='session/new') return send({id,result:{sessionId}});
if (method==='session/load') {
  sessionId = params.sessionId;
  return send({id,result:{}});
}
if (params.sessionId!==sessionId) process.exit(2);
if (method==='session/set_model') {selected=params.modelId==='registered'; return send({id,result:{}});}
if (!selected || method!=='session/prompt') process.exit(3);
const prompt = params.prompt[0].text;
const repairJson = prompt.startsWith('请仅修复上轮回复');
const first = prompt.includes('课程资料文件（只读）');
if (!first && !repairJson && !prompt.includes('是否委派子 Agent')) process.exit(4);
const revision = prompt.includes('请修订工作目录');
const choices = first ? [] : ['缓存为什么有用','失效的原因','回源的成本'];
if (!first && !repairJson && !prompt.includes('请修订上次选题')) choices.push('多出的一项');
const artifacts = [];
if (first) {
  const source = prompt.split('课程资料文件（只读）：')[1].split('\\n')[0];
  if (!fs.readFileSync(source,'utf8').includes('原文独有标记')) process.exit(5);
  const file = 'notes.md';
  fs.writeFileSync(file,'缓存减少重复请求。');
  if (revision) artifacts.push(file);
} else if (!repairJson && (prompt.includes('原文独有标记') || !prompt.includes('缓存原理') ||
  !prompt.includes('"links":["https://example.org/course"]'))) process.exit(2);
const update = update=>send({method:'session/update',params:{sessionId,update}});
update({sessionUpdate:'tool_call',kind:revision?'edit':'read'});
const text = !first && !repairJson && prompt.includes('请修订上次选题') ? '{"content":"缓存原理中的"引号""}' :
    JSON.stringify({kind:'candidate',summary:'已整理',content:'**内容名称**：缓存入门\\n**一句话介绍**：介绍缓存原理。\\n\\n## 内容大纲\\n1. **缓存原理**\\n   缓存可以减少重复请求。',choices,artifacts,
    ...(first ? {} : {choice_details:choices.map(c=>c+'的说明')})});
update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}});
send({id,result:{stopReason:'end_turn'}});
});
`,{mode:0o700});
  run('start','--background','--no-open','--hermes','--current-model','registered');
  const host = (...args) => JSON.parse(run('host', ...args));
  const file = path.join(data,'input.json');
  fs.writeFileSync(file,JSON.stringify({course_material:'原文独有标记 https://example.org/course',request:'给我 3 个选题'}));
  let {task} = host('create',file,'--start');
  for(let i=0;i<40 && ['idle','running'].includes(task.status);i++) {
    await delay(100);
    task = host('get',task.task_id).task;
  }
  assert.equal(task.status,'complete',task.error);
  assert.equal(task.next.choices.length,3);
  assert.equal(new Set(task.candidates.map(c=>c.agent_id)).size,1);
  assert.equal(task.hermes_sessions.main,task.candidates[0].agent_id);
  assert.ok(task.candidates.every(c=>c.model==='registered'));
  assert.ok(!task.events.some(e=>e.client_event_id==='host-ready'));
  const events = task.events.filter(e=>e.run_id===task.candidates[0].run_id && e.client_event_id?.startsWith('hermes-tool-'));
  assert.deepEqual(events.map(e=>e.client_event_id),['hermes-tool-1','hermes-tool-2']);
  assert.notEqual(events[0].message,events[1].message);
  assert.equal(task.events.filter(e=>e.client_event_id==='topic-revision').length,1);
  assert.equal(task.events.filter(e=>e.client_event_id==='hermes-json-revision').length,1);
});
