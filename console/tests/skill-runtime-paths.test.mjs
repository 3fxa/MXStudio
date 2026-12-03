import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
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
