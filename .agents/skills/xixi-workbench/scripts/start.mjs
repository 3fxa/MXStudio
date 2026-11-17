#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.existsSync(path.join(skill, 'runtime/console/scripts/serve-workbench.mjs')) ? path.join(skill, 'runtime') : path.resolve(skill, '../../..');
const server = path.join(root, 'console/scripts/serve-workbench.mjs');
const { codexCommand, executionSettings } = await import(pathToFileURL(path.join(root, 'console/scripts/codex-launch.mjs')));
const args = process.argv.slice(2);
let port = process.env.XIXI_PORT || '4173', open = false, check = false;
let permissions = process.env.XIXI_CODEX_PERMISSIONS || 'workspace';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--port') port = args[++i];
  else if (args[i] === '--permissions') {
    permissions = args[++i];
    if (!permissions || permissions.startsWith('--')) throw Error('--permissions 需要 workspace 或 full-access');
  }
  else if (args[i] === '--open') open = true;
  else if (args[i] === '--check') check = true;
  else throw Error(`未知参数 ${args[i]}`);
}
if (!/^\d+$/.test(port || '') || Number(port) > 65535) throw Error('端口应为0–65535');
if (Number(process.versions.node.split('.')[0]) < 22) throw Error('需要 Node.js ≥22');
if (!fs.existsSync(server)) throw Error('缺少运行时。请安装完整的 xixi-workbench 包，不能只复制 SKILL.md。');
const execution = executionSettings({ permissions });
if (check) {
  const cli = codexCommand();
  const result = spawnSync(cli.command, [...cli.prefix, '--version'], { encoding: 'utf8', timeout:5000, windowsHide:true });
  console.log(JSON.stringify({ schema_version:1, node:process.version, runtime:root, execution, codex_available:result.status === 0, codex_version:result.status === 0 ? result.stdout.trim() : null, authentication:'未检查；请在本机 codex login 后使用', filesystem:'未检查；--check 不启动模型或修改系统权限' }, null, 2));
  process.exit(result.status === 0 ? 0 : 1);
}
const child = spawn(process.execPath, [server], { cwd:path.join(root, 'console'), env:{ ...process.env, XIXI_PORT:port, XIXI_CODEX_PERMISSIONS:permissions }, windowsHide:true, stdio:['inherit','pipe','inherit'] });
let buffer = '', opened = false;
child.stdout.on('data', chunk => {
  process.stdout.write(chunk); buffer = (buffer + chunk.toString()).slice(-4000);
  const url = buffer.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]{64}/)?.[0];
  if (open && !opened && url) {
    opened = true;
    const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
    const opener = spawn(command, [url], { stdio:'ignore' });
    opener.on('error', () => console.error('自动打开失败，请使用上面的链接。'));
  }
});
for (const signal of ['SIGTERM','SIGINT']) process.once(signal, () => child.kill(signal));
child.once('error', error => { console.error(error.message); process.exitCode = 1; });
child.once('exit', code => { process.exitCode = code || 0; });
