import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makePrompt } from '../scripts/codex-runner.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function verifyRouting(repositoryRoot) {
  for (let stage = 1; stage <= 9; stage++) {
    const task = { workflow: 'codex-materials-v1', stage, decisions: [], candidates: [], request: '阶段路由夹具' };
    const prompt = makePrompt(task, repositoryRoot, path.join(repositoryRoot, 'temporary-workspace'));
    assert.match(prompt, new RegExp(`只执行第 ${stage} 步`));
    if (stage === 2) {
      const skill = path.join(repositoryRoot, '.agents/skills/course-to-topics/SKILL.md');
      assert.ok(fs.existsSync(skill));
      assert.ok(prompt.includes(skill));
      assert.match(prompt, /恰好五个.*choice_details/);
    }
    if ([3, 4, 6].includes(stage)) {
      assert.ok(prompt.includes(path.join(repositoryRoot, '.agents/skills/topic-to-script/SKILL.md')));
    }
    if (stage === 6) assert.ok(prompt.includes('storyboard.md 并列入 artifacts'));
    if (stage >= 5 && stage <= 8) {
      assert.ok(prompt.includes(path.join(repositoryRoot, '.agents/skills/script-to-video/SKILL.md')));
      assert.ok(fs.existsSync(path.join(repositoryRoot, '.agents/skills/mx-studio/SKILL.md')));
    }
  }
}

test('production prompts route video stages to their video skills', () => {
  verifyRouting(root);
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
  assert.ok(fs.existsSync(path.join(runtime, 'vendor/skills/motion-showreel/references/progress.md')));
  for (const relative of ['console/.runtime', 'console/node_modules', '.git', 'docs/inputs']) {
    assert.equal(fs.existsSync(path.join(runtime, relative)), false, relative);
  }
  for (const relative of [
    'course-to-topics/references/local-transcription.md',
    'course-to-topics/references/workbench-transcript.md',
    'course-to-topics/scripts/transcribe-course.py',
    'topic-to-script/SKILL.md',
    'topic-to-script/references/technical-review.md',
    'mx-studio/SKILL.md',
    'mx-studio/examples/transformer-v3/index.html',
    'xixi-motion/SKILL.md',
    'xixi-motion/assets/xixi-classroom.png',
    'voice-sync/SKILL.md',
    'voice-sync/timing.js',
  ]) {
    assert.ok(fs.existsSync(path.join(runtime, '.agents/skills', relative)), relative);
  }
  const headMotion = path.join(runtime, 'production/xixi-motion/head-motion-library');
  for (const relative of ['README.md', 'index.html', 'library.js', 'motions.js', 'render.html', 'scripts/export.cjs']) {
    assert.ok(fs.existsSync(path.join(headMotion, relative)), relative);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(headMotion, 'manifest.json'), 'utf8'));
  assert.equal(manifest.expressions.length, 12);
  assert.equal(manifest.motions.length, 6);
  for (const expression of manifest.expressions) {
    assert.ok(fs.existsSync(path.join(headMotion, expression.file)), expression.file);
  }
  assert.equal(fs.existsSync(path.join(headMotion, 'checks')), false);
  for (const removed of ['motion', 'template']) {
    assert.equal(fs.existsSync(path.join(runtime, '.agents/skills/mx-studio', removed)), false);
  }
  const fixture = path.join(temp, 'codex-fixture.js');
  fs.writeFileSync(fixture, "console.log('codex package-check fixture');\n");
  const check = spawnSync(process.execPath, [path.join(output, 'scripts/start.mjs'), '--check'], {
    encoding: 'utf8', windowsHide: true,
    env: { ...process.env, XIXI_CODEX_BIN: fixture, XIXI_CODEX_PERMISSIONS: 'workspace' },
  });
  assert.ok([0, 1].includes(check.status), check.stderr);
  const result = JSON.parse(check.stdout);
  assert.equal(fs.realpathSync(result.runtime), fs.realpathSync(runtime));
  assert.equal(result.codex_available, true);
  assert.equal(result.execution.permissions, 'workspace');
});
