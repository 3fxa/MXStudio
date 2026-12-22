window.READY = false;
const frame = document.querySelector('iframe'), pending = new Map();
const caption = document.querySelector('#caption');
let serial = 0;
let startupTimer;
const fail = message => {
  if (window.MOTION_ERROR) return;
  window.MOTION_ERROR = String(message).slice(0, 500);
  clearTimeout(startupTimer);
  for (const {reject, timer} of pending.values()) { clearTimeout(timer); reject(Error(window.MOTION_ERROR)); }
  pending.clear();
};
const response = await fetch('./scene.json').catch(error => fail(error.message));
if (!response?.ok) fail('无法读取场景清单');
const plan = await response?.json().catch(error => fail(error.message));
if (!plan) throw Error(window.MOTION_ERROR);
window.DUR = plan.preview_duration;
let offset = 0;
const cues = plan.shots.flatMap(shot => {
  const list = shot.captions.map(([start, end, text]) => [start + offset, end + offset, text]);
  offset += shot.seconds;
  return list;
});
function showCaption(time) {
  const t = time + plan.start;
  const text = cues.find(([start, end]) => t >= start && t < end)?.[2] ?? '';
  setCaption(text);
}
function setCaption(text) {
  if (caption.textContent === text) return;
  caption.textContent = text;
  caption.hidden = !text;
  if (!text) return;
  const available = document.body.clientHeight * .095;
  caption.style.removeProperty('--caption-scale');
  for (const scale of [.9, .8, .7]) {
    if (caption.getBoundingClientRect().height <= available) break;
    caption.style.setProperty('--caption-scale', scale);
  }
}
// Measure every caption with the same font, CSS and scaling as playback. A
// short line near a cut can fall between all of the sampled review frames.
window.verifyCaptions = () => {
  const height = document.body.clientHeight;
  try {
    for (const [start, end, text] of cues) {
      if (end <= plan.start || start >= plan.start + window.DUR) continue;
      setCaption(text);
      const box = caption.getBoundingClientRect();
      if (box.top < height * .88 - 1 || box.bottom > height || caption.scrollWidth > caption.clientWidth + 1)
        throw Error('字幕超出安全区，请在 ' + start.toFixed(2) + ' 秒处分句：' + text.slice(0, 32));
    }
  } finally { showCaption(0); }
};
window.addEventListener('message', event => {
  if (event.source !== frame.contentWindow) return;
  const {type, id, error} = event.data || {};
  if (type === 'ready' && !window.MOTION_ERROR) {
    clearTimeout(startupTimer);
    showCaption(0);
    window.READY = true;
  }
  if (type === 'error') fail(error || '场景加载失败');
  if (type === 'rendered' && pending.has(id)) {
    const job = pending.get(id); clearTimeout(job.timer); pending.delete(id);
    showCaption(job.time);
    job.resolve();
  }
});
window.render = t => new Promise((resolve, reject) => {
  if (window.MOTION_ERROR) return reject(Error(window.MOTION_ERROR));
  const id = ++serial;
  const time = Math.max(0, Math.min(Number(t) || 0, window.DUR));
  const timer = setTimeout(() => { pending.delete(id); reject(Error('场景单帧渲染超时')); }, 15000);
  pending.set(id, {resolve, reject, timer, time});
  frame.contentWindow.postMessage({type:'render', id, time}, '*');
});
// Relative imports/assets remain within this published snapshot. The frame has
// an opaque origin and cannot inspect the editor, its token or the workbench.
const base = new URL('.', location.href).href;
const escape = s => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
const policy = `default-src 'none'; script-src ${base}; connect-src ${base}; img-src ${base} data:; font-src ${base}; style-src 'unsafe-inline'; base-uri ${base}; form-action 'none'`;
startupTimer = setTimeout(() => fail('场景未在60秒内就绪，请检查 scene.js 与依赖'), 60000);
try {
  const fonts = await document.fonts.load('600 16px "MXStudio Captions"');
  if (!fonts.length) throw Error('未找到字幕字体');
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escape(policy)}"><base href="${escape(base)}"><style>@font-face{font-family:Xixi;src:url(assets/mxstudio-captions.woff2) format("woff2");font-weight:600}html,body{margin:0;width:100%;height:100%;overflow:hidden}canvas{position:absolute;inset:0;width:100%;height:100%}</style><canvas id="scene"></canvas><script type="module" src="runtime.js"></script>`;
} catch {
  fail('字幕字体加载失败，请检查思源黑体资源');
}
