import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('launcher check reports the selected mode, CLI arguments override environment, invalid modes fail', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xixi-launch-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const fixture = path.join(root, 'codex.mjs');
  fs.writeFileSync(fixture, "if (process.argv[2] !== '--version') process.exit(2); console.log('test-cli');");
  const launcher = fileURLToPath(new URL('../../.agents/skills/mxstudio/scripts/start.mjs', import.meta.url));
  const call = args => spawnSync(process.execPath, [launcher, '--check', ...args], {
    encoding: 'utf8', env: { ...process.env, MXSTUDIO_HERMES_WORKER: fixture, MXSTUDIO_HERMES_PERMISSIONS: 'full-access' },
  });
  const inherited = call([]);
  assert.ok([0, 1].includes(inherited.status), inherited.stderr);
  assert.equal(JSON.parse(inherited.stdout).execution.permissions, 'full-access');
  const explicit = call(['--permissions', 'workspace']);
  assert.ok([0, 1].includes(explicit.status), explicit.stderr);
  assert.equal(JSON.parse(explicit.stdout).execution.permissions, 'workspace');
  assert.equal(JSON.parse(explicit.stdout).hermes_version, 'test-cli');
  assert.notEqual(call(['--permissions', 'unknown']).status, 0);
  assert.notEqual(call(['--permissions']).status, 0);
});
