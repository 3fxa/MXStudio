import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { codexCommand, executionSettings, execArguments } from '../scripts/codex-launch.mjs';

test('macOS and Windows keep sandbox defaults; full access requires an explicit mode', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    const settings = executionSettings({ platform, permissions: 'workspace' });
    assert.equal(settings.sandbox, 'workspace-write');
    assert.equal(settings.approval, 'never');
    assert.deepEqual(execArguments(settings, ['--json', '-'], {}), ['-a', 'never', 'exec', '--sandbox', 'workspace-write', '--json', '-']);
    const full = executionSettings({ platform, permissions: 'full-access' });
    assert.equal(execArguments(full, [])[4], 'danger-full-access');
    assert.notEqual(full.hint, settings.hint);
  }
  assert.match(executionSettings({ platform: 'darwin', permissions: 'workspace' }).hint, /Seatbelt/);
  assert.match(executionSettings({ platform: 'win32', permissions: 'workspace' }).hint, /初始化/);
  assert.throws(() => executionSettings({ permissions: 'typo' }), /权限模式/);
});

test('the Windows workbench keeps loopback proxies out of sandboxed commands only', () => {
  const env = {
    HTTP_PROXY: 'http://127.0.0.1:7890',
    https_proxy: 'http://localhost:7890',
    ALL_PROXY: 'http://proxy.example.test:8080',
    NO_PROXY: 'localhost',
  };
  const settings = executionSettings({ platform: 'win32', permissions: 'workspace' });
  assert.deepEqual(execArguments(settings, [], env), [
    '-a', 'never',
    '-c', 'shell_environment_policy.set.HTTP_PROXY=""',
    '-c', 'shell_environment_policy.set.https_proxy=""',
    'exec', '--sandbox', 'workspace-write',
  ]);
  assert.equal(env.HTTP_PROXY, 'http://127.0.0.1:7890');
  for (const [platform, permissions] of [['win32', 'full-access'], ['linux', 'workspace']]) {
    const other = executionSettings({ platform, permissions });
    assert.deepEqual(execArguments(other, [], env), execArguments(other, [], {}));
  }
});

test('Windows finds a native binary or runs the npm JS entry without executing a shell shim', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xixi-cli-path-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const npmDir = path.join(root, 'npm with spaces'), nativeDir = path.join(root, 'native');
  const entry = path.join(npmDir, 'node_modules/@openai/codex/bin/codex.js');
  fs.mkdirSync(path.dirname(entry), { recursive: true }); fs.mkdirSync(nativeDir);
  fs.writeFileSync(entry, ''); fs.writeFileSync(path.join(npmDir, 'codex.cmd'), 'must never be executed');
  const env = { PATH: npmDir };
  assert.deepEqual(codexCommand({ platform: 'win32', env }), { command: process.execPath, prefix: [entry] });
  fs.writeFileSync(path.join(nativeDir, 'codex.exe'), '');
  env.PATH += path.delimiter + nativeDir;
  assert.deepEqual(codexCommand({ platform: 'win32', env }), { command: path.join(nativeDir, 'codex.exe'), prefix: [] });
  assert.deepEqual(codexCommand({ platform: 'linux', env: {} }), { command: 'codex', prefix: [] });
  assert.deepEqual(codexCommand({ env: { XIXI_CODEX_BIN: entry } }), { command: process.execPath, prefix: [entry] });
});

test('launcher check reports the selected mode, CLI arguments override environment, invalid modes fail', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xixi-launch-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const fixture = path.join(root, 'codex.mjs');
  fs.writeFileSync(fixture, "if (process.argv[2] !== '--version') process.exit(2); console.log('test-cli');");
  const launcher = fileURLToPath(new URL('../../.agents/skills/mxstudio/scripts/start.mjs', import.meta.url));
  const call = args => spawnSync(process.execPath, [launcher, '--check', ...args], {
    encoding: 'utf8', env: { ...process.env, XIXI_CODEX_BIN: fixture, XIXI_CODEX_PERMISSIONS: 'full-access' },
  });
  const inherited = call([]);
  assert.ok([0, 1].includes(inherited.status), inherited.stderr);
  assert.equal(JSON.parse(inherited.stdout).execution.permissions, 'full-access');
  const explicit = call(['--permissions', 'workspace']);
  assert.ok([0, 1].includes(explicit.status), explicit.stderr);
  assert.equal(JSON.parse(explicit.stdout).execution.permissions, 'workspace');
  assert.equal(JSON.parse(explicit.stdout).codex_version, 'test-cli');
  assert.notEqual(call(['--permissions', 'unknown']).status, 0);
  assert.notEqual(call(['--permissions']).status, 0);
});
