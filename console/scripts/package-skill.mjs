#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = process.argv[2] && path.resolve(process.argv[2]);
if (!output || process.argv.length !== 3) throw Error('用法：node console/scripts/package-skill.mjs <不存在的输出目录>/mxstudio');
if (fs.existsSync(output)) throw Error('目标已存在，请使用新目录。');

const skillEntries = [
  'start.mjs','SKILL.md','docs/install.md','docs/example-course.md',
  'scripts/start.mjs','scripts/install.mjs','scripts/environment.mjs','scripts/host.mjs',
];
// Ship only the guides and resources used by the workbench.
const stageFiles = {
  'select-course-topics': ['references/local-transcription.md', 'references/workbench-transcript.md', 'scripts/transcribe-course.py'],
  'write-narration-storyboard': ['references/technical-review.md', 'references/narration.md'],
  'produce-course-video': ['references/timeline-and-reuse.md'],
  'review-deliverables': ['references/content.md', 'references/software.md', 'references/video.md'],
  'prepare-publishing-kit': [],
  'animate-explainer-scenes': [
    'references/integration.md', 'references/production.md', 'references/shots.md',
    'transformer-storyboard.md',
  ],
  'animate-character': [
    'README.md', 'package.json', 'index.html', 'gallery.css', 'gallery.js', 'scene-renderer.js',
    'library.js', 'motions.js', 'manifest.json', 'render.html', 'scripts/export.cjs',
    ...['approval', 'caution', 'curious', 'emphasis', 'encouraging', 'explaining',
      'farewell', 'inspiration', 'laughing', 'mistake', 'puzzled', 'thinking',
    ].map(name => 'assets/' + name + '.webp'),
  ],
  'sync-narration-audio': [
    'README.md', 'catalog.json', 'scripts/voice_sync.py', 'scripts/worker.py', 'scripts/timing.py', 'scripts/workbench.py',
    'references/engines.md', 'references/input-output.md', 'references/workbench.md', 'assets/qinghe/reference.flac',
    'assets/qinghe/reference.txt', 'tests/test_voice_sync.py', 'tests/test_workbench.py',
  ],
};
for (const [stage, files] of Object.entries(stageFiles)) {
  for (const file of ['SKILL.md', ...files]) skillEntries.push(`skills/${stage}/${file}`);
}
const runtimeEntries = [
  'LICENSE', 'README.md', 'AGENTS.md',
  'docs/templates/handoff.md', 'docs/templates/issue-task.md', 'docs/templates/merge-request.md', 'docs/templates/agent-handoff.md',
  'docs/deliverables.md', 'docs/development.md', 'docs/workbench-api.md', 'docs/examples/brief.md', 'docs/examples/article.md', 'docs/examples/motion-request.json', 'docs/examples/sglang-request.json',
  'console/package.json','console/package-lock.json','console/README.md','console/THIRD_PARTY.md',
  'docs/workflow.md', 'docs/agent-integration.md', 'docs/hermes-handoff.md', 'docs/templates/style-profile.md',
  'vendor/motion-showreel/LICENSE',
  ...[
    'package-skill.mjs','luna-runner.mjs','hermes-runner.mjs','hermes-context.mjs','hermes-tools.mjs','material-reader.md',
    'storyboard.mjs','check-storyboard.mjs','storyboard-format.md','storyboard-cues.mjs','storyboard-timing.mjs','storyboard-logic.mjs',
    'storyboard-voice.mjs','storyboard-illustrations.js','storyboard-scene.js',
    'host-runner.mjs','stage-runner.mjs','topic-selection.mjs','agent-api.mjs','task-upload.mjs','agent-store.mjs','bilibili-fetch.mjs','bilibili-session.mjs','bilibili-subtitles.mjs','check.mjs','course-input.mjs','input-methods.mjs','course-subtitle-excerpt.mjs','materials.mjs',
    'voice-context.mjs','motion-format.md','motion-project.mjs','motion-scene/index.html','motion-scene/player.js','motion-scene/runtime.js','motion-scene/CAPTIONS-FONT-LICENSE.txt','motion-render.mjs','scene-renderer.mjs','video-preview-progress.mjs','repository-files.mjs',
    'runtime-paths.mjs','serve-workbench.mjs','workbench-connection.mjs','publishing-materials.mjs','render-draft-frames.mjs','task-artifacts.mjs','task-plan.mjs',
    'task-attention-sound.mjs','assets/task-attention.wav',
  ].map(name=>'console/scripts/'+name),
  ...[
    'storyboard-cues.test.mjs','storyboard-logic.test.mjs','storyboard-timing.test.mjs','storyboard-voice.test.mjs','visual-kit.test.mjs','key-shots.test.mjs','production-feedback.test.mjs',
    'agent-workbench.test.mjs','hermes-stage.test.mjs','host-models.test.mjs','bilibili-course.test.mjs','motion-integration.test.mjs','motion-project.test.mjs','repository-files.test.mjs',
    'voice-context.test.mjs','topic-selection.test.mjs','skill-runtime-paths.test.mjs','material-input.test.mjs','legacy-feedback.test.mjs','stage-navigation.test.mjs','workflow.test.mjs','publishing-materials.test.mjs','task-artifacts.test.mjs',
  ].map(name=>'console/tests/'+name),
  ...[
    'app.js','bilibili-login.mjs','index.html','live.css','live.html','live.js','legacy-feedback.mjs','demo-materials.zip','demo-data.mjs','production-workflow.mjs','publication-copy.mjs','styles.css','task-creation.mjs',
    'third-party/marked/marked.esm.js','third-party/marked/LICENSE.md',
    'third-party/dompurify/purify.es.mjs','third-party/dompurify/LICENSE',
    ...['NOTICE.txt','editor.css','editor.js','index.html','progress.js','transport.js','viewport.css','viewport.js','workbench-preview.css'].map(name=>'motion/editor/'+name),
    ...['FONT-LICENSE.txt','core.js','index.html','runtime-settings.js','scene.js','timeline.js','xixi-sans.woff'].map(name=>'motion/scene/'+name),
    ...['a_t4.00.png','b_t4.00.png','c_t4.00.png'].map(name=>'motion/style-examples/'+name),
  ].map(name=>'console/public/'+name),
];
fs.mkdirSync(path.dirname(output), {recursive:true});
const staging = fs.mkdtempSync(path.join(path.dirname(output),'.mxstudio-build-'));
function copy(name) {
  const from = path.join(root, name);
  const to = path.join(staging, name);
  if (!to.startsWith(staging + path.sep)) throw Error('发行文件路径超出打包目录：' + name);
  if (!fs.lstatSync(from).isFile() || !fs.realpathSync(from).startsWith(fs.realpathSync(root) + path.sep)) {
    throw Error('仅能打包仓库内的普通文件：' + name);
  }
  fs.mkdirSync(path.dirname(to), {recursive:true});
  fs.copyFileSync(from, to);
}
try {
  for (const name of [...skillEntries, ...runtimeEntries]) copy(name);
  fs.writeFileSync(path.join(staging, 'vendor/README.md'),
    '# Motion Showreel 预览组件\n\n[来源与固定版本](sources.lock.json) · [MIT 许可](motion-showreel/LICENSE)\n');
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'vendor/sources.lock.json'), 'utf8'));
  const preview = lock.sources.find(component => component.id === 'motion-showreel');
  if (!preview) throw Error('缺少固定版本的 Motion Showreel 预览组件');
  for (const file of preview.files) copy(path.join(preview.local_directory, file.path));
  lock.sources = [preview];
  fs.writeFileSync(path.join(staging, 'vendor/sources.lock.json'), JSON.stringify(lock, null, 2) + '\n');
  fs.renameSync(staging,output);
} finally {
  fs.rmSync(staging,{recursive:true,force:true});
}
console.log(`已打包：${output}\n安装：node "${path.join(output,'scripts/install.mjs')}"`);
