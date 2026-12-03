import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makePrompt } from '../scripts/hermes-runner.mjs';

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
      assert.match(prompt, /恰好 10 个.*choice_details/);
      assert.match(prompt, /choice_details 与标题逐一对应。每题说明约 30～50 字/);
      assert.match(prompt, /优先用一句话.*必要时用第二句.*省略.*「知识点：」「说明：」/);
    }
    if ([3, 4, 6].includes(stage)) {
      assert.ok(prompt.includes(path.join(repositoryRoot, '.agents/skills/topic-to-script/SKILL.md')));
    }
    if (stage === 6) assert.ok(prompt.includes('storyboard.md 是可选附件'));
    if (stage === 7) {
      assert.ok(prompt.includes('缺少分镜稿时用已确认的 narration.md 快照和关键帧'));
      assert.ok(prompt.includes(path.join(repositoryRoot,'.agents/skills/mx-studio/SKILL.md')));
      assert.match(prompt,/motion-format\.md/);
      assert.ok(!prompt.includes('/vendor/skills/motion-showreel/SKILL.md'));
    }
    if (stage >= 5 && stage <= 6) {
      assert.ok(prompt.includes(path.join(repositoryRoot, '.agents/skills/script-to-video/SKILL.md')));
      assert.ok(fs.existsSync(path.join(repositoryRoot, '.agents/skills/mx-studio/SKILL.md')));
    }
    if (stage === 8) {
      assert.match(prompt,/不探查浏览器、截图、字体或渲染依赖/);
      assert.ok(!prompt.includes(path.join(repositoryRoot,'.agents/skills/script-to-video/SKILL.md')));
    }
  }
}

test('production prompts route video stages to their video skills', () => {
  verifyRouting(root);
});

test('script stages receive the approved topic and feedback for the current stage', () => {
  const task = {workflow:'codex-materials-v1', stage:4, request:'测试课程',
    decisions:[{stage:2, choice:'平均耗时', candidate_id:'topics'}],
    candidates:[{candidate_id:'topics', stage:2, choices:['平均耗时','未选的标题'], choice_details:['核算读取成本','无关理由']}],
    feedback:[{target_stage:2, message:'改第五个选题'}, {target_stage:4, message:'举出四次读取的例子'}]};
  const prompt = makePrompt(task, root, path.join(root,'workspace'));
  assert.match(prompt,/平均耗时/);
  assert.match(prompt,/核算读取成本/);
  assert.match(prompt,/举出四次读取的例子/);
  assert.doesNotMatch(prompt,/未选的标题|无关理由|改第五个选题/);
});

test('revision prompts use the latest instruction while retaining the existing candidate and feedback history', () => {
  const task = {workflow:'codex-materials-v1', stage:1, request:'测试课程', decisions:[],
    candidates:[{candidate_id:'transcript', stage:1, content:'已完成的课程正文', artifacts:[]}],
    feedback:[{target_stage:1, message:'重新整理所有字幕'},
      {target_stage:1, message:'只订正现稿中的品牌名称'}, {target_stage:4, message:'缩短口播'}]};
  const before = structuredClone(task);
  const prompt = makePrompt(task, root, path.join(root,'workspace'));
  assert.match(prompt, /只订正现稿中的品牌名称/);
  assert.match(prompt, /已完成的课程正文/);
  assert.doesNotMatch(prompt, /重新整理所有字幕|缩短口播/);
  assert.deepEqual(task, before);
});

test('revision prompts also reuse unfinished drafts before the first candidate exists', () => {
  const prompt = makePrompt({workflow:'codex-materials-v1', stage:6, request:'制作关键帧',
    decisions:[], candidates:[], feedback:[{target_stage:6, message:'保留已画好的第一张，只补剩余镜头'}]}, root, '/workspace');
  assert.match(prompt, /保留已画好的第一张，只补剩余镜头/);
  assert.match(prompt, /仅在当前反馈需要时查阅项目 Skill/);
  assert.doesNotMatch(prompt, /先读取 .*SKILL\.md|使用 .*vendor\/skills\/motion-showreel\/SKILL\.md/);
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
  fs.accessSync(path.join(output, 'hermes-plugin/mxstudio/plugin.yaml'));
  fs.accessSync(path.join(output, 'hermes-plugin/mxstudio/__init__.py'));
  for (const name of ['task.py','telemetry.py']) {
    fs.accessSync(path.join(output,'hermes-plugin/mxstudio',name));
    fs.accessSync(path.join(runtime,'integrations/hermes/mxstudio',name));
  }
  for (const script of ['hermes-plugin-runner', 'acp-runner', 'stage-runner']) fs.accessSync(path.join(runtime,'console/scripts',script+'.mjs'));
  for (const file of ['hermes-agent/logo.png', 'hermes-agent/LICENSE', 'openai-codex/logo.png']) {
    fs.accessSync(path.join(runtime, 'console/public/third-party', file));
  }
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
  for (const file of ['motion-project.mjs','motion-scene/index.html','motion-scene/player.js','motion-scene/runtime.js']) assert.ok(fs.existsSync(path.join(runtime,'console/scripts',file)));
  assert.equal(fs.existsSync(path.join(runtime,'console/scripts/motion-player.html')),false);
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
  assert.ok(fs.existsSync(path.join(runtime,'.agents/skills/topic-to-script/SKILL.md')));
  const fixture = path.join(temp, 'hermes-fixture.js');
  fs.writeFileSync(fixture, "console.log('codex package-check fixture');\n");
  const check = spawnSync(process.execPath, [path.join(output, 'scripts/start.mjs'), '--check'], {
    encoding: 'utf8', windowsHide: true,
    env: { ...process.env, MXSTUDIO_HERMES_WORKER: fixture, MXSTUDIO_HERMES_PERMISSIONS: 'workspace' },
  });
  assert.ok([0, 1].includes(check.status), check.stderr);
  const result = JSON.parse(check.stdout);
  assert.equal(fs.realpathSync(result.runtime), fs.realpathSync(runtime));
  assert.equal(result.hermes_available, true);
  assert.equal(result.execution.permissions, 'workspace');
});
