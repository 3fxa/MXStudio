import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const preferenceFile = 'connection-preferences.json';
const validToken = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
const validPort = port => Number.isInteger(port) && port > 0 && port <= 65535;

export function connectionUrl({ port, token }) {
  return `http://127.0.0.1:${port}/#token=${token}`;
}

export function loadConnectionPreferences(data) {
  const file = path.join(data, preferenceFile);
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || (process.platform !== 'win32' && (stat.mode & 0o077))) return {};
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved?.schema_version !== 1) return {};
    return {
      token: validToken(saved.token) ? saved.token : undefined,
      port: validPort(saved.port) ? saved.port : undefined,
    };
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    return {};
  }
}

function writeConnection(file, data) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(data), { mode:0o600, flag:'wx' });
  try { fs.renameSync(temporary, file); }
  finally { fs.rmSync(temporary, { force:true }); }
}

export function saveConnectionPreferences(data, { port, token }) {
  writeConnection(path.join(data, preferenceFile), { schema_version:1, port, token });
}

export function publishConnection({ data, executor }, port, token) {
  const file = path.join(data, 'server.json');
  writeConnection(file, { pid:process.pid, port, executor, token });
  return () => fs.rmSync(file, { force:true });
}

export async function runningConnection({ data, executor }) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    let descriptor;
    try {
      const pid = Number(fs.readFileSync(path.join(data, 'server.lock'), 'utf8'));
      const candidate = JSON.parse(fs.readFileSync(path.join(data, 'server.json'), 'utf8'));
      if (pid > 0 && pid === candidate.pid && validPort(candidate.port) && validToken(candidate.token)) {
        descriptor = candidate;
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    if (descriptor) {
      let verified = false;
      try {
        const response = await fetch(`http://127.0.0.1:${descriptor.port}/api/agent/connection`, {
          headers:{ 'X-Workbench-Token':descriptor.token }, redirect:'error', signal:AbortSignal.timeout(700),
        });
        verified = response.ok && (await response.json()).pid === descriptor.pid;
      } catch { /* The other process may still be starting or shutting down. */ }
      if (verified) {
        if (descriptor.executor !== executor) throw Error('此目录正在被另一种执行器使用，请使用该执行器的默认任务目录。');
        return descriptor;
      }
    }
    await delay(120);
  }
  throw Error('此任务目录已有工作台占用，但无法连接。请使用已有窗口，或停止旧版后重新启动。');
}
