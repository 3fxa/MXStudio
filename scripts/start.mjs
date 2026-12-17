#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { consoleRoot, server, requireRuntime, checkEnvironment, prepare } from './environment.mjs';

const args = process.argv.slice(2).filter(arg => arg !== '--host');
let port = process.env.XIXI_PORT || undefined, open, check = false, setup = false;
let background = false, stop = false;
let currentModel = null, hermes = false, hermesAcp = false;
const availableModels = new Set();
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--port') port = args[++i] ?? '';
  else if (args[i] === '--current-model' || args[i] === '--available-model') {
    const flag = args[i];
    const id = args[++i]?.trim();
    if (!id || id.startsWith('--')) throw Error(flag + ' 需要宿主提供的模型 ID');
    if (flag === '--current-model') currentModel = id;
    else availableModels.add(id);
  }
  else if (args[i] === '--hermes-acp') hermes = hermesAcp = true;
  else if (args[i] === '--hermes') hermes = true;
  else if (args[i] === '--open') open = true;
  else if (args[i] === '--no-open') open = false;
  else if (args[i] === '--check') check = true;
  else if (args[i] === '--setup') setup = true;
  else if (args[i] === '--background') background = true;
  else if (args[i] === '--stop') stop = true;
  else throw Error(`未知参数 ${args[i]}`);
}
if (process.argv.includes('--host') && hermesAcp) throw Error('--host 与 --hermes-acp 不能同时使用');
if (!process.argv.includes('--host') && process.env.HERMES_SESSION_ID) hermes = true;
if (stop && args.length !== 1) throw Error('--stop 请单独使用。');
if (background && (setup || check)) throw Error('请先单独执行 --setup 或 --check，再启动后台工作台。');
// Local Agent launches run in the background. Remote foreground sessions provide their own preview.
open ??= background;
if (port !== undefined && (!/^\d+$/.test(port) || Number(port) > 65535)) throw Error('端口应为0–65535');
requireRuntime();
if (setup) prepare();
if (check || (setup && !open)) {
  const report = await checkEnvironment();
  console.log(JSON.stringify(report,null,2));
  if (!report.ready) {
    if (!report.checks.ffmpeg_h264 || !report.checks.ffprobe) console.error('请安装带 libx264 编码器的 FFmpeg 及 ffprobe。');
    if (!report.checks.npm_dependencies || !report.checks.headless_browser) console.error('请运行 node scripts/start.mjs --setup 准备渲染依赖。');
  }
  process.exit(report.ready ? 0 : 1);
}
// Restoring pending work can precede the first HTTP model registration.
const env = {...process.env,
  XIXI_HERMES_ACP:hermesAcp ? '1' : '0',
  XIXI_HERMES_ON_START:hermes ? '1' : '0', XIXI_HERMES_MODEL:hermes ? currentModel || '' : ''};
if (port !== undefined) env.XIXI_PORT = port;
if (env.XIXI_DATA_DIR) env.XIXI_DATA_DIR = path.resolve(env.XIXI_DATA_DIR);

async function showWorkbench(link) {
  const url = new URL(link);
  const registration = await fetch(url.origin + '/api/host/models/register', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{'X-Workbench-Token':url.hash.slice('#token='.length), 'Content-Type':'application/json'},
    body:JSON.stringify({current_model:currentModel, models:[...availableModels], automatic_hermes:hermes, hermes_acp:hermesAcp}),
  });
  if (!registration.ok) {
    const error = await registration.json().catch(() => ({}));
    throw Error(error.error || 'HTTP ' + registration.status);
  }
  const registered = await registration.json();
  if (hermesAcp && !registered.hermes_acp) throw Error('当前服务尚未支持 Hermes ACP，请升级并重启本机服务');
  if (hermes && !registered.automatic_hermes)
    throw Error('当前服务尚未支持 Hermes 自动领取，请升级并重启本机服务');
  console.log('MXStudio 工作台：' + link);
  if (open) {
    const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
    const opener = spawn(command, [link], { stdio:'ignore', windowsHide:true });
    const reportFailure = () => console.error('工作台已启动，无法自动打开系统默认浏览器。请在浏览器中打开上面的完整链接。');
    opener.once('error', reportFailure);
    opener.once('exit', code => { if (code && process.platform !== 'win32') reportFailure(); });
  }
}

async function manageBackground() {
  const { workbenchPaths } = await import('../console/scripts/runtime-paths.mjs');
  const { connectionUrl, runningConnection } = await import('../console/scripts/workbench-connection.mjs');
  const paths = workbenchPaths(env);
  if (stop) {
    if (!fs.existsSync(path.join(paths.data, 'server.lock'))) {
      console.log('工作台未运行。');
      return;
    }
    const { pid } = await runningConnection(paths);
    process.kill(pid, 'SIGTERM');
    console.log('已请求停止工作台。');
    return;
  }

  fs.mkdirSync(paths.data, { recursive:true, mode:0o700 });
  const log = path.join(paths.data, 'workbench.log');
  // The foreground URL contains a token. Persist only the server's diagnostics.
  const diagnostics = fs.openSync(log, fs.constants.O_WRONLY | fs.constants.O_APPEND |
    fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
  let child;
  try {
    child = spawn(process.execPath, [server], {
      cwd:consoleRoot, env, detached:true, stdio:['ignore','ignore',diagnostics], windowsHide:true,
    });
  } finally {
    fs.closeSync(diagnostics);
  }
  try {
    await once(child, 'spawn');
    child.unref();
    await showWorkbench(connectionUrl(await runningConnection(paths)));
  } catch (error) {
    throw Error(`${error.message}。详情见 ${log}`);
  }
}

if (background || stop) {
  try { await manageBackground(); }
  catch (error) {
    console.error(`工作台${stop ? '停止' : '启动'}失败：${error.message}`);
    process.exitCode = 1;
  }
} else {
  await runInForeground();
}

async function runInForeground() {
  const controlled = typeof process.send === 'function';
  const child = spawn(process.execPath, [server], { cwd:consoleRoot, env,
    stdio:controlled ? ['inherit','pipe','inherit','ipc'] : ['inherit','pipe','inherit'], windowsHide:true });
  if (controlled) process.once('disconnect', () => { if (child.connected) child.disconnect(); });
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal, () => child.kill(signal));
  child.once('error', error => {
    if (process.connected) process.disconnect();
    console.error(error.message);
    process.exitCode = 1;
  });
  child.once('exit', code => {
    if (process.connected) process.disconnect();
    if (code) process.exitCode = code;
  });

  // Both a fresh server and a reused server print this URL. Bind the caller's
  // capabilities before publishing the link, so the first page load sees them.
  try {
    for await (const line of createInterface({input:child.stdout, crlfDelay:Infinity})) {
      const match = /^MXStudio 工作台：(http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]{64})$/.exec(line);
      if (match) await showWorkbench(match[1]);
      else console.log(line);
    }
  } catch (error) {
    console.error('工作台模型注册失败：' + error.message);
    process.exitCode = 1;
    child.kill();
  }
}
