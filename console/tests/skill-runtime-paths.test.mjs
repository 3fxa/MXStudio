import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { workbenchPaths } from '../scripts/runtime-paths.mjs';
import { hermesInvocation } from '../scripts/hermes-launch.mjs';

test('task storage is shared by executor irrespective of port or command path', () => {
  const data = path.join(os.homedir(), '.mxstudio', 'workbench');
  assert.deepEqual(workbenchPaths({ XIXI_PORT:'4173' }), {data, executor:'hermes', previews:path.join(data,'demo-previews')});
  assert.equal(workbenchPaths({ XIXI_PORT:'64701' }).data, data);
  const acp = { MXSTUDIO_RUNNER:'acp', MXSTUDIO_ACP_COMMAND:'codex-acp' };
  const codex = path.join(data, 'executors', 'codex');
  assert.equal(workbenchPaths(acp).data, codex);
  assert.equal(workbenchPaths({ ...acp, MXSTUDIO_ACP_COMMAND:'C:\\Tools\\codex-acp.exe' }).data, codex);
  assert.notEqual(workbenchPaths({ ...acp, MXSTUDIO_ACP_COMMAND:'opencode' }).data, codex);
  assert.notEqual(workbenchPaths({ ...acp, MXSTUDIO_ACP_COMMAND:'node', MXSTUDIO_ACP_ARGS:'["agent-one.js"]' }).data,
    workbenchPaths({ ...acp, MXSTUDIO_ACP_COMMAND:'node', MXSTUDIO_ACP_ARGS:'["agent-two.js"]' }).data);
  const custom = path.resolve('custom team location');
  assert.equal(workbenchPaths({ ...acp, XIXI_DATA_DIR:custom }).data, custom);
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
      cwd, env:{...process.env, MXSTUDIO_RUNNER:'hermes', XIXI_DATA_DIR:root, XIXI_PORT:port},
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
  const launcher = path.resolve(import.meta.dirname, '../../.agents/skills/mxstudio/scripts/start.mjs');
  const env = { ...process.env, MXSTUDIO_RUNNER:'hermes', XIXI_DATA_DIR:root, XIXI_LEGACY_PORT:'0' };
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

test('one workbench selects an executor, scopes its models and resolves existing task links', { timeout:20000 }, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-executors-'));
  const cwd = path.resolve(import.meta.dirname, '..');
  const root = path.join(home,'.mxstudio','workbench');
  fs.mkdirSync(root,{recursive:true});
  fs.writeFileSync(path.join(root,'executors.json'), JSON.stringify({
    acp:{ name:'Codex', command:process.execPath, args:[path.join(cwd,'tests/fixtures/acp-agent.mjs'),'settings'] },
  }));
  const setup = "import os from 'node:os'; import {syncBuiltinESMExports} from 'node:module'; " +
    `os.homedir = () => ${JSON.stringify(home)}; syncBuiltinESMExports();`;
  const child = spawn(process.execPath, ['--import','data:text/javascript,'+encodeURIComponent(setup),'scripts/serve-workbench.mjs'], {
    cwd, env:{...process.env, XIXI_DATA_DIR:'', MXSTUDIO_RUNNER:'hermes', MXSTUDIO_ACP_COMMAND:'',
      MXSTUDIO_ACP_ARGS:'', MXSTUDIO_ACP_NAME:'', XIXI_PORT:'0', XIXI_LEGACY_PORT:'0'},
    stdio:['ignore','pipe','pipe','ipc'],windowsHide:true,
  });
  const exit = once(child,'exit');
  t.after(async () => {
    if (child.connected) child.disconnect();
    await exit;
    fs.rmSync(home,{recursive:true,force:true});
  });
  let stdout = '', stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const link = await new Promise((resolve,reject) => {
    exit.then(() => reject(Error(stderr || 'Workbench closed before listening')),reject);
    child.stdout.on('data',chunk => {
      stdout += chunk;
      const address = stdout.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]{64}/);
      if (address) resolve(new URL(address[0]));
    });
  });
  async function call(route, executor, body) {
    const headers = { 'X-Workbench-Token':link.hash.slice('#token='.length) };
    if (executor) headers['X-Workbench-Executor'] = executor;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(new URL(route,link), { headers,method:body ? 'POST' : 'GET',body:JSON.stringify(body) });
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  }
  const session = await call('/api/agent/session','acp:codex');
  assert.equal(session.executor,'acp:codex');
  assert.deepEqual(session.executors.map(item => item.id),['hermes','acp:codex']);
  assert.equal(session.providers[0].available,true);
  const model = await call('/api/agent/model-settings','acp:codex');
  assert.deepEqual(model.settings.model.options.map(item => item.value),['fixture-fast','fixture-standard']);
  const {task} = await call('/api/tasks','acp:codex',{request:'Codex course',platforms:['xhs'],formats:['portrait']});
  assert.equal(task.provider,'acp');
  assert.equal((await call('/api/tasks','hermes')).tasks.length,0);
  assert.equal((await call('/api/agent/session?task='+task.task_id)).executor,'acp:codex');
  assert.equal((await call('/api/tasks/'+task.task_id)).task.task_id,task.task_id);
});

test('a Hermes executable override remains usable after changing to a task directory', t => {
  const previous = process.env.MXSTUDIO_HERMES_WORKER;
  t.after(() => {
    if (previous === undefined) delete process.env.MXSTUDIO_HERMES_WORKER;
    else process.env.MXSTUDIO_HERMES_WORKER = previous;
  });
  process.env.MXSTUDIO_HERMES_WORKER = './tools/codex';
  assert.deepEqual(hermesInvocation(), { command: path.resolve('tools','codex'), args: [] });
  process.env.MXSTUDIO_HERMES_WORKER = 'team-codex';
  assert.deepEqual(hermesInvocation(), { command: 'team-codex', args: [] });
  process.env.MXSTUDIO_HERMES_WORKER = './队列试验/Hermes 工具.mjs';
  assert.deepEqual(hermesInvocation(), {
    command: process.execPath, args: [path.resolve('队列试验', 'Hermes 工具.mjs')],
  });
});
