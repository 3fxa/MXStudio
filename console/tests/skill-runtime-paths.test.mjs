import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { workbenchPaths } from '../scripts/runtime-paths.mjs';
import { hermesInvocation } from '../scripts/hermes-launch.mjs';

test('an installed skill stores tasks and demo previews outside its package', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'MXStudio team '));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.writeFileSync(path.join(root, 'SKILL.md'), 'MXStudio');
  const installed = path.join(root, 'runtime', 'console');

  const previous = process.env.XIXI_DATA_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.XIXI_DATA_DIR;
    else process.env.XIXI_DATA_DIR = previous;
  });
  delete process.env.XIXI_DATA_DIR;
  const data = path.join(os.homedir(), '.mxstudio', 'workbench');
  assert.deepEqual(workbenchPaths(installed), {data, previews:path.join(data,'demo-previews')});

  const repository = path.join(root, 'working copy', 'console');
  const original = path.join(repository, '.runtime');
  assert.deepEqual(workbenchPaths(repository), {data:path.join(original,'agent'), previews:original});

  process.env.XIXI_DATA_DIR = 'custom team location';
  const custom = path.resolve(process.env.XIXI_DATA_DIR);
  assert.deepEqual(workbenchPaths(installed), {data:custom, previews:path.join(custom,'demo-previews')});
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
