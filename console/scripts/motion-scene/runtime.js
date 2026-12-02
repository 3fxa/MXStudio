import {createHeadLibrary} from './assets/xixi/library.js';
const send = data => parent.postMessage(data, '*');
const onError = e => send({type:'error', error:String(e?.message || e).slice(0, 500)});
window.addEventListener('error', e => onError(e.error || e.message));
window.addEventListener('unhandledrejection', e => onError(e.reason));
try {
  const plan = await (await fetch('./scene.json')).json();
  const canvas = document.querySelector('#scene'), captions = document.querySelector('#captions');
  for (const c of [canvas, captions]) { c.width = plan.width; c.height = plan.height; }
  await document.fonts.load('28px Xixi');
  const headLibrary = await createHeadLibrary();
  const duration = plan.shots.reduce((t, s) => t + s.seconds, 0);
  const module = await import(new URL('./assets/content/' + plan.scene, document.baseURI));
  if (typeof module.createScene !== 'function') throw Error('scene.js 须导出 createScene');
  const scene = await module.createScene({canvas, ctx:canvas.getContext('2d'), width:plan.width,
    height:plan.height, duration, headLibrary, plan});
  if (typeof scene?.render !== 'function') throw Error('createScene 须返回 render(t)');
  let offset = 0;
  const cues = plan.shots.flatMap(s => {
    const list = s.captions.map(([a, b, text]) => [a + offset, b + offset, text]); offset += s.seconds; return list;
  });
  const ctx = captions.getContext('2d');
  async function render(time) {
    const t = time + plan.start;
    await scene.render(t);
    ctx.clearRect(0, 0, plan.width, plan.height);
    const cue = cues.find(([a, b]) => t >= a && t < b);
    if (!cue) return;
    const size = Math.max(12, Math.round(Math.min(plan.width, plan.height) * 0.039));
    ctx.font = `700 ${size}px Xixi,"Microsoft YaHei",sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#16131c';
    const lines = [];
    for (const paragraph of cue[2].split('\n')) {
      let line = '';
      for (const ch of paragraph) {
        if (line && ctx.measureText(line + ch).width > plan.width * 0.9) { lines.push(line); line = ''; }
        line += ch;
      }
      lines.push(line);
    }
    if (lines.length > 2) throw Error('字幕超过两行，请按实际语音细分字幕');
    const bottom = plan.height * 0.948, leading = size * 1.43;
    lines.forEach((text, i) => ctx.fillText(text, plan.width / 2, bottom - (lines.length - 1 - i) * leading));
  }
  let queue = Promise.resolve();
  window.addEventListener('message', event => {
    if (event.source !== parent || event.data?.type !== 'render') return;
    const {id, time} = event.data;
    queue = queue.then(() => render(time)).then(() => send({type:'rendered', id})).catch(onError);
  });
  await render(0);
  send({type:'ready'});
} catch (error) { onError(error); }
