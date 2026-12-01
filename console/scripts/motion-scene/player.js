window.READY = false;
const plan = await (await fetch('./scene.json')).json();
window.DUR = plan.preview_duration;
const frame = document.querySelector('iframe'), pending = new Map();
let serial = 0;
const fail = message => {
  if (window.MOTION_ERROR) return;
  window.MOTION_ERROR = String(message).slice(0, 500);
  for (const {reject, timer} of pending.values()) { clearTimeout(timer); reject(Error(window.MOTION_ERROR)); }
  pending.clear();
  // Let the renderer fail immediately instead of waiting three minutes for READY.
  setTimeout(() => { throw Error(window.MOTION_ERROR); }, 0);
};
window.addEventListener('message', event => {
  if (event.source !== frame.contentWindow) return;
  const {type, id, error} = event.data || {};
  if (type === 'ready') window.READY = true;
  if (type === 'error') fail(error || '场景加载失败');
  if (type === 'rendered' && pending.has(id)) {
    const job = pending.get(id); clearTimeout(job.timer); pending.delete(id); job.resolve();
  }
});
window.render = t => new Promise((resolve, reject) => {
  if (window.MOTION_ERROR) return reject(Error(window.MOTION_ERROR));
  const id = ++serial;
  const timer = setTimeout(() => { pending.delete(id); reject(Error('场景单帧渲染超时')); }, 15000);
  pending.set(id, {resolve, reject, timer});
  frame.contentWindow.postMessage({type:'render', id, time: Math.max(0, Math.min(Number(t) || 0, window.DUR))}, '*');
});
// Relative imports/assets remain within this published snapshot. The frame has
// an opaque origin and cannot inspect the editor, its token or the workbench.
const base = new URL('.', location.href).href;
const escape = s => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
const policy = `default-src 'none'; script-src ${base}; connect-src ${base}; img-src ${base} data:; font-src ${base}; style-src 'unsafe-inline'; base-uri ${base}; form-action 'none'`;
frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escape(policy)}"><base href="${escape(base)}"><style>@font-face{font-family:Xixi;src:url(assets/xixi-sans.woff)}html,body{margin:0;width:100%;height:100%;overflow:hidden}canvas{position:absolute;inset:0;width:100%;height:100%}#captions{pointer-events:none;z-index:10}</style><canvas id="scene"></canvas><canvas id="captions"></canvas><script type="module" src="runtime.js"></script>`;
setTimeout(() => { if (!window.READY) fail('场景未在60秒内就绪，请检查 scene.js 与依赖'); }, 60000);
