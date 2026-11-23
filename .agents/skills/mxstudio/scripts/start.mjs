#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { consoleRoot, server, requireRuntime, checkEnvironment, prepare } from './environment.mjs';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
let port = process.env.XIXI_PORT || '4173', open = false, check = false, setup = false;
let permissions = process.env.XIXI_CODEX_PERMISSIONS || 'workspace';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--port') port = args[++i];
  else if (args[i] === '--open') open = true;
  else if (args[i] === '--check') check = true;
  else if (args[i] === '--setup') setup = true;
  else if (args[i] === '--permissions') {
    permissions = args[++i];
    if (!permissions) throw Error('--permissions 需要指定权限模式。');
  }
  else throw Error(`未知参数 ${args[i]}`);
}
if (!/^\d+$/.test(port || '') || Number(port) > 65535) throw Error('端口应为0–65535');
requireRuntime();
const { executionSettings } = await import(pathToFileURL(path.join(consoleRoot, 'scripts/codex-launch.mjs')));
const execution = executionSettings({ permissions });
if (setup) prepare();
if (check || (setup && !open)) {
  const report = await checkEnvironment();
  report.execution = execution;
  console.log(JSON.stringify(report,null,2));
  if (!report.ready) {
    if (!report.checks.codex) console.error('找不到 Codex 执行器。请安装 Codex App 或 Codex CLI，检查 PATH 后重试。');
    else if (!report.checks.codex_login) console.error('请在 Codex App 登录，或用 Codex CLI 完成 codex login。');
    if (!report.checks.ffmpeg_h264 || !report.checks.ffprobe) console.error('请安装带 libx264 编码器的 FFmpeg 及 ffprobe。');
    if (!report.checks.npm_dependencies || !report.checks.headless_browser) console.error('请运行 node scripts/start.mjs --setup 准备渲染依赖。');
  }
  process.exit(report.ready ? 0 : 1);
}
const env = { ...process.env, XIXI_PORT:port, XIXI_CODEX_PERMISSIONS:permissions };
if (env.XIXI_DATA_DIR) env.XIXI_DATA_DIR = path.resolve(env.XIXI_DATA_DIR);
if (env.XIXI_CODEX_BIN && (/[\\/]/.test(env.XIXI_CODEX_BIN) || /\.[cm]?js$/i.test(env.XIXI_CODEX_BIN))) {
  env.XIXI_CODEX_BIN = path.resolve(env.XIXI_CODEX_BIN);
}
const child = spawn(process.execPath, [server], { cwd:consoleRoot, env, stdio:['inherit','pipe','inherit'], windowsHide:true });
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
child.once('error', error => { console.error(error.message); process.exitCode = 1; });
child.once('exit', code => { process.exitCode = code || 0; });
