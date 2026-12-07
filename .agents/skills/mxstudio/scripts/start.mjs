#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { consoleRoot, server, requireRuntime, checkEnvironment, prepare } from './environment.mjs';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
let port = process.env.XIXI_PORT || undefined, open = false, check = false, setup = false;
let permissions = process.env.MXSTUDIO_HERMES_PERMISSIONS || 'workspace';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--port') port = args[++i] ?? '';
  else if (args[i] === '--open') open = true;
  else if (args[i] === '--check') check = true;
  else if (args[i] === '--setup') setup = true;
  else if (args[i] === '--permissions') {
    permissions = args[++i];
    if (!permissions) throw Error('--permissions 需要指定权限模式。');
  }
  else throw Error(`未知参数 ${args[i]}`);
}
if (port !== undefined && (!/^\d+$/.test(port) || Number(port) > 65535)) throw Error('端口应为0–65535');
requireRuntime();
const { executionSettings, useHermesMediaTools } = await import(pathToFileURL(path.join(consoleRoot, 'scripts/hermes-launch.mjs')));
const execution = executionSettings({ permissions });
useHermesMediaTools();
if (setup) prepare();
if (check || (setup && !open)) {
  const report = await checkEnvironment();
  report.execution = report.provider === 'acp' ? report.agent?.execution : execution;
  console.log(JSON.stringify(report,null,2));
  if (!report.ready) {
    if (report.provider === 'acp' && !report.checks.acp) console.error(report.agent?.error || '请安装 ACP Agent，设置启动命令并准备 npm 依赖。');
    if (report.provider === 'hermes' && !report.checks.hermes) console.error('找不到 Hermes 执行器。请安装 Hermes Agent 及其 Python 运行环境，检查 PATH 后重试。');
    if (!report.checks.ffmpeg_h264 || !report.checks.ffprobe) console.error('请安装带 libx264 编码器的 FFmpeg 及 ffprobe。');
    if (!report.checks.npm_dependencies || !report.checks.headless_browser) console.error('请运行 node scripts/start.mjs --setup 准备渲染依赖。');
  }
  process.exit(report.ready ? 0 : 1);
}
const env = { ...process.env, MXSTUDIO_HERMES_PERMISSIONS:permissions };
if (port !== undefined) env.XIXI_PORT = port;
if (env.MXSTUDIO_ACP_COMMAND && /[\\/]/.test(env.MXSTUDIO_ACP_COMMAND)) env.MXSTUDIO_ACP_COMMAND = path.resolve(env.MXSTUDIO_ACP_COMMAND);
if (env.XIXI_DATA_DIR) env.XIXI_DATA_DIR = path.resolve(env.XIXI_DATA_DIR);
if (env.MXSTUDIO_HERMES_WORKER && (/[\\/]/.test(env.MXSTUDIO_HERMES_WORKER) || /\.[cm]?js$/i.test(env.MXSTUDIO_HERMES_WORKER))) {
  env.MXSTUDIO_HERMES_WORKER = path.resolve(env.MXSTUDIO_HERMES_WORKER);
}
const controlled = typeof process.send === 'function';
const child = spawn(process.execPath, [server], { cwd:consoleRoot, env,
  stdio:controlled ? ['inherit','pipe','inherit','ipc'] : ['inherit','pipe','inherit'], windowsHide:true });
if (controlled) process.once('disconnect', () => { if (child.connected) child.disconnect(); });
let buffer = '', opened = false;
child.stdout.on('data', chunk => {
  process.stdout.write(chunk); buffer = (buffer + chunk.toString()).slice(-4000);
  const url = buffer.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]{64}/)?.[0];
  if (open && !opened && url) {
    opened = true;
    const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
    const opener = spawn(command, [url], { stdio:'ignore', windowsHide:true });
    opener.on('error', () => console.error('自动打开失败，请使用上面的链接。'));
  }
});
for (const signal of ['SIGTERM','SIGINT']) process.once(signal, () => child.kill(signal));
child.once('error', error => {
  if (process.connected) process.disconnect();
  console.error(error.message);
  process.exitCode = 1;
});
child.once('exit', code => {
  if (process.connected) process.disconnect();
  process.exitCode = code || 0;
});
