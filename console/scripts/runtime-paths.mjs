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
  const data = path.resolve(env.XIXI_DATA_DIR || path.join(home, '.mxstudio', 'workbench', 'executors', 'host'));
  return { data, executor:'host', previews:path.join(data, 'demo-previews') };
}
