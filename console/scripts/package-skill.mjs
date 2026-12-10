#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = path.join(root, '.agents/skills/mxstudio');
const output = process.argv[2] && path.resolve(process.argv[2]);
if (!output || process.argv.length !== 3) throw Error('用法：node console/scripts/package-skill.mjs <不存在的输出目录>/mxstudio');
if (fs.existsSync(output)) throw Error('目标已存在，请使用新目录。');

const skillEntries = [
  'SKILL.md','INSTALL.md','references/integration.md','references/example-course.md',
  'scripts/start.mjs','scripts/install.mjs','scripts/environment.mjs','scripts/host.mjs',
];
const courseSkillEntries = ['SKILL.md', 'references/local-transcription.md', 'references/workbench-transcript.md', 'scripts/transcribe-course.py']
  .map(name => '.agents/skills/course-to-topics/' + name);
const videoSkillEntries = [
  'topic-to-script/SKILL.md', 'topic-to-script/references/technical-review.md',
  ...['SKILL.md', 'references/timeline-and-reuse.md'].map(name => 'script-to-video/' + name),
  ...[
    'SKILL.md', 'references/integration.md', 'references/production.md', 'references/shots.md',
    'examples/transformer-v3/README.md', 'examples/transformer-v3/storyboard.md',
  ].map(name => 'mx-studio/' + name),
  'xixi-motion/SKILL.md', 'voice-sync/SKILL.md',
].map(name => '.agents/skills/' + name);
const headMotionEntries = [
  'README.md', 'package.json', 'index.html', 'gallery.css', 'gallery.js',
  'scene-renderer.js', 'library.js', 'motions.js', 'manifest.json', 'render.html',
  'scripts/export.cjs',
  ...['approval', 'caution', 'curious', 'emphasis', 'encouraging', 'explaining',
    'farewell', 'inspiration', 'laughing', 'mistake', 'puzzled', 'thinking']
    .map(name => 'assets/' + name + '.png'),
].map(name => 'production/xixi-motion/head-motion-library/' + name);
const voiceSyncEntries = [
  'SKILL.md','README.md','catalog.json',
  'scripts/voice_sync.py','scripts/worker.py','scripts/timing.py','scripts/workbench.py',
  'references/engines.md','references/input-output.md','references/workbench.md',
  'assets/qinghe/reference.wav','assets/qinghe/reference.txt',
  'tests/test_voice_sync.py','tests/test_workbench.py',
].map(name => 'production/voice-sync/' + name);
const runtimeEntries = [
  ...voiceSyncEntries,
  ...courseSkillEntries,
  'LICENSE','README.md','CONTRIBUTING.md','AGENTS.md','docs/templates/handoff.md',
  'console/package.json','console/package-lock.json','console/README.md','console/THIRD_PARTY.md',
  'docs/workflow.md','docs/code-conventions.md','docs/agent-workbench-api.md','docs/agent-integration.md','docs/agent-collaboration.md',
  'vendor/licenses/garden-skills-LICENSE',
  ...videoSkillEntries,
  ...headMotionEntries,
  ...[
    'host-runner.mjs','stage-runner.mjs','topic-selection.mjs','agent-api.mjs','agent-store.mjs','bilibili-fetch.mjs','bilibili-session.mjs','bilibili-subtitles.mjs','check.mjs','course-input.mjs','course-subtitle-excerpt.mjs','materials.mjs',
    'voice-context.mjs','motion-format.md','motion-project.mjs','motion-scene/index.html','motion-scene/player.js','motion-scene/runtime.js','motion-scene/mxstudio-captions.woff2','motion-scene/CAPTIONS-FONT-LICENSE.txt','motion-render.mjs','scene-renderer.mjs','video-preview-progress.mjs','repository-files.mjs',
    'runtime-paths.mjs','serve-workbench.mjs','workbench-connection.mjs','publishing-materials.mjs','render-draft-frames.mjs',
    'task-attention-sound.mjs','assets/task-attention.wav',
  ].map(name=>'console/scripts/'+name),
  ...[
    'agent-workbench.test.mjs','host-models.test.mjs','bilibili-course.test.mjs','motion-integration.test.mjs','motion-project.test.mjs','repository-files.test.mjs',
    'voice-context.test.mjs','skill-runtime-paths.test.mjs','legacy-feedback.test.mjs','stage-navigation.test.mjs','workflow.test.mjs','publishing-materials.test.mjs',
  ].map(name=>'console/tests/'+name),
  ...[
    'app.js','bilibili-login.mjs','index.html','live.css','live.html','live.js','legacy-feedback.mjs','demo-materials.zip','demo-data.mjs','production-workflow.mjs','publication-copy.mjs','styles.css',
    'third-party/marked/marked.esm.js','third-party/marked/LICENSE.md',
    'third-party/dompurify/purify.es.mjs','third-party/dompurify/LICENSE',
    ...['NOTICE.txt','editor.css','editor.js','index.html','progress.js','transport.js','viewport.css','viewport.js','workbench-preview.css'].map(name=>'motion/editor/'+name),
    ...['FONT-LICENSE.txt','core.js','index.html','runtime-settings.js','scene.js','timeline.js','xixi-sans.woff'].map(name=>'motion/scene/'+name),
    ...['a_t4.00.png','b_t4.00.png','c_t4.00.png'].map(name=>'motion/style-examples/'+name),
  ].map(name=>'console/public/'+name),
];
const copiedDirectories = [source, ...runtimeEntries.map(name=>path.join(root,name))];
if (copiedDirectories.some(dir=>output.startsWith(dir+path.sep))) throw Error('输出目录不能位于要复制的资源内。');
fs.mkdirSync(path.dirname(output), {recursive:true});
const staging = fs.mkdtempSync(path.join(path.dirname(output),'.mxstudio-build-'));
function copy(base, name, destination) {
  const from = path.join(base,name);
  const to = path.join(destination,name);
  fs.mkdirSync(path.dirname(to),{recursive:true});
  if (!fs.lstatSync(from).isFile() || !fs.realpathSync(from).startsWith(fs.realpathSync(base)+path.sep)) throw Error('仅能打包普通文件：'+name);
  fs.copyFileSync(from,to);
}
try {
  for (const name of skillEntries) copy(source,name,staging);
  const runtime = path.join(staging,'runtime');
  for (const name of runtimeEntries) copy(root,name,runtime);
  // In the release, the public Skill entry sits one level above the runtime root.
  for (const name of ['AGENTS.md','README.md','console/README.md','docs/agent-workbench-api.md','docs/agent-integration.md']) {
    const file = path.join(runtime, name);
    const sourceText = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, sourceText.replaceAll('.agents/skills/mxstudio/', '../'));
  }
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'vendor/sources.lock.json'), 'utf8'));
  const preview = lock.sources.find(component => component.id === 'motion-showreel');
  if (!preview) throw Error('缺少固定版本的 Motion Showreel 预览组件');
  for (const file of preview.files) copy(root, path.join(preview.local_directory, file.path), runtime);
  lock.sources = [preview];
  fs.writeFileSync(path.join(runtime, 'vendor/sources.lock.json'), JSON.stringify(lock, null, 2) + '\n');
  fs.renameSync(staging,output);
} finally {
  fs.rmSync(staging,{recursive:true,force:true});
}
console.log(`已打包：${output}\n安装：node "${path.join(output,'scripts/install.mjs')}"`);
