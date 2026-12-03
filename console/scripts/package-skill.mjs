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
  'SKILL.md','INSTALL.md','agents/openai.yaml','references/integration.md','references/example-course.md',
  'scripts/start.mjs','scripts/install.mjs','scripts/environment.mjs',
];
const courseSkillEntries = ['SKILL.md', 'references/local-transcription.md', 'references/workbench-transcript.md', 'scripts/transcribe-course.py']
  .map(name => '.agents/skills/course-to-topics/' + name);
const videoSkillEntries = [
  'topic-to-script/SKILL.md', 'topic-to-script/references/technical-review.md',
  ...['SKILL.md', 'references/timeline-and-reuse.md'].map(name => 'script-to-video/' + name),
  ...[
    'SKILL.md', 'references/integration.md', 'references/production.md', 'references/shots.md',
    ...['README.md', 'config.json', 'index.html', 'scene.js', 'storyboard.md', 'timeline.js', 'watch.html']
      .map(name => 'examples/transformer-v3/' + name),
  ].map(name => 'mx-studio/' + name),
  ...[
    'SKILL.md', 'actions.js', 'actor.js', 'atlas.json', 'index.html',
    ...['classroom', 'expression', 'teacher'].map(name => 'assets/xixi-' + name + '.png'),
  ].map(name => 'xixi-motion/' + name),
  ...['SKILL.md', 'sample-script.json', 'timing.js', 'voices.json'].map(name => 'voice-sync/' + name),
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
  'LICENSE','README.md','CONTRIBUTING.md',
  'console/package.json','console/package-lock.json','console/README.md','console/THIRD_PARTY.md',
  'docs/workflow.md','docs/code-conventions.md','docs/agent-workbench-api.md','docs/agent-integration.md','docs/agent-collaboration.md',
  'vendor/licenses/garden-skills-LICENSE',
  ...videoSkillEntries,
  ...headMotionEntries,
  ...['__init__.py','plugin.yaml','task.py','telemetry.py'].map(name=>'integrations/hermes/mxstudio/'+name),
  ...[
    'acp-runner.mjs','stage-runner.mjs','topic-review.mjs','model-response.mjs','agent-api.mjs','agent-model-settings.mjs','agent-store.mjs','bilibili-session.mjs','bilibili-subtitles.mjs','check.mjs','hermes-chat.mjs','hermes-launch.mjs','hermes-plugin-runner.mjs','hermes-runner.mjs','hermes-worker.py','course-input.mjs','materials.mjs',
    'voice-context.mjs','motion-format.md','motion-project.mjs','motion-scene/index.html','motion-scene/player.js','motion-scene/runtime.js','motion-render.mjs','repository-files.mjs',
    'runtime-paths.mjs','serve-workbench.mjs','workbench-connection.mjs','xiaohongshu.mjs',
  ].map(name=>'console/scripts/'+name),
  ...[
    'acp-runner.test.mjs','fixtures/acp-agent.mjs','agent-workbench.test.mjs','bilibili-course.test.mjs','hermes-chat.test.mjs','motion-integration.test.mjs','motion-project.test.mjs','repository-files.test.mjs',
    'voice-context.test.mjs','skill-runtime-paths.test.mjs','legacy-feedback.test.mjs','stage-navigation.test.mjs','workflow.test.mjs',
  ].map(name=>'console/tests/'+name),
  ...[
    'agent-model-settings.mjs','app.js','bilibili-login.mjs','chat-workspace.mjs','index.html','live.css','live.html','live.js','legacy-feedback.mjs','demo-materials.zip','demo-data.mjs','production-workflow.mjs','styles.css',
    'third-party/marked/marked.esm.js','third-party/marked/LICENSE.md',
    'third-party/dompurify/purify.es.mjs','third-party/dompurify/LICENSE',
    'third-party/hermes-agent/logo.png','third-party/hermes-agent/LICENSE','third-party/openai-codex/logo.png',
    ...['NOTICE.txt','editor.css','editor.js','index.html','progress.js','transport.js','viewport.css','viewport.js'].map(name=>'motion/editor/'+name),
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
  for (const name of ['plugin.yaml','__init__.py','task.py','telemetry.py']) {
    copy(path.join(root,'integrations/hermes/mxstudio'),name,path.join(staging,'hermes-plugin/mxstudio'));
  }
  const runtime = path.join(staging,'runtime');
  for (const name of runtimeEntries) copy(root,name,runtime);
  // Copy the fixed upstream snapshot, including its intentional dotfiles, not local render caches.
  const lock = JSON.parse(fs.readFileSync(path.join(root,'vendor/sources.lock.json'),'utf8'));
  lock.sources = lock.sources.filter(component=>component.id==='motion-showreel');
  if (lock.sources.length !== 1) throw Error('缺少固定版本的 Motion Showreel');
  fs.writeFileSync(path.join(runtime,'vendor/sources.lock.json'),JSON.stringify(lock,null,2)+'\n');
  for (const component of lock.sources) {
    for (const file of component.files) {
      const name = path.join(component.local_directory,file.path);
      const to = path.join(runtime,name);
      const from = path.join(root,name);
      if (!fs.realpathSync(from).startsWith(path.join(root,'vendor/skills')+path.sep)) throw Error('上游资源路径无效：'+name);
      fs.mkdirSync(path.dirname(to),{recursive:true});
      fs.copyFileSync(from,to);
    }
  }
  fs.renameSync(staging,output);
} finally {
  fs.rmSync(staging,{recursive:true,force:true});
}
console.log(`已打包：${output}\n安装：node "${path.join(output,'scripts/install.mjs')}"`);
