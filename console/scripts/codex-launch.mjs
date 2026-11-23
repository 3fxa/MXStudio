import fs from 'node:fs';
import path from 'node:path';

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
export function codexCommand({ platform = process.platform, env = process.env } = {}) {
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
  if (env.XIXI_CODEX_BIN) {
    const override = env.XIXI_CODEX_BIN;
    return fromFile(/[\\/]/.test(override) || /\.[cm]?js$/i.test(override) ? path.resolve(override) : override);
  }
  const bundled = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
  if (platform === 'darwin' && fs.existsSync(bundled)) return { command: bundled, prefix: [] };
  if (platform !== 'win32') return { command: 'codex', prefix: [] };
  const searchPath = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] || '';
  const directories = searchPath.split(path.delimiter).filter(Boolean).map(value => value.replace(/^"|"$/g, ''));
  for (const name of ['codex.exe', 'codex.cmd']) {
    for (const directory of directories) {
      const file = path.join(directory, name);
      if (fs.existsSync(file)) return fromFile(file);
    }
  }
  return { command: 'codex.exe', prefix: [] };
}

export function execArguments(settings, args) {
  return ['-a', settings.approval, 'exec', '--sandbox', settings.sandbox, ...args];
}
