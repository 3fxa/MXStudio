import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export function executionSettings({ platform = process.platform, permissions = process.env.XIXI_CODEX_PERMISSIONS || 'workspace' } = {}) {
  if (!['workspace', 'full-access'].includes(permissions)) {
    throw Error('权限模式应为 workspace 或 full-access；使用 --permissions 显式选择。');
  }
  const system = platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : 'Linux / WSL';
  const sandbox = permissions === 'workspace' ? 'workspace-write' : 'danger-full-access';
  const label = permissions === 'workspace' ? '工作目录沙箱' : '完整权限（当前系统账号）';
  const hint = permissions === 'full-access'
    ? '按当前系统账号权限执行，不等于管理员或 root；阶段确认仍在网页完成。'
    : platform === 'win32'
      ? '使用 Codex 本机 Windows 沙箱；首次使用请在终端完成沙箱初始化。后台无法处理 UAC 或交互式命令审批。'
      : platform === 'darwin'
        ? '使用 macOS Seatbelt 沙箱；系统目录隐私授权在 macOS 设置中处理。'
        : '使用 Linux 沙箱；WSL 中需安装 Linux 版 Node.js 和 Codex。';
  return { platform, system, permissions, sandbox, approval: 'never', label, hint };
}

// Do not invoke .cmd via a shell: user inputs must remain literal arguments/stdin.
export function codexCommand({ platform = process.platform, env = process.env, executable = env.XIXI_CODEX_BIN } = {}) {
  const fromFile = file => {
    if (/\.(?:cmd|bat|ps1)$/i.test(file)) {
      const entry = path.join(path.dirname(file), 'node_modules/@openai/codex/bin/codex.js');
      if (!fs.existsSync(entry)) throw Error('请将 XIXI_CODEX_BIN 指向 codex.exe 或 Codex 的 bin/codex.js。');
      return { command: process.execPath, prefix: [entry] };
    }
    return /\.[cm]?js$/i.test(file)
      ? { command: process.execPath, prefix: [file] }
      : { command: file, prefix: [] };
  };
  if (executable && !(platform === 'win32' && executable.toLowerCase() === 'codex')) {
    return fromFile(/[\\/]/.test(executable) || /\.[cm]?js$/i.test(executable) ? path.resolve(executable) : executable);
  }
  const bundled = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
  if (platform === 'darwin' && fs.existsSync(bundled)) return { command: bundled, prefix: [] };
  if (platform !== 'win32') return { command: 'codex', prefix: [] };
  const searchPath = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] || '';
  const directories = searchPath.split(path.delimiter).map(value => value.replace(/^"|"$/g, ''))
    .filter(directory => path.isAbsolute(directory) && !/\\WindowsApps(?:\\|$)/i.test(directory));
  // Search all of PATH for a native CLI before considering an npm launcher.
  for (const directory of directories) {
    const file = path.join(directory, 'codex.exe');
    if (fs.existsSync(file)) return fromFile(file);
  }
  for (const directory of directories) {
    const entry = path.join(directory, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (fs.existsSync(entry)) return fromFile(entry);
  }
  return fromFile(windowsDesktopCodex(env));
}

function windowsDesktopCodex(env) {
  if (env.LOCALAPPDATA) {
    const runtime = path.join(env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin', 'codex.exe');
    if (fs.existsSync(runtime)) return runtime;
  }
  if (process.platform !== 'win32') return 'codex.exe';

  const command = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    "Get-AppxPackage -Name 'OpenAI.*' | Where-Object { $_.Name -in 'OpenAI.Codex', 'OpenAI.ChatGPT-Desktop' } | Select-Object -ExpandProperty InstallLocation",
  ].join('; ');
  const app = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    env, encoding: 'utf8', timeout: 5000, windowsHide: true,
  });
  for (const location of (app.stdout || '').trim().split(/\r?\n/)) {
    if (!path.isAbsolute(location)) continue;
    const binary = path.join(location, 'app', 'resources', 'codex.exe');
    if (fs.existsSync(binary)) return binary;
  }
  return 'codex.exe';
}

export function execArguments(settings, args, env = process.env) {
  const shellOverrides = [];
  if (settings.platform === 'win32' && settings.sandbox === 'workspace-write') {
    // Inheriting a loopback proxy makes the offline Windows sandbox request firewall setup.
    // Keep the proxy in Codex's own environment for model requests.
    for (const [name, value] of Object.entries(env)) {
      if (!/^(?:HTTP|HTTPS|ALL)_PROXY$/i.test(name) || typeof value !== 'string') continue;
      const proxy = URL.parse(value);
      if (proxy && /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(proxy.hostname)) {
        shellOverrides.push('-c', 'shell_environment_policy.set.' + name + '=""');
      }
    }
  }
  return ['-a', settings.approval, ...shellOverrides, 'exec', '--sandbox', settings.sandbox, ...args];
}
