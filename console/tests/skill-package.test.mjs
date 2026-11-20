import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makePrompt } from '../scripts/codex-runner.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const expected = [
  ['course-to-topics'], ['course-to-topics'], ['topic-to-script'], ['topic-to-script'],
  ['script-to-video'], ['script-to-video'], ['review-delivery', 'script-to-video'],
  ['prepare-publication'], ['prepare-publication'],
];

function verifyRouting(repositoryRoot) {
  for (let stage = 1; stage <= 9; stage++) {
    const task = { stage, decisions: [], candidates: [], request: '阶段路由夹具' };
    const prompt = makePrompt(task, repositoryRoot, path.join(repositoryRoot, 'temporary-workspace'));
    const files = JSON.parse(prompt.match(/当前阶段 Skill：(\[[^\n]+\])。按需/)[1]);
    assert.deepEqual(files.map(file => path.basename(path.dirname(file))), expected[stage - 1]);
    for (const file of files) {
      const body = fs.readFileSync(file, 'utf8');
      assert.match(body, /^---\nname: /);
      // Follow the selected Skill's direct local references, including workflow and review checklists.
      for (const match of body.matchAll(/\]\(([^)#]+\.md)(?:#[^)]*)?\)/g)) {
        if (!/^https?:/.test(match[1])) assert.ok(fs.existsSync(path.resolve(path.dirname(file), match[1])), match[1]);
      }
    }
    assert.equal(prompt.includes('进度窗口已由工作台启动'), stage >= 5 && stage <= 7);
  }
}

test('each stage resolves its Skill and references without loading video instructions for text stages', () => {
  verifyRouting(root);
  assert.throws(() => makePrompt({ stage: 10 }, root, root), /无效制作阶段/);
});

test('distributed Skill includes stage instructions and can launch its packaged runtime check', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xixi-skill-package-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith('xixi-skill-package-'));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const output = path.join(temp, 'xixi-workbench');
  const packed = spawnSync(process.execPath, [path.join(root, 'console/scripts/package-skill.mjs'), output], { encoding: 'utf8', windowsHide: true });
  assert.equal(packed.status, 0, packed.stderr);
  const runtime = path.join(output, 'runtime');
  verifyRouting(runtime);
  assert.ok(fs.existsSync(path.join(runtime, 'AGENTS.md')));
  assert.ok(fs.existsSync(path.join(runtime, 'vendor/skills/motion-showreel/references/progress.md')));
  for (const relative of ['console/.runtime', 'console/node_modules', '.git', 'docs/inputs']) {
    assert.equal(fs.existsSync(path.join(runtime, relative)), false, relative);
  }
  for (const relative of [
    'mx-studio/SKILL.md',
    'mx-studio/examples/transformer-v3/index.html',
    'xixi-motion/SKILL.md',
    'xixi-motion/assets/xixi-classroom.png',
    'voice-sync/SKILL.md',
    'voice-sync/timing.js',
  ]) {
    assert.ok(fs.existsSync(path.join(runtime, '.agents/skills', relative)), relative);
  }
  for (const removed of ['motion', 'template']) {
    assert.equal(fs.existsSync(path.join(runtime, '.agents/skills/mx-studio', removed)), false);
  }
  const fixture = path.join(temp, 'codex-fixture.js');
  fs.writeFileSync(fixture, "console.log('codex package-check fixture');\n");
  const check = spawnSync(process.execPath, [path.join(output, 'scripts/start.mjs'), '--check'], {
    encoding: 'utf8', windowsHide: true,
    env: { ...process.env, XIXI_CODEX_BIN: fixture, XIXI_CODEX_PERMISSIONS: 'workspace' },
  });
  assert.equal(check.status, 0, check.stderr);
  const result = JSON.parse(check.stdout);
  assert.equal(fs.realpathSync(result.runtime), fs.realpathSync(runtime));
  assert.equal(result.codex_available, true);
  assert.equal(result.execution.permissions, 'workspace');
});
