import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';

const passport = 'https://passport.bilibili.com';
const scanPages = new Set([
  passport + '/h5-app/passport/login/scan',
  'https://account.bilibili.com/h5/account-h5/auth/scan-web',
]);
const validCookie = value => typeof value === 'string' && /^[!-~]{1,1500}$/.test(value) && !/[;,]/.test(value);
const pollStates = { 86101: 'waiting', 86090: 'scanned', 86038: 'expired' };

export class BilibiliSession {
  #file;
  #fetch;
  #now;
  #qr;

  constructor(root, { fetch = globalThis.fetch, now = Date.now } = {}) {
    this.#file = path.join(root, 'bilibili-session.json');
    this.#fetch = fetch;
    this.#now = now;
  }

  credential() {
    try {
      const value = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
      if (validCookie(value.sessdata) && value.expires_at > this.#now()) return value;
    } catch { /* No usable saved session. */ }
    return null;
  }

  logout() {
    this.#qr = undefined;
    fs.rmSync(this.#file, { force: true });
  }

  invalidate(credential) {
    if (this.credential()?.sessdata === credential.sessdata) fs.rmSync(this.#file, { force: true });
  }

  async #passport(action, query = '') {
    try {
      const response = await this.#fetch(passport + '/x/passport-login/web/qrcode/' + action + query, {
        redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.bilibili.com/' },
      });
      if (response.ok) {
        const { code, data } = await response.json();
        if (code === 0 && data) return { data, response };
      }
    } catch { /* Keep upstream details and credentials out of the API response. */ }
    throw Error('暂时无法连接 B 站登录服务，请稍后重试。');
  }

  async begin(owner) {
    if (this.credential()) return { state: 'connected' };
    if (this.#qr?.owner === owner && this.#qr.expires > this.#now()) return this.#qr.image;
    const qr = { owner, expires: this.#now() + 175_000, nextPoll: 0, state: 'waiting' };
    qr.image = (async () => {
      const { data } = await this.#passport('generate');
      const url = URL.parse(data.url);
      if (!/^[a-z0-9]{32}$/i.test(data.qrcode_key) || !url || url.username || url.password ||
          !scanPages.has(url.origin + url.pathname) || url.searchParams.get('qrcode_key') !== data.qrcode_key) {
        throw Error('B 站返回了无法使用的登录二维码。');
      }
      qr.key = data.qrcode_key;
      return { state: 'waiting', image: await QRCode.toDataURL(url.href, { width: 224, margin: 4 }) };
    })();
    this.#qr = qr;
    try { return await qr.image; }
    catch (error) {
      if (this.#qr === qr) this.#qr = undefined;
      throw error;
    }
  }

  async poll(owner) {
    if (this.credential()) return { state: 'connected' };
    const qr = this.#qr;
    if (!qr?.key || qr.owner !== owner || qr.expires <= this.#now()) return { state: 'expired' };
    if (qr.polling || qr.nextPoll > this.#now()) return { state: qr.state };
    qr.nextPoll = this.#now() + 2500;
    qr.polling = true;
    try {
      const { data, response } = await this.#passport('poll', '?' + new URLSearchParams({ qrcode_key: qr.key }));
      if (this.#qr !== qr || qr.expires <= this.#now()) return { state: 'expired' };
      if (data.code === 0) {
        const header = response.headers.getSetCookie().find(value => value.startsWith('SESSDATA='));
        const sessdata = header?.slice(9).split(';', 1)[0];
        if (!validCookie(sessdata)) throw Error('B 站已确认扫码，但没有返回可用的登录状态。请重新扫码。');
        const expires = Date.parse(header.match(/;\s*expires=([^;]+)/i)?.[1]);
        const temp = fs.mkdtempSync(this.#file + '-');
        try {
          const file = path.join(temp, 'session.json');
          fs.writeFileSync(file, JSON.stringify({ sessdata, expires_at: Number.isFinite(expires) ? expires : this.#now() + 86_400_000 }), { mode: 0o600 });
          fs.renameSync(file, this.#file);
        } finally { fs.rmSync(temp, { recursive: true, force: true }); }
        this.#qr = undefined;
        return { state: 'connected' };
      }
      qr.state = pollStates[data.code] || 'expired';
      if (qr.state === 'expired') this.#qr = undefined;
      return { state: qr.state };
    } finally { qr.polling = false; }
  }

  cancel(owner) {
    if (this.#qr?.owner === owner) this.#qr = undefined;
  }
}
