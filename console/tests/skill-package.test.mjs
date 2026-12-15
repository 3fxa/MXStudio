import test from 'node:test';
import assert from 'node:assert/strict';
import { workflow } from '../public/production-workflow.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TaskStore, digest } from '../scripts/agent-store.mjs';
import { makePrompt, prepareStage } from '../scripts/stage-runner.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function verifyRouting(repositoryRoot) {
  const skills = path.join(repositoryRoot, 'skills');
  for (let stage = 1; stage <= 9; stage++) {
    const task = { workflow, stage, decisions: [], candidates: [], request: '阶段路由夹具' };
    const prompt = makePrompt(task, repositoryRoot, path.join(repositoryRoot, 'temporary-workspace'));
    if (stage !== 2) assert.match(prompt, new RegExp(`只执行第 ${stage} 步`));
    if (stage === 2) {
      const skill = path.join(skills, 'select-course-topics/SKILL.md');
      assert.ok(fs.existsSync(skill));
      assert.ok(prompt.includes(skill));
      assert.match(prompt, /返回 10 个不同的选题标题.*choice_details/);
      assert.doesNotMatch(prompt, /3–5 分钟|30～50 字|推荐顺序/);
    }
    if ([3, 4, 6].includes(stage)) {
      assert.ok(prompt.includes(path.join(skills, 'write-narration-storyboard/SKILL.md')));
    }
    if (stage === 6) assert.ok(prompt.includes('storyboard.md 是可选附件'));
    if (stage === 7) {
      assert.ok(prompt.includes('缺少分镜稿时用已确认的 narration.md 快照和关键帧'));
      assert.ok(prompt.includes(path.join(skills, 'animate-explainer-scenes/SKILL.md')));
      assert.match(prompt,/motion-format\.md/);
      assert.ok(!prompt.includes('/vendor/motion-showreel/SKILL.md'));
    }
    if (stage >= 5 && stage <= 6) {
      assert.ok(prompt.includes(path.join(skills, 'produce-course-video/SKILL.md')));
      assert.ok(fs.existsSync(path.join(skills, 'animate-explainer-scenes/SKILL.md')));
    }
    if (stage === 8) {
      assert.match(prompt,/不探查浏览器、截图、字体或渲染依赖/);
      assert.match(prompt,/合并为一次工具调用/);
      assert.ok(!prompt.includes(path.join(skills, 'produce-course-video/SKILL.md')));
    }
  }
  const skill = fs.readFileSync(path.join(skills, 'animate-explainer-scenes/SKILL.md'), 'utf8');
  for (const stage of [6, 7]) {
    for (const feedback of [[], [{target_stage:stage, message:'调整字幕位置'}]]) {
      const task = {workflow, video_flow:'mx-studio-short-preview', stage,
        run_id:'current-run', decisions:[], candidates:[], feedback, request:'阶段路由夹具'};
      const prompt = makePrompt(task, repositoryRoot, '/workspace');
      assert.ok(prompt.includes(skill), 'first runs and revisions receive the installed video Skill');
      assert.match(prompt, /voice-input\/current-run\/narration\.md/);
      if (stage === 6) {
        assert.match(prompt, /完成短段工程后立即提交/);
        assert.match(prompt, /不自行截图、渲染草稿帧、调用视觉工具/);
        assert.doesNotMatch(prompt, /render-draft-frames\.mjs/);
      } else {
        assert.match(prompt, /render-draft-frames\.mjs/);
        assert.match(prompt, /最多三次看图工具调用/);
        assert.match(prompt, /不逐帧扫描/);
      }
      assert.ok(!prompt.includes(path.join(skills, 'write-narration-storyboard/SKILL.md')));
      assert.doesNotMatch(prompt, /motion-showreel\/SKILL\.md|Motion Showreel/);
    }
  }
}

test('production prompts route video stages to their video skills', () => {
  verifyRouting(root);
});

test('direct production reads bound narration without an earlier short or topic', () => {
  const task = {workflow, stage:7, run_id:'current-run', decisions:[], candidates:[],
    request:'用原稿制作一支有声视频',
    plan:{start_from:'narration', goal:'video', steps:[7,8,9], review_points:['final_preview'], audio_mode:'generate'}};
  const prompt = makePrompt(task, root, '/workspace');
  assert.match(prompt, /voice-input\/current-run\/narration\.md/);
  assert.match(prompt, /从稿件直接拆镜并制作动画工程/);
  assert.match(prompt, /本次需要配音并完成真实音轨对齐/);
  assert.doesNotMatch(prompt, /第4步确认|待选|读取 approved-sample/);
});

test('imported narration feedback receives the complete frozen script and current revision instruction', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-narration-revision-'));
  t.after(() => fs.rmSync(directory, {recursive:true, force:true}));
  const store = new TaskStore(directory);
  const narration = '保留原来讲的例子。\r\n\r\n结尾提醒读者检查缓存。\r\n';
  const imported = store.create({progression:'manual', inputs:[{type:'narration', content:narration}]});
  const id = imported.task_id;
  store.continue(id, {run_id:null, revision:0, audio_mode:'silent'});
  const video = store.start(id);
  fs.writeFileSync(path.join(store.workspace(id), 'narration.md'), '不应使用的工作稿');
  const message = '请只把最后一句改得更口语化。';
  store.feedback(id, {target_stage:4, run_id:video.run_id, revision:video.revision, message});
  const revision = store.start(id);
  const {prompt, workspace} = prepareStage(revision, store, root);
  const input = path.join('voice-input', revision.run_id, 'narration.md');
  assert.equal(fs.readFileSync(path.join(workspace, input), 'utf8'), narration);
  const context = JSON.parse(fs.readFileSync(path.join(workspace, path.dirname(input), 'context.json'), 'utf8'));
  assert.equal(context.source_sha256, digest(narration));
  assert.ok(prompt.includes(input.split(path.sep).join('/')));
  assert.ok(prompt.includes(message));
  assert.match(prompt, /完整修订稿写入工作目录根部的 narration\.md/);
  assert.match(prompt, /停在口播稿阶段/);
  assert.doesNotMatch(prompt, /第 3 步|已确认的选题|不应使用的工作稿/);
});

test('manual publishing reads bound narration and leaves exported video handling to the workbench', () => {
  const task = {workflow, stage:10, run_id:'current-run', decisions:[], candidates:[],
    request:'准备发布材料',
    plan:{start_from:'narration', goal:'publishing_materials', progression:'manual', steps:[7,8,9,10], review_points:[]}};
  const prompt = makePrompt(task, root, '/workspace');
  assert.match(prompt, /发布材料/);
  assert.match(prompt, /voice-input\/current-run\/narration\.md/);
  assert.match(prompt, /只提交这些文案附件/);
  assert.match(prompt, /工作台复用已导出的视频/);
});

test('manual research receives only the topic selected from generated options', () => {
  const topics = {candidate_id:'options', stage:2, sha256:'hash', choices:['选中的缓存主题','其他主题']};
  const task = {workflow, stage:3, decisions:[], candidates:[topics], accepted:[topics], request:'',
    plan:{start_from:'course', goal:'research_plan', progression:'manual', steps:[1,2,3], review_points:[]},
    artifacts:[{type:'topic', state:'current', source:'agent', content:'选中的缓存主题', details:'用具体请求解释缓存命中'}]};
  const prompt = makePrompt(task, root, '/workspace');
  assert.match(prompt, /选中的缓存主题/);
  assert.match(prompt, /用具体请求解释缓存命中/);
  assert.doesNotMatch(prompt, /其他主题/);
});

test('script stages receive the approved topic and feedback for the current stage', () => {
  const task = {workflow, stage:4, request:'测试课程',
    decisions:[{stage:2, choice:'平均耗时', candidate_id:'topics'}, {stage:3, candidate_id:'plan'}],
    candidates:[{candidate_id:'topics', stage:2, choices:['平均耗时','未选的标题'], choice_details:['核算读取成本','无关理由']},
      {candidate_id:'plan', stage:3, content:'用同一组请求依次解释排队和执行开销', artifacts:[]}],
    feedback:[{target_stage:2, message:'改第五个选题'}, {target_stage:4, message:'举出四次读取的例子'}]};
  const prompt = makePrompt(task, root, path.join(root,'workspace'));
  assert.match(prompt,/平均耗时/);
  assert.match(prompt,/核算读取成本/);
  assert.match(prompt,/举出四次读取的例子/);
  assert.match(prompt,/用同一组请求依次解释排队和执行开销/);
  assert.doesNotMatch(prompt,/未选的标题|无关理由|改第五个选题/);
});

test('research plans return reviewable text and leave subtitle timing to later stages', () => {
  const task = {workflow, stage:3, request:'制作 30 秒视频，原片出处用 08:53',
    decisions:[{stage:2, choice:'词向量查表', candidate_id:'topic'}],
    candidates:[{candidate_id:'topic', stage:2, choices:['词向量查表'], choice_details:['分词、查词表、取向量']}],
    feedback:[{target_stage:3, message:'用同一个例子贯穿'}]};
  const prompt = makePrompt(task, root, '/workspace');
  assert.match(prompt,/逐句口播、字幕时间和分镜交给后续阶段/);
  assert.match(prompt,/立即返回一个候选 JSON，完整 Markdown 计划放在 content/);
  assert.match(prompt,/词向量查表.*分词、查词表、取向量/);
  assert.match(prompt,/30 秒视频，原片出处用 08:53/);
  assert.match(prompt,/用同一个例子贯穿/);
  assert.doesNotMatch(prompt,/目标文件尚不存在时|需要覆盖已有文件时/);
});

test('revision prompts use the latest instruction while retaining the existing candidate and feedback history', () => {
  const task = {workflow, stage:1, request:'测试课程', decisions:[],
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
  const prompt = makePrompt({workflow, stage:6, request:'制作关键帧',
    decisions:[], candidates:[], feedback:[{target_stage:6, message:'保留已画好的第一张，只补剩余镜头'}]}, root, '/workspace');
  assert.match(prompt, /保留已画好的第一张，只补剩余镜头/);
  assert.match(prompt, /仅在当前反馈需要时查阅项目 Skill/);
  assert.doesNotMatch(prompt, /先读取 .*SKILL\.md|使用 .*vendor\/motion-showreel\/SKILL\.md/);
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
  fs.accessSync(path.join(output, 'AGENTS.md'));
  fs.accessSync(path.join(output, 'scripts/host.mjs'));
  for (const script of ['host-runner', 'stage-runner', 'publishing-materials']) {
    fs.accessSync(path.join(output,'console/scripts',script+'.mjs'));
  }
  verifyRouting(output);
  const previewRoot = path.join(output, 'vendor/motion-showreel');
  const editor = pathToFileURL(path.join(previewRoot, 'scripts/editor.mjs')).href;
  const progress = pathToFileURL(path.join(previewRoot, 'scripts/lib/editor-progress.mjs')).href;
  const loadPreview = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { createEditorServer } from ${JSON.stringify(editor)}; import { createProgressServer } from ${JSON.stringify(progress)};`],
    { encoding: 'utf8', windowsHide: true });
  assert.equal(loadPreview.status, 0, loadPreview.stderr);
  fs.accessSync(path.join(previewRoot, 'assets/editor/index.html'));
  fs.accessSync(path.join(output, 'vendor/motion-showreel/LICENSE'));
  for (const relative of ['SKILL.md', 'references', 'scripts/scaffold.sh', 'scripts/render.mjs', 'scripts/narration.mjs', 'scripts/progress.mjs']) {
    assert.equal(fs.existsSync(path.join(previewRoot, relative)), false, relative);
  }
  for (const relative of ['console/.runtime', 'console/node_modules', '.git', 'docs/archive', 'INSTALL.md', 'CONTRIBUTING.md']) {
    assert.equal(fs.existsSync(path.join(output, relative)), false, relative);
  }
  for (const relative of [
    'select-course-topics/references/local-transcription.md',
    'select-course-topics/references/workbench-transcript.md',
    'select-course-topics/scripts/transcribe-course.py',
    'write-narration-storyboard/SKILL.md',
    'write-narration-storyboard/references/technical-review.md',
    'animate-explainer-scenes/SKILL.md',
    'animate-explainer-scenes/references/production.md',
    'animate-explainer-scenes/references/shots.md',
    'animate-explainer-scenes/references/integration.md',
    'animate-explainer-scenes/transformer-storyboard.md',
    'animate-character/SKILL.md',
    'sync-narration-audio/SKILL.md',
    'prepare-publishing-kit/SKILL.md',
    'review-deliverables/SKILL.md',
    'review-deliverables/references/video.md',
  ]) {
    assert.ok(fs.existsSync(path.join(output, 'skills', relative)), relative);
  }
  for (const relative of ['animate-character/actor.js',
    'animate-explainer-scenes/examples', 'sync-narration-audio/timing.js']) {
    assert.ok(!fs.existsSync(path.join(output, 'skills', relative)), relative);
  }
  for (const file of ['motion-project.mjs','scene-renderer.mjs','motion-scene/index.html','motion-scene/player.js','motion-scene/runtime.js']) assert.ok(fs.existsSync(path.join(output,'console/scripts',file)));
  assert.equal(fs.existsSync(path.join(output,'console/scripts/motion-player.html')),false);
  const headMotion = path.join(output, 'skills/animate-character');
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
    assert.equal(fs.existsSync(path.join(output, 'skills/animate-explainer-scenes', removed)), false);
  }
  for (const relative of ['docs/install.md', 'docs/development.md', 'docs/workbench-api.md']) {
    fs.accessSync(path.join(output, relative));
  }
  for (const relative of fs.readdirSync(output, { recursive:true }).filter(name => name.endsWith('.md'))) {
    const guide = path.join(output, relative);
    const links = fs.readFileSync(guide, 'utf8').matchAll(/\]\(([^#:)\s]+)(?:#[^)]*)?\)/g);
    for (const [, target] of links) {
      if (target.startsWith('/')) continue;
      assert.ok(fs.existsSync(path.resolve(path.dirname(guide), target)), relative + ' → ' + target);
    }
  }
  const check = spawnSync(process.execPath, [path.join(output, 'scripts/start.mjs'), '--check'], {
    encoding: 'utf8', windowsHide: true,
  });
  assert.ok([0, 1].includes(check.status), check.stderr);
  const result = JSON.parse(check.stdout);
  assert.equal(fs.realpathSync(result.runtime), fs.realpathSync(output));
  assert.equal(result.provider, 'host');
  assert.equal(result.execution.transport, 'host');
});
