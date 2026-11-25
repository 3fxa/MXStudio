import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { workbenchPaths } from '../scripts/runtime-paths.mjs';
import { codexInvocation } from '../scripts/codex-runner.mjs';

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

test('a Codex executable override remains usable after changing to a task directory', t => {
  const previous = process.env.XIXI_CODEX_BIN;
  t.after(() => {
    if (previous === undefined) delete process.env.XIXI_CODEX_BIN;
    else process.env.XIXI_CODEX_BIN = previous;
  });
  process.env.XIXI_CODEX_BIN = './tools/codex';
  assert.deepEqual(codexInvocation(), { command: path.resolve('tools','codex'), args: [] });
  process.env.XIXI_CODEX_BIN = 'team-codex';
  assert.deepEqual(codexInvocation(), { command: 'team-codex', args: [] });
  process.env.XIXI_CODEX_BIN = './队列试验/Codex 工具.mjs';
  assert.deepEqual(codexInvocation(), {
    command: process.execPath, args: [path.resolve('队列试验', 'Codex 工具.mjs')],
  });
});
