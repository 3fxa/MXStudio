import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export function normalizeArtifactPath(name) {
  return process.platform === 'win32' && typeof name === 'string' ? name.replaceAll('\\', '/') : name;
}

export function validPathComponent(part) {
  if (!part || part === '.' || part === '..' || part.includes('\0')) return false;
  if (process.platform !== 'win32') return true;
  // Win32 expands reserved device names, trims suffixes, and interprets colons as streams.
  return !/[<>:"|?*\x01-\x1f]|[. ]$|^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]) *(?:\.|$)/i.test(part);
}

export function workbenchPaths(env = process.env, home = os.homedir()) {
  const base = path.join(home, '.mxstudio', 'workbench');
  const runner = env.MXSTUDIO_RUNNER || 'hermes';
  if (!['hermes', 'acp'].includes(runner)) throw Error('MXSTUDIO_RUNNER 应为 hermes 或 acp');
  let executor = 'hermes';
  if (runner === 'acp') {
    const command = (env.MXSTUDIO_ACP_COMMAND || '').trim();
    if (!command) throw Error('请设置 MXSTUDIO_ACP_COMMAND 为 Agent 的 ACP 可执行程序。');
    const name = (env.MXSTUDIO_ACP_NAME || '').trim().toLowerCase();
    const executable = command.split(/[\\/]/).at(-1)?.toLowerCase().replace(/\.exe$/, '');
    const identity = name || executable;
    if (['codex', 'codex-acp'].includes(identity)) executor = 'acp:codex';
    else if (identity === 'opencode') executor = 'acp:opencode';
    else {
      let args;
      try { args = JSON.parse(env.MXSTUDIO_ACP_ARGS || '[]'); }
      catch { throw Error('MXSTUDIO_ACP_ARGS 必须是 JSON 字符串数组。'); }
      const key = name ? ['name', name] : ['command', command, args];
      executor = 'acp:agent-' + createHash('sha256').update(JSON.stringify(key)).digest('hex').slice(0, 16);
    }
  }
  const defaultData = executor === 'hermes' ? base : path.join(base, 'executors', executor.slice(4));
  const data = path.resolve(env.XIXI_DATA_DIR || defaultData);
  return { data, executor, previews: path.join(data, 'demo-previews') };
}
