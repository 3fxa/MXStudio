// MX Studio scenes run in an opaque browser frame, never as Node modules.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeFile } from './files.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const runtime = path.join(root, 'motion-scene');
const runtimeMarker = 'runtime.version';
const runtimeFiles = new Map(
  ['index.html', 'player.js', 'runtime.js'].map(name => [name, path.join(runtime, name)]),
);
export const motionRatios = { portrait: 9 / 16, portrait_3_4: 3 / 4, landscape: 16 / 9, square: 1 };
function check(ok, message) { if (!ok) throw Error(message); }

export function motionRuntimeUpgrade(directory) {
  // Older v2 snapshots keep their scene, cue times and audio. Serve the repaired
  // player at read time so the same published revision can preview and export.
  if (fs.existsSync(path.join(directory, runtimeMarker))) return;
  const file = path.join(directory, 'scene.json');
  if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).engine === 'mx-studio')
    return runtimeFiles;
}

export function readMotionPlan(workspace, format, relative, submitted, {includeAudio = false} = {}) {
  const file = safeFile(workspace, relative);
  check(fs.statSync(file).size < 2_000_000, '动画清单过大');
  const plan = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  check(plan.schema_version === 2 && plan.engine === 'mx-studio',
    '新制作须提交 mx-studio v2 场景工程；旧 SVG 分层工程仅保留历史预览');
  check([plan.width, plan.height].every(n => Number.isInteger(n) && n >= 64 && n <= 1920 && n % 2 === 0)
    && Math.abs(plan.width / plan.height - motionRatios[format]) < 0.005, '动画画幅不符');
  check(Number.isInteger(plan.fps) && plan.fps >= 1 && plan.fps <= 60, '帧率无效');
  check(Array.isArray(plan.shots) && plan.shots.length >= 1 && plan.shots.length <= 60, '需要 1–60 个镜头');
  let duration = 0;
  for (const shot of plan.shots) {
    check(typeof shot.name === 'string' && shot.name.trim() && shot.name.length <= 160
      && Number.isFinite(shot.seconds) && shot.seconds > 0
      && Math.abs(shot.seconds * plan.fps - Math.round(shot.seconds * plan.fps)) < 0.001, '镜头时长须对齐帧');
    check(!Object.hasOwn(shot, 'layers') && !Object.hasOwn(shot, 'character'), '用 scene.js 编排连续动画和新版曦曦动作');
    check(Array.isArray(shot.captions) && shot.captions.length <= 120, '每镜须提供 captions 数组，最多120条');
    let previousEnd = 0;
    for (const c of shot.captions) {
      check(Array.isArray(c) && c.length === 3 && Number.isFinite(c[0]) && Number.isFinite(c[1])
        && c[0] >= previousEnd && c[1] > c[0] && c[1] <= shot.seconds + 0.000001
        && typeof c[2] === 'string' && c[2].trim() && c[2].length <= 160, '字幕须按顺序落在镜头内，文本为1–160字');
      previousEnd = c[1];
    }
    duration += shot.seconds;
  }
  check(duration <= 1200, '视频时长超出限制');
  check(typeof plan.scene === 'string' && /\.js$/.test(plan.scene), '需要 scene.js 场景入口');
  check(Array.isArray(plan.assets) && plan.assets.length <= 24, 'assets 须列出场景依赖，无依赖时用空数组');
  // A reused visual template must not require the previous episode's recording.
  if (!includeAudio) {
    delete plan.audio;
    delete plan.voice_sync;
  }
  const dependencies = [plan.scene, ...plan.assets, ...(plan.audio ? [plan.audio] : [])];
  check(new Set(dependencies).size === dependencies.length, '工程依赖不能重复');
  for (const name of dependencies) {
    check(typeof name === 'string' && /^[\w./-]+$/.test(name) && !name.split('/').some(p => !p || p === '.' || p === '..')
      && !name.startsWith('/') && !/\.(?:html?|mjs|cjs|exe|py)$/i.test(name), '工程依赖须使用安全的相对资源路径');
    if (submitted !== null) check(submitted.includes(name), '请在 artifacts 同时提交工程依赖：' + name);
    const dependency = safeFile(workspace, name);
    check(fs.statSync(dependency).size <= 64 * 1024 * 1024, '工程依赖超过64MB');
  }
  return plan;
}

export function createMotionProject(folder, workspace, plan, { start = 0, shots = plan.shots } = {}) {
  fs.mkdirSync(folder, { recursive: true });
  let time = 0;
  const timeline = shots.map((s, i) => { const t0 = time; time += s.seconds; return { id: 's' + (i + 1), t0, t1: time }; });
  fs.writeFileSync(path.join(folder, 'editor.json'), JSON.stringify({size: plan.width + 'x' + plan.height, fps: plan.fps, duration: time, shots: timeline}));
  // Authored files are namespaced under assets/content/. In particular, the upstream
  // editor must never import an authored timeline.js into its Node process.
  for (const name of [plan.scene, ...plan.assets]) {
    const to = path.join(folder, 'assets/content', name);
    fs.mkdirSync(path.dirname(to), {recursive: true});
    fs.copyFileSync(safeFile(workspace, name), to);
  }
  fs.writeFileSync(path.join(folder, 'scene.json'), JSON.stringify({...plan, start, preview_duration: time}));
  for (const [name, file] of runtimeFiles)
    fs.copyFileSync(file, path.join(folder, name), fs.constants.COPYFILE_FICLONE);
  fs.writeFileSync(path.join(folder, runtimeMarker), '2');
  const library = path.join(root, 'character');
  const assets = path.resolve(root, '../../xixi');
  fs.mkdirSync(path.join(folder, 'assets/xixi/assets'), {recursive: true});
  for (const name of ['library.js', 'motions.js', 'manifest.json'])
    fs.copyFileSync(path.join(library, name), path.join(folder, 'assets/xixi', name));
  for (const {file} of JSON.parse(fs.readFileSync(path.join(library, 'manifest.json'))).expressions)
    fs.copyFileSync(path.join(assets, path.basename(file)), path.join(folder, 'assets/xixi', file));
}
