import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const worker = fileURLToPath(new URL('./hermes-worker.py', import.meta.url));

export function executionSettings({ platform = process.platform, permissions = process.env.MXSTUDIO_HERMES_PERMISSIONS || 'workspace' } = {}) {
  if (!['workspace', 'full-access'].includes(permissions)) throw Error('权限模式应为 workspace 或 full-access');
  return {
    platform, system: platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : 'Linux / WSL',
    permissions, label: permissions === 'workspace' ? '工作目录文件工具' : '本机文件与终端',
    hint: permissions === 'workspace' ? 'Hermes 使用文件工具，写入范围限于当前任务。渲染由工作台负责。' : 'Hermes 可按当前系统账号权限运行制作工具。',
  };
}

export function hermesInvocation(executable = process.env.MXSTUDIO_HERMES_WORKER) {
  if (executable) {
    const file = /[\\/]/.test(executable) ? path.resolve(executable) : executable;
    return /\.[cm]?js$/i.test(file) ? { command:process.execPath, args:[file] } : { command:file, args:[] };
  }
  const windows = process.platform === 'win32';
  const home = process.env.HERMES_HOME || (windows ? path.join(process.env.LOCALAPPDATA, 'hermes') : path.join(os.homedir(), '.hermes'));
  const bin = windows ? 'Scripts/python.exe' : 'bin/python';
  const repository = path.join(home, 'hermes-agent');
  const candidates = ['venv', '.venv'].map(dir => path.join(repository, dir, bin));
  if (fs.existsSync(repository)) {
    const key = createHash('sha256').update(fs.realpathSync.native(repository)).digest('hex').slice(0,16);
    const facts = path.join(home, 'installs', key, 'facts.json');
    if (fs.existsSync(facts)) {
      const environment = JSON.parse(fs.readFileSync(facts,'utf8').replace(/^\uFEFF/, '')).packages?.venv?.environment;
      if (environment) candidates.unshift(path.join(environment, bin));
    }
  }
  const python = process.env.MXSTUDIO_HERMES_PYTHON || candidates.find(file => fs.existsSync(file)) || (windows ? 'python.exe' : 'python3');
  return { command:python, args:[worker] };
}

// The Hermes source installer ships FFmpeg even on machines without a system install.
export function useHermesMediaTools() {
  const probe = command => spawnSync(command, ['-version'], {stdio:'ignore', windowsHide:true, timeout:4000}).status === 0;
  if (probe('ffmpeg') && probe('ffprobe')) return;
  const native = process.platform === 'win32' && process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA,'hermes','bin','hermes.exe') : null;
  const cli = native && fs.existsSync(native) ? native : 'hermes';
  const result = spawnSync(cli, ['pm','env','ffmpeg'], {encoding:'utf8', windowsHide:true, timeout:15000});
  if (result.status !== 0) return;
  try {
    const bin = JSON.parse(result.stdout).PATH;
    if (bin) process.env.PATH = bin + path.delimiter + (process.env.PATH || '');
  } catch { /* An older Hermes install can still use FFmpeg supplied on PATH. */ }
}

export function workerEnv(workspace, permissions) {
  const env = { ...process.env };
  delete env.MXSTUDIO_HERMES_RUNS_KEY;
  return { ...env, PYTHONUTF8:'1', PYTHONIOENCODING:'utf-8', TERMINAL_CWD:workspace,
    HERMES_WRITE_SAFE_ROOT:workspace, MXSTUDIO_HERMES_PERMISSIONS:permissions };
}

export function stopProcess(child, signal = 'SIGTERM') {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform !== 'win32') process.kill(-child.pid, signal);
    else {
      const result = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
        stdio:'ignore', timeout:3000, windowsHide:true,
      });
      if (result.status !== 0) child.kill(signal);
    }
  } catch { /* The worker can exit while cancellation is in flight. */ }
}

export function workerError(code) {
  if (code === 'iteration_limit') return 'Hermes 已达到本轮迭代上限，阶段结果尚未提交。已保存的工程草稿可供续跑。';
  if (code === 'auth') return '模型服务拒绝了 Hermes 的凭据，请检查所选供应商及 API Key。';
  if (code === 'dependencies') return 'Hermes Python 环境缺少依赖，请检查安装或 MXSTUDIO_HERMES_PYTHON。';
  if (code === 'connection') return 'Hermes 无法连接模型服务，请检查服务地址和网络。';
  return 'Hermes 未完成本次执行，请检查模型配置与本轮日志。';
}
