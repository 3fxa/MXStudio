import fs from 'node:fs';
import path from 'node:path';

export const playbackRates = Object.freeze([1, 1.2, 1.5, 2]);
export function requireThat(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}

export function validPathComponent(part) {
  if (!part || part === '.' || part === '..' || part.includes('\0')) return false;
  if (process.platform !== 'win32') return true;
  // Win32 expands reserved device names, trims suffixes, and interprets colons as streams.
  return !/[<>:"|?*\x01-\x1f]|[. ]$|^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]) *(?:\.|$)/i.test(part);
}

export function safeFile(root, relative) {
  requireThat(typeof relative === 'string' && relative.length < 1024 && !relative.includes('\\') && !path.isAbsolute(relative) && relative.split('/').every(validPathComponent), '非法文件路径');
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    requireThat(!fs.lstatSync(current).isSymbolicLink(), '不接受符号链接');
  }
  requireThat(fs.statSync(current).isFile(), '不是文件');
  return current;
}
