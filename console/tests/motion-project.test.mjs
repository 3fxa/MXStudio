import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { unzipSync } from 'fflate';
import { digest } from '../scripts/agent-store.mjs';
import { workflow } from '../public/production-workflow.mjs';
import { renderMedia } from '../scripts/motion-render.mjs';
import { SceneRenderer } from '../scripts/scene-renderer.mjs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readMotionPlan, createMotionProject, createSceneEditor, adaptWorkbenchEditor} from '../scripts/motion-project.mjs';
import {createEditorServer} from '../../vendor/motion-showreel/scripts/editor.mjs';
import {loadChromium, launch} from '../../vendor/motion-showreel/scripts/lib/browser.mjs';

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

test('three-shot review checks distinct clips, user-selected audio and per-shot previews', async t => {
  const {folder, plan} = fixture(t);
  const format = 'portrait_3_4', manifest = 'motion/lesson/' + format + '.json';
  const task = {stage:6, run_id:randomUUID(), video_flow:'mx-studio-key-shots', formats:[format],
    plan:{audio_mode:'silent', review_points:['short_preview', 'final_preview']}};
  const runDir = path.join(folder, 'runs', task.run_id);
  fs.mkdirSync(runDir, {recursive:true});
  fs.mkdirSync(path.dirname(path.join(folder, manifest)), {recursive:true});
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify({artifacts:[manifest, plan.scene]}));
  const submit = () => {
    fs.writeFileSync(path.join(folder, manifest), JSON.stringify(plan));
    return renderMedia({task, workspace:folder, directory:folder, report(){}});
  };
  // Exercise preview publication without launching Chromium.
  t.mock.method(SceneRenderer.prototype, 'validate', async (snapshot, {duration}) => {
    const {start} = JSON.parse(fs.readFileSync(path.join(snapshot, 'scene.json')));
    return [0, duration / 2, duration * .95].map(time => ({t:time, image:Buffer.from(String(time + start))}));
  });
  await assert.rejects(submit(), /三个名称不同/);
  plan.shots.push({name:' 输入 ', seconds:1, captions:[]});
  await assert.rejects(submit(), /三个名称不同/);
  plan.shots[2].name = '输出';
  task.plan.audio_mode = 'generate';
  await assert.rejects(submit(), /绑定已对齐的配音/);
  task.plan.audio_mode = 'silent';
  const result = await submit();
  const published = path.join(folder,'preview',task.run_id,format,'.showreel-progress/status.json');
  const status = JSON.parse(fs.readFileSync(published));
  assert.deepEqual(status.shots.map(item => [item.id, item.name]), [['s1','输入'], ['s2','变换'], ['s3','输出']]);
  assert.equal(status.preview.id, result.revisions[format]);
  assert.deepEqual(result.review_frames.map(f => f.time_seconds), [.5,.95,1.5,1.95,2.5,2.95]);
  assert.equal(result.review_report.formats[0].shots, 3);
  assert.equal(result.review_report.formats[0].audio, false);
  assert.equal(result.review_report.formats[0].captions, 1);
  assert.deepEqual(result.review_report.formats[0].warnings, []);
});

test('full film provides verified frames, retains its review and exports the selected narration revision', async t => {
  const {folder, plan} = fixture(t);
  const format = 'portrait_3_4', manifest = 'motion/lesson/' + format + '.json';
  const task = {stage:7, workflow, decisions:[], candidates:[], run_id:randomUUID(), video_flow:'mx-studio-key-shots', formats:[format],
    plan:{goal:'video', audio_mode:'silent', review_points:['short_preview', 'final_preview']}};
  const runDir = path.join(folder, 'runs', task.run_id);
  fs.mkdirSync(runDir, {recursive:true});
  fs.mkdirSync(path.dirname(path.join(folder, manifest)), {recursive:true});
  fs.writeFileSync(path.join(folder, manifest), JSON.stringify(plan));
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify({artifacts:[manifest, plan.scene]}));
  t.mock.method(SceneRenderer.prototype, 'validate', async (snapshot, {duration}) =>
    [{t:duration / 2, image:Buffer.from('verified image')}]);
  const input = {task, workspace:folder, directory:folder, report(){}};
  const film = await renderMedia(input);
  assert.deepEqual(film.review_frames.map(item => item.time_seconds), [.5, 1.5]);
  for (const frame of film.review_frames)
    assert.equal(fs.readFileSync(path.join(folder, frame.path), 'utf8'), 'verified image');
  assert.equal(film.review_report.formats[0].warnings.length, 2);
  task.stage = 8;
  task.run_id = randomUUID();
  const review = await renderMedia({...input, approved:{preview_run:film.previewRun,
    motion_revisions:film.revisions, review_report:film.review_report}});
  assert.equal(review.previewRun, film.previewRun);
  assert.notEqual(review.revisions[format], film.revisions[format]);
  assert.deepEqual(review.review_report.formats[0].checks, [...film.review_report.formats[0].checks, '审片预览复验']);

  const selected = {candidate_id:randomUUID(), stage:7, run_id:film.previewRun, sha256:digest('selected')};
  const script = Buffer.from('修订后的成片口播稿。');
  const draft = {path:'motion/' + film.previewRun + '/narration.md', sha256:digest(script)};
  const snapshot = path.join(folder, 'candidates', selected.candidate_id);
  fs.mkdirSync(snapshot, {recursive:true});
  fs.writeFileSync(path.join(snapshot, draft.sha256), script);
  task.candidates = [{...selected, artifacts:[draft]}];
  task.decisions = [];
  task.accepted = [selected];
  task.artifacts = [{type:'narration', stage:7, state:'current', candidate_id:selected.candidate_id, sha256:draft.sha256}];
  task.stage = 9;
  task.run_id = randomUUID();
  t.mock.method(SceneRenderer.prototype, 'video', async (project, config, output) => fs.writeFileSync(output, 'test'));
  const delivery = await renderMedia({...input, approved:{preview_run:review.previewRun, motion_revisions:review.revisions}});
  const archive = unzipSync(fs.readFileSync(delivery.outputs.find(file => file.path === 'MXStudio-project.zip').file));
  assert.deepEqual(Buffer.from(archive['narration.md']), script);
  assert.deepEqual(Buffer.from(archive['source/' + draft.path]), script);
  assert.ok(archive['preview/' + format + '/scene.json']);
});

test('draft frames use the real scene renderer before artifact submission', t => {
  const {folder, plan} = fixture(t);
  const manifest = 'portrait_3_4.json';
  fs.writeFileSync(path.join(folder, manifest), JSON.stringify(plan));
  const script = fileURLToPath(new URL('../scripts/render-draft-frames.mjs', import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [script, 'portrait_3_4', manifest, '0.25', '1.5'], {cwd:folder, encoding:'utf8'}));
  assert.deepEqual(result.frames.map(frame => frame.time_seconds), [0.25,1.5]);
  const [first, second] = result.frames.map(frame => fs.readFileSync(path.join(folder, frame.path)));
  assert.equal(first.subarray(1,4).toString(), 'PNG');
  assert.equal(second.subarray(1,4).toString(), 'PNG');
  assert.notDeepEqual(first, second);
  assert.equal(fs.existsSync(path.join(folder, path.dirname(result.frames[0].path), 'project')), false);
});

test('scene preview freezes assets, preserves the global clock and isolates the editor', async t => {
  const {folder, plan} = fixture(t), project = path.join(folder, 'project');
  const longCaption = '共享内存是线程块内的工作台，Global Memory 是容量更大的远处仓库。'.repeat(3);
  plan.shots[1].captions = [[0,.75,'连续时间轴'], [.75,.95,longCaption]];
  // An authored timeline stays under assets; the Node editor must never import it.
  plan.assets = ['timeline.js'];
  fs.writeFileSync(path.join(folder, 'timeline.js'), "throw Error('must not execute in Node');");
  createMotionProject(project, folder, plan, {start:1, shots:[plan.shots[1]]});
  // Previously published v2 projects receive the repaired player without altering scene files.
  fs.unlinkSync(path.join(project, 'assets/mxstudio-captions.woff2'));
  fs.writeFileSync(path.join(project, 'index.html'), '<p>旧预览</p>');
  fs.writeFileSync(path.join(folder, 'scene.js'), 'throw Error("mutable draft changed")');
  const app = await createSceneEditor(createEditorServer, project, {allowExport:false, readOnly:true});
  t.after(() => app.close());
  const chromium = await loadChromium(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')), browser = await launch(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:360,height:480}});
  await page.goto(app.url);
  await page.waitForFunction(() => window.__showreelEditor?.ready);
  const api = await (await fetch(new URL('/api/project', app.url))).json();
  for (const [endpoint,payload] of [['session',api.session],['jobs',{type:'mix',session:api.session}]]) {
    const result = await fetch(new URL('/api/' + endpoint, app.url), {method:'POST',
      headers:{'Content-Type':'application/json', 'X-Showreel-Token':api.token}, body:JSON.stringify(payload)});
    assert.equal(result.status, 403);
  }
  assert.equal(await page.locator('.topbar .brand').count(), 0);
  assert.equal(await page.getByRole('button', {name:'播放'}).count(), 1);
  assert.equal(await page.locator('.timeline-toolbar').isVisible(), false);
  for (const id of ['toggle-inspector', 'save', 'export', 'save-status']) {
    assert.equal(await page.locator('#' + id).isVisible(), false);
  }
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
  const caption = page.locator('#caption');
  assert.equal(await caption.textContent(), '连续时间轴');
  assert.equal(await caption.evaluate(el => [...document.fonts].some(font => font.family.includes('MXStudio Captions') &&
    font.status === 'loaded') && getComputedStyle(el).fontFamily.includes('MXStudio Captions')), true);
  await page.evaluate(() => window.render(0.8));
  assert.equal(await caption.textContent(), longCaption);
  const bounds = await caption.boundingBox();
  assert.ok(bounds.y > 0 && bounds.height > 25 && bounds.y + bounds.height < 480);
  await page.evaluate(() => window.verifyCaptions());
  const oversized = await page.addStyleTag({content:'#caption { min-height:25vh }'});
  await assert.rejects(page.evaluate(() => window.verifyCaptions()), /字幕超出安全区/);
  await oversized.evaluate(el => el.remove());
  await page.evaluate(() => window.render(0.98));
  assert.equal(await caption.isVisible(), false);
});

test('MP4 export preserves narration timing and pads audio through the final video frame', async t => {
  const {folder, plan} = fixture(t), project = path.join(folder, 'audio-project');
  createMotionProject(project, folder, plan);
  const audio = path.join(folder, 'voice.wav'), out = path.join(folder, 'lesson.mp4');
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=16000:duration=0.5',
    '-af','adelay=500','-c:a','pcm_s16le',audio]);
  const renderer = new SceneRenderer();
  t.after(() => renderer.close());
  await renderer.video(project, {size:'360x480', fps:12, duration:2}, out, audio);
  const probe = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_streams','-of','json',out]));
  const video = probe.streams.find(s => s.codec_type === 'video');
  const spoken = probe.streams.find(s => s.codec_type === 'audio');
  assert.equal(video.codec_name, 'h264');
  assert.equal(spoken.codec_name, 'aac');
  assert.equal(Number(video.nb_frames), 24);
  assert.ok(Math.abs(Number(video.duration) - Number(spoken.duration)) < 1 / 12);
  const decodeAudio = file => execFileSync('ffmpeg', ['-v','error','-i',file,'-map','0:a:0','-f','s16le','-ar','16000','pipe:1']);
  const pcm = decodeAudio(out);
  function peakAt(samples, seconds) {
    const offset = Math.round(seconds * 16000) * 2;
    let peak = 0;
    for (let j = offset; j < offset + 1600; j += 2) peak = Math.max(peak, Math.abs(samples.readInt16LE(j)));
    return peak;
  }
  assert.ok(peakAt(pcm,.2) < 50);
  assert.ok(peakAt(pcm,.6) > 1000);
  assert.ok(peakAt(pcm,1.5) < 50);
  const accelerated = path.join(folder, 'lesson-faster.mp4');
  await renderer.video(project, {size:'360x480', fps:12, duration:2}, accelerated, audio, 2);
  const faster = decodeAudio(accelerated);
  assert.ok(peakAt(faster,.1) < 50);
  assert.ok(peakAt(faster,.35) > 1000);
  assert.ok(peakAt(faster,.75) < 50);
});

test('published sample plays and seeks its frozen WAV in the read-only preview', async t => {
  const {folder, plan} = fixture(t);
  const run = randomUUID(), manifest = 'motion/lesson/portrait_3_4.json';
  const stage = {stage:6, run_id:run, video_flow:'mx-studio-short-preview', formats:['portrait_3_4']};
  const runDir = path.join(folder, 'runs', run);
  fs.mkdirSync(runDir, {recursive:true});
  fs.mkdirSync(path.dirname(path.join(folder, manifest)), {recursive:true});
  plan.audio = 'voice.wav';
  const wav = path.join(folder, plan.audio);
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=16000:duration=1',
    '-af','adelay=1000','-c:a','pcm_s16le',wav]);
  fs.writeFileSync(path.join(folder, manifest), JSON.stringify(plan));
  fs.writeFileSync(path.join(runDir,'result.json'), JSON.stringify({artifacts:[manifest,plan.scene,plan.audio]}));
  const {revisions} = await renderMedia({task:stage, workspace:folder, directory:folder, report(){}});
  const previewRoot = path.join(folder, 'preview',run,'portrait_3_4');
  const state = JSON.parse(fs.readFileSync(path.join(previewRoot, '.showreel-progress/status.json'), 'utf8'));
  const volumes = state.shots.map(shot => {
    const file = path.join(previewRoot, shot.preview.directory, 'audio/final.wav');
    const pcm = execFileSync('ffmpeg', ['-v','error','-i',file,'-ac','1','-ar','16000','-f','s16le','pipe:1']);
    assert.equal(pcm.length, 16000 * 2);
    let peak = 0;
    for (let i = 0; i < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
    return peak;
  });
  assert.equal(volumes[0], 0);
  assert.ok(volumes[1] > 1000);
  const preview = path.join(previewRoot,'.showreel-progress','revisions',revisions.portrait_3_4,'project');
  const original = fs.readFileSync(wav);
  fs.unlinkSync(wav);
  let rate = 1;
  const playbackSettings = next => { if (next !== undefined) rate = next; return {rate,editable:true}; };
  const app = await createSceneEditor(createEditorServer, preview, {allowExport:false, readOnly:true, playbackSettings});
  // The workbench wraps the progress server as well as its child editor.
  adaptWorkbenchEditor(app.server, ['/', '/progress'], playbackSettings);
  t.after(() => app.close());
  const chromium = await loadChromium(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const browser = await launch(chromium);
  t.after(() => browser.close());
  const page = await browser.newPage();
  const posts = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.goto(new URL('/progress', app.url).href);
  await page.waitForFunction(() => window.__showreelEditor?.ready);
  const source = await page.evaluate(() => window.__showreelEditor.audio.currentSrc);
  assert.deepEqual(Buffer.from(await (await fetch(source)).arrayBuffer()), original);
  const control = page.getByRole('combobox', {name:'播放和导出倍速'});
  assert.deepEqual(await control.locator('option').allTextContents(), ['1×', '1.2×', '1.5×', '2×']);
  const unauthorized = await fetch(new URL('/api/playback-rate?rate=2',app.url), {method:'POST'});
  assert.equal(unauthorized.status, 403);
  await control.selectOption('1.5');
  await page.waitForFunction(() => window.__showreelEditor.audio.playbackRate === 1.5);
  assert.equal(rate, 1.5);
  await page.reload();
  await page.waitForFunction(() => window.__showreelEditor?.ready);
  assert.equal(await control.inputValue(), '1.5');
  assert.equal(await page.evaluate(() => window.__showreelEditor.audio.playbackRate), 1.5);
  await page.getByRole('button', {name:'播放',exact:true}).click();
  await page.waitForFunction(() => !window.__showreelEditor.audio.paused && window.__showreelEditor.time > .05);
  await page.getByRole('button', {name:'暂停',exact:true}).click();
  assert.ok(await page.evaluate(() => window.__showreelEditor.audio.paused));
  await page.evaluate(() => window.__showreelEditor.seek(1.2));
  assert.ok(Math.abs(await page.evaluate(() => window.__showreelEditor.audio.currentTime) - 1.2) < .05);
  assert.deepEqual(posts.map(url=>new URL(url).pathname), ['/api/playback-rate']);
});
