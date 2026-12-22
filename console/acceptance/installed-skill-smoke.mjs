// Usage: node console/acceptance/installed-skill-smoke.mjs <release.zip>
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { makeCandidate, reviewNote } from './host-fixture.mjs';
import { unzipSync } from 'fflate';

if (process.argv.length !== 3)
  throw Error('用法：node console/acceptance/installed-skill-smoke.mjs <发行包.zip>');
const archive = fs.realpathSync(process.argv[2]);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'MXStudio 安装验收 '));
const skillsDir = path.join(root, 'installed skills');
const installed = path.join(skillsDir, 'mxstudio');
const data = path.join(root, 'task data');
const env = {...process.env, XIXI_DATA_DIR:data};
delete env.NODE_PATH;
const run = (command, args, options) =>
  execFileSync(command, args, { cwd: root, env, encoding: 'utf8', ...options });
const clientTimeout = () => AbortSignal.timeout(15000);

async function start() {
  const child = spawn(process.execPath, [path.join(installed, 'scripts/start.mjs'), '--port', '0',
    '--current-model', 'fixture-launch', '--available-model', 'fixture-alternate'], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  // Drain both streams but never include the launcher token in test output.
  let output = '',
    errors = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    output = (output + chunk).slice(-5000);
  });
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    errors = (errors + chunk).slice(-2000);
  });
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') {
        // Windows immediate termination does not run the launcher's signal
        // handler, so also stop the server and any render workers it spawned.
        run('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { timeout: 15000 });
      } else {
        child.kill('SIGTERM');
      }
    }
    await exited;
  };
  try {
    const timeout = Date.now() + 45000;
    while (Date.now() < timeout) {
      assert.equal(child.exitCode, null, '启动器退出：' + errors);
      const match = output.match(/(http:\/\/127\.0\.0\.1:\d+)\/(?:index\.html)?#token=([0-9a-f]{64})/);
      if (match) return { origin: match[1], token: match[2], close };
      await delay(100);
    }
    throw Error('工作台启动超时：' + errors);
  } catch (error) {
    await close();
    throw error;
  }
}

async function verifyWorkflow({ origin, token }) {
  const api = async (route, data) => {
    const response = await fetch(origin + route, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'X-Workbench-Token': token, 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: clientTimeout(),
    });
    const result = await response.json();
    assert.ok(response.ok, route + ' ' + response.status + ': ' + (result.error || ''));
    return result;
  };
  const page = await fetch(origin + '/index.html');
  assert.match(await page.text(), /id="create-form"/);
  const handbook = await fetch(origin + '/repository/docs/install.md');
  assert.equal(handbook.status, 200);
  assert.match(await handbook.text(), /安装和启动 MXStudio/);
  const oldHandbook = await fetch(origin + '/repository/CONTRIBUTING.md');
  assert.equal(oldHandbook.status, 200);
  assert.match(await oldHandbook.text(), /开发与协作/);
  const session = await api('/api/agent/session');
  assert.equal(session.stages, 9);
  assert.deepEqual(session.providers.map(provider => provider.id), ['host']);
  const modelSettings = await api('/api/host/models');
  assert.equal(modelSettings.current_model, 'fixture-launch');
  assert.ok(modelSettings.models.includes('fixture-alternate'));
  assert.equal(modelSettings.selected_model, null);
  let { task } = await api('/api/tasks', { request: '缓存课程转写。独立发行包验收。', formats:['portrait'] });
  const base = '/api/tasks/' + task.task_id;
  await api(base + '/start', {});
  let final, firstReview, firstScene;
  const stages = [1, 2, 3, 4, 6, 7, 8, 9];
  const cli = path.join(installed, 'scripts/host.mjs');
  const resultFile = path.join(root, 'host-result.json');
  for (const stage of [1, 2, 3, 4, 6, 7, 8, 7, 8, 9]) {
    if (stage === 2 || stage === 3) {
      await api('/api/host/models', {selected_model:stage === 2 ? 'fixture-alternate' : null});
    }
    const work = JSON.parse(run(process.execPath, [cli, 'wait', task.task_id])).stage;
    assert.equal(work?.task_id, task.task_id, '宿主领取第 ' + stage + ' 步');
    assert.equal(work.model, stage === 2 ? 'fixture-alternate' : null);
    const result = makeCandidate({stage, work, installed, revised:Boolean(firstReview)});
    fs.writeFileSync(resultFile, JSON.stringify(result));
    run(process.execPath, [cli, 'submit', task.task_id, work.run_id, resultFile,
      ...(work.model ? ['--model', work.model] : [])]);
    const stale = await fetch(origin + base + '/host-stage', {
      method:'POST', headers:{'X-Workbench-Token':token,'Content-Type':'application/json'},
      body:JSON.stringify({run_id:work.run_id, result}), signal:clientTimeout(),
    });
    assert.equal(stale.status, 409);
    const deadline = Date.now() + 90000;
    do {
      ({ task } = await api(base));
      if (task.status !== 'running') break;
      await delay(150);
    } while (Date.now() < deadline);
    assert.equal(task.status, 'waiting', '第 ' + stage + ' 步：' + (task.error || task.status));
    assert.equal(task.stage, stage);
    const c = task.candidate;
    if ([6, 7, 8].includes(stage)) {
      const { url } = await api(base + '/motion', { format: 'portrait' });
      const preview = await (await fetch(new URL('/api/progress', url), { signal: clientTimeout() })).json();
      assert.equal(preview.preview.id, c.motion_revisions.portrait);
      assert.equal(preview.preview.stage, stage === 8 ? 'review' : 'scenes');
      assert.deepEqual(preview.stages.map(item => item.id), ['narration', 'sample', 'scenes', 'review', 'delivery']);
    }
    if (stage === 7) {
      if (!firstReview) firstScene = c.motion_revisions.portrait;
      else assert.notEqual(c.motion_revisions.portrait, firstScene);
    }
    if (stage === 8 && !firstReview) {
      firstReview = c.candidate_id;
      ({ task } = await api(base + '/feedback', {
        run_id:task.run_id, revision:task.revision, target_stage:7, message:reviewNote,
      }));
      assert.equal(task.stage, 7);
      assert.equal(task.status, 'running');
      assert.notEqual(task.run_id, work.run_id);
      continue;
    }
    if (stage === 8) assert.notEqual(c.candidate_id, firstReview);
    ({ task } = await api(base + '/approve', {
      candidate_id: c.candidate_id,
      sha256: c.sha256,
      choice: c.choices[0] || '',
      note: '隔离的自动验收',
    }));
    final = c;
  }
  assert.equal(task.status, 'complete');
  assert.deepEqual(task.decisions.map(item => item.stage), stages);
  const download = async (name) => {
    const file = final.artifacts.find((item) => item.path === name);
    assert.ok(file, name);
    const response = await fetch(origin + base + '/artifacts/' + final.candidate_id + '/' + file.sha256, {
      headers: { 'X-Workbench-Token': token },
      signal: clientTimeout(),
    });
    assert.ok(response.ok);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
    return bytes;
  };
  const materials = unzipSync(await download('MXStudio.zip'));
  const names = ['cover.png', 'copy-xhs.md', 'video-portrait.mp4'];
  assert.deepEqual(Object.keys(materials).sort(), [...names].sort());
  for (const name of names) {
    assert.deepEqual(Buffer.from(materials[name]), await download(name));
  }
  const video = path.join(root, 'video.mp4');
  fs.writeFileSync(video, await download('video-portrait.mp4'));
  const info = JSON.parse(
    run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', video]),
  );
  const videoStream = info.streams.find((stream) => stream.codec_type === 'video');
  assert.equal(videoStream.codec_name, 'h264');
  assert.deepEqual([videoStream.width, videoStream.height], [180, 320]);
  assert.equal(info.streams.find((stream) => stream.codec_type === 'audio')?.codec_name, 'aac');
  assert.equal(Number(info.format.duration), 2);

  // Check decoded pixels in regions with no other artwork.
  const revisedCircle = run('ffmpeg', [
    '-v', 'error', '-ss', '0.75', '-i', video, '-frames:v', '1',
    '-vf', 'crop=8:8:58:116', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-',
  ], {encoding:'buffer'});
  assert.equal(revisedCircle.length, 8 * 8 * 3);
  for (let i = 0; i < revisedCircle.length; i += 3) {
    const [red, green, blue] = revisedCircle.subarray(i, i + 3);
    assert.ok(green > red + 60 && green > blue + 10, '导出的是审片返修后的绿色圆形');
  }
  const darkPixels = (time, crop) => {
    const pixels = run('ffmpeg', [
      '-v', 'error', '-ss', time, '-i', video, '-frames:v', '1',
      '-vf', 'crop=' + crop, '-pix_fmt', 'gray', '-f', 'rawvideo', '-',
    ], { encoding: 'buffer' });
    assert.ok(pixels.length > 0);
    return pixels.filter((value) => value < 180).length;
  };
  assert.ok(darkPixels('0.75', '64:92:100:180') > 40, '导出画面包含曦曦角色');
  assert.ok(darkPixels('0.75', '100:24:40:288') > 20, '字幕按时间显示');
  assert.equal(darkPixels('1.50', '100:24:40:288'), 0, '字幕按时间结束');
}
let server;
try {
  const archiveFiles = unzipSync(fs.readFileSync(archive));
  for (const required of [
    'SKILL.md',
    'docs/install.md',
    'scripts/host.mjs',
    'scripts/install.mjs',
    'scripts/start.mjs',
    'docs/agent-integration.md',
    'skills/animate-explainer-scenes/SKILL.md',
    'skills/animate-explainer-scenes/transformer-storyboard.md',
    'console/scripts/scene-renderer.mjs',
    'console/scripts/luna-runner.mjs',
    'console/scripts/storyboard.mjs',
    'console/scripts/check-storyboard.mjs',
    'console/scripts/storyboard-scene.js',
    'console/scripts/storyboard-illustrations.js',
    'console/scripts/storyboard-format.md',
    'vendor/motion-showreel/assets/editor/index.html',
    'console/scripts/motion-scene/runtime.js',
    'skills/animate-character/library.js',
    'skills/animate-character/assets/explaining.webp',
    'skills/sync-narration-audio/scripts/workbench.py',
  ]) {
    assert.ok(archiveFiles['mxstudio/' + required], '发行包缺少 ' + required);
  }
  assert.equal(archiveFiles['mxstudio/vendor/motion-showreel/SKILL.md'], undefined);
  assert.equal(archiveFiles['mxstudio/vendor/motion-showreel/scripts/render.mjs'], undefined);
  const disallowed = new Set(['.git', 'node_modules', '.runtime', '.cache', '.ds_store', '.env', 'server.lock', 'auth.json']);
  for (const [entry, bytes] of Object.entries(archiveFiles)) {
    const directory = entry.endsWith('/');
    const segments = (directory ? entry.slice(0, -1) : entry).split('/');
    assert.equal(segments[0], 'mxstudio', entry);
    for (const segment of segments) {
      assert.ok(segment && !disallowed.has(segment.toLowerCase()), entry);
      assert.doesNotMatch(segment, /[. ]$|[\\:*?"<>|\u0000-\u001f]|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i, entry);
    }
    if (directory) continue;
    const target = path.join(root, ...segments);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes, { flag: 'wx' });
  }
  const release = path.join(root, 'mxstudio');
  run(process.execPath, [path.join(release, 'scripts/install.mjs'), '--skills-dir', skillsDir], {
    stdio: 'inherit',
  });
  fs.rmSync(release, { recursive: true, force: true });
  const checks = JSON.parse(run(process.execPath, [path.join(installed, 'scripts/start.mjs'), '--check']));
  assert.equal(checks.ready, true);
  assert.equal(fs.realpathSync(checks.runtime), fs.realpathSync(installed));
  server = await start();
  await verifyWorkflow(server);
  assert.ok(!fs.existsSync(path.join(installed, 'console/.runtime')), '运行数据写入了安装目录');
  console.log(
    '通过：独立安装、口播确认、动态短段、完整视频、进度预览与审片返修，已验证 H.264/AAC、字幕、角色和 ZIP 下载。使用固定阶段输入验证。',
  );
} finally {
  try {
    if (server) await server.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
}
