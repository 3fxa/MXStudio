// MX Studio scenes run in an opaque browser frame, never as Node modules.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { playbackRates, safeFile } from './agent-store.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const runtime = path.join(root, 'console/scripts/motion-scene');
const captionFont = 'assets/mxstudio-captions.woff2';
const runtimeFiles = new Map(
  ['index.html', 'player.js', 'runtime.js'].map(name => [name, path.join(runtime, name)]),
);
// Keep the snapshot URL stable for existing projects; npm supplies the full SC font.
runtimeFiles.set(captionFont, fileURLToPath(import.meta.resolve('@fontpkg/source-han-sans-sc-vf/SourceHanSansSC-VF.ttf.woff2')));
export const motionRatios = { portrait: 9 / 16, portrait_3_4: 3 / 4, landscape: 16 / 9, square: 1 };
function check(ok, message) { if (!ok) throw Error(message); }

export function motionRuntimeUpgrade(directory) {
  // Older v2 snapshots keep their scene, cue times and audio. Serve the repaired
  // player at read time so the same published revision can preview and export.
  if (fs.existsSync(path.join(directory, captionFont))) return;
  const file = path.join(directory, 'scene.json');
  if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).engine === 'mx-studio')
    return runtimeFiles;
}

export function readMotionPlan(workspace, format, relative, submitted, {keyShots = false} = {}) {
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
  if (keyShots) {
    const names = new Set(plan.shots.map(shot => shot.name.normalize('NFKC').trim()));
    check(plan.shots.length === 3 && names.size === 3, '请提交三个名称不同的关键镜头，分别用于预览');
    check(plan.shots.every(shot => Math.round(shot.seconds * plan.fps) >= 2), '每个关键镜头至少需要两帧');
  }
  check(typeof plan.scene === 'string' && /\.js$/.test(plan.scene), '需要 scene.js 场景入口');
  check(Array.isArray(plan.assets) && plan.assets.length <= 24, 'assets 须列出场景依赖，无依赖时用空数组');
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

export function createMotionProject(folder, workspace, plan, { start = 0, shots = plan.shots, characterRoot } = {}) {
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
  const library = characterRoot ?? path.join(root, 'skills/animate-character');
  fs.mkdirSync(path.join(folder, 'assets/xixi/assets'), {recursive: true});
  for (const name of ['library.js', 'motions.js', 'manifest.json', ...JSON.parse(fs.readFileSync(path.join(library, 'manifest.json'))).expressions.map(e => e.file)])
    fs.copyFileSync(safeFile(library, name), path.join(folder, 'assets/xixi', name));
}

export function adaptWorkbenchEditor(server, routes, playbackSettings) {
  const original = server.listeners('request')[0];
  server.removeListener('request', original);
  const playbackToken = playbackSettings && randomBytes(24).toString('hex');
  server.on('request', (req, res) => {
    const pathname = req.url?.split('?')[0];
    const port = server.address().port;
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (pathname === '/api/playback-rate' && playbackSettings) {
      const headers = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
      if (req.method !== 'POST' || !hosts.includes(req.headers.host) ||
          req.headers.origin !== `http://${req.headers.host}` ||
          req.headers['x-mxstudio-playback-token'] !== playbackToken) {
        res.writeHead(403, headers); res.end(JSON.stringify({error:'无法修改此预览的倍速'})); return;
      }
      try {
        const url = new URL(req.url, 'http://localhost');
        const settings = playbackSettings(Number(url.searchParams.get('rate')));
        res.writeHead(200, headers); res.end(JSON.stringify(settings));
      } catch (error) {
        res.writeHead(error.status || 400, headers); res.end(JSON.stringify({error:error.message}));
      }
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(403, {'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify({error:'制作预览为只读'})); return;
    }
    const client = pathname === '/__showreel-editor/editor.js';
    if (!routes.includes(pathname) && !client) return original.call(server, req, res);
    if (!hosts.includes(req.headers.host) || (req.headers.origin && !hosts.some(host => req.headers.origin === `http://${host}`))) {
      res.writeHead(403); res.end(); return;
    }
    if (client) {
      res.writeHead(200, {'Content-Type':'text/javascript; charset=utf-8', 'Cache-Control':'no-store'});
      res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(path.join(root, 'console/public/motion/editor/editor.js'))); return;
    }
    const file = path.join(root, 'vendor/motion-showreel/assets/editor/index.html');
    const styles = fs.readFileSync(path.join(root, 'console/public/motion/editor/workbench-preview.css'), 'utf8');
    let html = fs.readFileSync(file, 'utf8')
      .replace('</head>', '<style>' + styles + '</style></head>')
      .replace('<body>', '<body class="workbench-preview">')
      .replace(/\s*<a class="brand"[^>]*>[^<]*<\/a>/, '')
      .replace('<div class="timeline-toolbar">', '<div class="timeline-toolbar" hidden>');
    if (playbackSettings) {
      const {rate, editable} = playbackSettings();
      const options = playbackRates.map(value => `<option value="${value}"${value === rate ? ' selected' : ''}>${value}×</option>`).join('');
      const control = `<select id="playback-rate" aria-label="播放和导出倍速" title="播放和导出倍速" data-token="${playbackToken}" data-editable="${editable}" disabled>${options}</select>`;
      html = html.replace(/(<a id="scene-link"[^>]*>[^<]*<\/a>)/, '<div class="transport-actions">' + control + '$1</div>');
    }
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store'});
    res.end(req.method === 'HEAD' ? undefined : html);
  });
}

// The vendor editor rejects Origin:null. Permit only read-only project resources
// for the sandboxed scene; its API and authentication remain with the vendor.
export async function createSceneEditor(createEditorServer, directory, options) {
  const app = await createEditorServer(directory, options);
  adaptWorkbenchEditor(app.server, ['/', '/editor'], options.playbackSettings);
  if (!fs.existsSync(path.join(directory, 'scene.json')) ||
      JSON.parse(fs.readFileSync(path.join(directory, 'scene.json'))).engine !== 'mx-studio') return app;
  const upgrade = motionRuntimeUpgrade(directory);
  const server = app.server, original = server.listeners('request')[0];
  const types = {'.js':'text/javascript', '.json':'application/json', '.png':'image/png', '.webp':'image/webp', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.woff':'font/woff', '.woff2':'font/woff2', '.wav':'audio/wav', '.html':'text/html'};
  server.removeListener('request', original);
  server.on('request', (req, res) => {
    if (!req.url?.startsWith('/project/') || !['GET', 'HEAD'].includes(req.method)) return original.call(server, req, res);
    try {
      check(['127.0.0.1', 'localhost'].some(host => req.headers.host === host + ':' + server.address().port), 'Invalid host');
      const name = decodeURIComponent(req.url.split('?')[0].slice(9));
      // A project may contain editor notes/session files; only scene assets get CORS.
      if (!/^(?:assets\/|index\.html$|player\.js$|runtime\.js$|scene\.json$|audio\/final\.wav$)/.test(name))
        return original.call(server, req, res);
      const file = upgrade?.get(name) ?? safeFile(directory, name);
      // Use the editor's byte-range responses for seeking through the original narration.
      if (name === 'audio/final.wav' && req.headers.origin !== 'null') return original.call(server, req, res);
      res.writeHead(200, {'Content-Type': types[path.extname(file)] || 'application/octet-stream',
        'Access-Control-Allow-Origin':'*', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'});
      if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch { res.writeHead(404); res.end(); }
  });
  return app;
}
