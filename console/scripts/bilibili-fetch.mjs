import { execFile } from 'node:child_process';
import { isIPv6 } from 'node:net';
import { promisify } from 'node:util';
import { Agent, EnvHttpProxyAgent, fetch } from 'undici';

const run = promisify(execFile);
const direct = new Agent();
const connectionErrors = new Set([
  'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH',
  'EPIPE', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET',
]);

function proxyUrl(value) {
  if (!value) return;
  const url = URL.parse(value.includes('://') ? value : `http://${value}`);
  if (url && ['http:', 'https:'].includes(url.protocol) && url.pathname === '/' && !url.search && !url.hash)
    return url.href;
}

export function macProxy(output) {
  const fields = new Map([...output.matchAll(/^\s*(\w+)\s*:\s*(\S+)$/gm)].map(([, key, value]) => [key, value]));
  const host = fields.get('HTTPSProxy');
  const port = Number(fields.get('HTTPSPort'));
  if (fields.get('HTTPSEnable') !== '1' || !host || !Number.isInteger(port) || port < 1 || port > 65535) return;
  const exceptions = output.match(/ExceptionsList\s*:\s*<array>\s*\{([^}]*)\}/)?.[1] || '';
  return {
    url: proxyUrl(`${isIPv6(host) ? `[${host}]` : host}:${port}`),
    noProxy: [...exceptions.matchAll(/^\s*\d+\s*:\s*(\S+)/gm)].map(match => match[1]).join(','),
  };
}

export function windowsProxy(output) {
  const fields = new Map([...output.matchAll(/^\s*(\w+)\s+REG_\w+[^\S\r\n]+([^\r\n]+)$/gm)]
    .map(([, key, value]) => [key.toLowerCase(), value.trim()]));
  if (Number(fields.get('proxyenable')) !== 1) return;
  const server = fields.get('proxyserver') || '';
  const https = server.includes('=') ? server.match(/(?:^|;)\s*https\s*=\s*([^;]+)/i)?.[1].trim() : server;
  return { url:proxyUrl(https), noProxy:(fields.get('proxyoverride') || '').replaceAll(';', ',') };
}

async function systemProxy(signal) {
  const options = { signal, timeout:1500, windowsHide:true };
  let configured;
  try {
    if (process.platform === 'darwin') {
      configured = macProxy((await run('/usr/sbin/scutil', ['--proxy'], options)).stdout);
    } else if (process.platform === 'win32') {
      const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
      configured = windowsProxy((await run('reg.exe', ['query', key], options)).stdout);
    }
  } catch { signal?.throwIfAborted(); }
  const env = process.env;
  const url = configured?.url || proxyUrl(env.https_proxy ?? env.HTTPS_PROXY ?? env.http_proxy ?? env.HTTP_PROXY);
  if (url) return { url, noProxy:[configured?.noProxy, env.no_proxy ?? env.NO_PROXY].filter(Boolean).join(',') };
}

function connectionFailed(error) {
  return error?.name === 'TimeoutError' || connectionErrors.has(error?.code) ||
    error?.errors?.some(connectionFailed) || (error?.cause && connectionFailed(error.cause));
}

export function createBilibiliFetch({ request = fetch, proxySettings = systemProxy } = {}) {
  let proxy, dispatcher;
  return async (target, options = {}) => {
    const destination = new URL(target);
    // Resolve only a single public share redirect. Never forward session headers.
    const share = destination.hostname === 'b23.tv' && /^\/[a-z0-9_-]+$/i.test(destination.pathname);
    if (destination.protocol !== 'https:' || destination.username || destination.password || destination.port ||
        (!share && !/(^|\.)(bilibili\.com|hdslb\.com)$/.test(destination.hostname))) throw Error('无效的 B 站请求地址');
    const { signal, ...init } = options;
    const attempt = agent => {
      const timeout = AbortSignal.timeout(8000);
      return request(destination, { ...(share ? {redirect:'manual',headers:{'User-Agent':'Mozilla/5.0'}} : {...init,redirect:'error'}), dispatcher:agent,
        signal:signal ? AbortSignal.any([signal, timeout]) : timeout });
    };
    try { return await attempt(direct); }
    catch (error) {
      signal?.throwIfAborted();
      if (!connectionFailed(error)) throw error;
      const settings = await proxySettings(signal);
      if (!settings?.url) throw error;
      if (!proxy || proxy.url !== settings.url || proxy.noProxy !== settings.noProxy) {
        const previous = dispatcher;
        dispatcher = new EnvHttpProxyAgent({ httpProxy:'', httpsProxy:settings.url, noProxy:settings.noProxy || '' });
        proxy = settings;
        if (previous) void previous.close().catch(() => {});
      }
      return attempt(dispatcher);
    }
  };
}

export const fetchBilibili = createBilibiliFetch();
