#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { consoleRoot, server, requireRuntime, checkEnvironment, prepare } from './environment.mjs';

const args = process.argv.slice(2).filter(arg => arg !== '--host');
let port = process.env.XIXI_PORT || undefined, open = false, check = false, setup = false;
let currentModel = null;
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
  else if (args[i] === '--open') open = true;
  else if (args[i] === '--check') check = true;
  else if (args[i] === '--setup') setup = true;
  else throw Error(`未知参数 ${args[i]}`);
}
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
const env = {...process.env};
if (port !== undefined) env.XIXI_PORT = port;
if (env.XIXI_DATA_DIR) env.XIXI_DATA_DIR = path.resolve(env.XIXI_DATA_DIR);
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
    const match = /^MXStudio 工作台：(http:\/\/127\.0\.0\.1:\d+)\/#token=([a-f0-9]{64})$/.exec(line);
    if (match) {
      const [, origin, token] = match;
      const registration = await fetch(origin + '/api/host/models/register', {
        method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
        headers:{'X-Workbench-Token':token, 'Content-Type':'application/json'},
        body:JSON.stringify({current_model:currentModel, models:[...availableModels]}),
      });
      if (!registration.ok) {
        const error = await registration.json().catch(() => ({}));
        throw Error(error.error || 'HTTP ' + registration.status);
      }
      console.log(line);
      if (open) {
        const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
        const opener = spawn(command, [origin + '/#token=' + token], { stdio:'ignore', windowsHide:true });
        opener.on('error', () => console.error('自动打开失败，请使用上面的链接。'));
      }
    } else {
      console.log(line);
    }
  }
} catch (error) {
  console.error('工作台模型注册失败：' + error.message);
  process.exitCode = 1;
  child.kill();
}
