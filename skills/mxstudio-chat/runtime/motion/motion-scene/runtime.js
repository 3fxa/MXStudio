const send = data => parent.postMessage(data, '*');
const onError = e => send({type:'error', error:String(e?.message || e).slice(0, 500)});
window.addEventListener('error', e => onError(e.error || e.message));
window.addEventListener('unhandledrejection', e => onError(e.reason));
try {
  const plan = await (await fetch('./scene.json')).json();
  const canvas = document.querySelector('#scene');
  canvas.width = plan.width;
  canvas.height = plan.height;
  const {createHeadLibrary} = await import('./assets/xixi/library.js');
  await document.fonts.load('600 28px Xixi');
  const headLibrary = await createHeadLibrary();
  const duration = plan.shots.reduce((t, s) => t + s.seconds, 0);
  const module = await import(new URL('./assets/content/' + plan.scene, document.baseURI));
  if (typeof module.createScene !== 'function') throw Error('scene.js 须导出 createScene');
  const scene = await module.createScene({canvas, ctx:canvas.getContext('2d'), width:plan.width,
    height:plan.height, duration, headLibrary, plan});
  if (typeof scene?.render !== 'function') throw Error('createScene 须返回 render(t)');
  let queue = Promise.resolve();
  window.addEventListener('message', event => {
    if (event.source !== parent || event.data?.type !== 'render') return;
    const {id, time} = event.data;
    queue = queue.then(() => scene.render(time + plan.start)).then(() => send({type:'rendered', id})).catch(onError);
  });
  await scene.render(plan.start);
  send({type:'ready'});
} catch (error) { onError(error); }
