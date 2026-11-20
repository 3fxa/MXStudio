import fs from 'node:fs';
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

export function workbenchPaths(consoleRoot) {
  const developmentRuntime = path.resolve(consoleRoot, '.runtime');
  const developmentData = path.join(developmentRuntime, 'agent');
  const packageRoot = path.resolve(consoleRoot, '..');
  const installed = path.basename(packageRoot) === 'runtime'
    && fs.existsSync(path.resolve(packageRoot, '../SKILL.md'));
  const defaultData = installed ? path.join(os.homedir(), '.mxstudio', 'workbench') : developmentData;
  const data = path.resolve(process.env.XIXI_DATA_DIR || defaultData);
  return {
    data,
    previews: data === developmentData ? developmentRuntime : path.join(data, 'demo-previews'),
  };
}
