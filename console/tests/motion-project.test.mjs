import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readMotionPlan, createMotionProject, createSceneEditor} from '../scripts/motion-project.mjs';
import {createEditorServer} from '../../vendor/skills/motion-showreel/scripts/editor.mjs';
import {loadChromium, launch} from '../../vendor/skills/motion-showreel/scripts/lib/browser.mjs';

function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-scene-'));
  t.after(() => { assert.equal(path.dirname(folder), os.tmpdir()); fs.rmSync(folder, {recursive:true, force:true}); });
  const plan = {schema_version:2, engine:'mx-studio', width:360, height:480, fps:12,
    scene:'scene.js', assets:[], shots:[{name:'输入', seconds:1, captions:[]}, {name:'变换', seconds:1, captions:[[0,1,'连续时间轴']]}]};
  fs.writeFileSync(path.join(folder, 'scene.js'), `export function createScene({ctx,width,height,headLibrary}) {
    window.isolated=false;try{parent.document.body}catch{window.isolated=true}
    window.expressions=headLibrary.expressionIds.length;
    return {render(t){window.sceneTime=t;ctx.clearRect(0,0,width,height);ctx.fillStyle='white';ctx.fillRect(0,0,width,height);ctx.fillStyle='purple';ctx.fillRect(20+t*60,80,30,40);headLibrary.draw(ctx,'approval',{x:180,y:270,size:75});}};
  }`);
  return {folder, plan};
}

test('new production accepts only scene manifests and submitted dependency snapshots', t => {
  const {folder, plan} = fixture(t);
  const file = path.join(folder, 'portrait_3_4.json');
  const read = value => { fs.writeFileSync(file, JSON.stringify(value)); return readMotionPlan(folder, 'portrait_3_4', 'portrait_3_4.json', ['scene.js']); };
  assert.equal(read(plan).engine, 'mx-studio');
  assert.throws(() => read({...plan, engine:undefined}), /旧 SVG/);
  assert.throws(() => read({...plan, shots:[{...plan.shots[0], layers:[]}]}), /连续动画/);
  assert.throws(() => read({...plan, assets:['missing.js']}), /同时提交/);
  assert.throws(() => read({...plan, scene:'../escape.js'}), /相对资源/);
  assert.throws(() => read({...plan, width:368}), /画幅/);
  assert.throws(() => read({...plan, shots:[{...plan.shots[0], captions:[[0,2,'越界']]}]}), /字幕/);
});

test('scene preview freezes assets, preserves the global clock and isolates the editor', async t => {
  const {folder, plan} = fixture(t), project = path.join(folder, 'project');
  // An authored timeline stays under assets; the Node editor must never import it.
  plan.assets = ['timeline.js'];
  fs.writeFileSync(path.join(folder, 'timeline.js'), "throw Error('must not execute in Node');");
  createMotionProject(project, folder, plan, {start:1, shots:[plan.shots[1]]});
  fs.writeFileSync(path.join(folder, 'scene.js'), 'throw Error("mutable draft changed")');
  const app = await createSceneEditor(createEditorServer, project, {allowExport:false, readOnly:true});
  t.after(() => app.close());
  const chromium = await loadChromium(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')), browser = await launch(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:360,height:480}});
  await page.goto(app.url);
  assert.equal(await page.locator('.topbar .brand').count(), 0);
  assert.equal(await page.getByRole('button', {name:'播放'}).count(), 1);
  assert.equal(await page.locator('.timeline-toolbar').isVisible(), false);
  assert.equal(await page.getByRole('region', {name:'时间线'}).isVisible(), true);
  await page.goto(new URL('/project/index.html', app.url).href);
  await page.waitForFunction(() => window.READY || window.MOTION_ERROR, {timeout:15000});
  assert.equal(await page.evaluate(() => window.MOTION_ERROR), undefined);
  const scene = page.frames().find(f => f.parentFrame());
  assert.equal(await scene.evaluate(() => window.isolated), true);
  assert.ok(await scene.evaluate(() => window.expressions) >= 12);
  assert.equal(await scene.evaluate(() => window.sceneTime), 1);
  await page.evaluate(() => window.render(0.5));
  assert.equal(await scene.evaluate(() => window.sceneTime), 1.5);
  const image = await page.screenshot();
  await page.evaluate(() => window.render(0));
  await page.evaluate(() => window.render(0.5));
  assert.deepEqual(await page.screenshot(), image);
  assert.equal(await scene.evaluate(async () => {try {await fetch('/api/project');return 'allowed';}catch{return 'blocked';}}), 'blocked');
  assert.equal((await fetch(new URL('/api/project', app.url), {headers:{Origin:'null'}})).status, 403);
  assert.equal(await scene.evaluate(async () => {try {await fetch('https://example.invalid/scene');return 'allowed';}catch{return 'blocked';}}), 'blocked');
  // Subtitle pixels are drawn by the host overlay, above authored graphics.
  assert.ok(await scene.evaluate(() => document.querySelector('#captions').getContext('2d').getImageData(0,430,360,50).data.some((v,i)=>i%4===3&&v>0)));
});
