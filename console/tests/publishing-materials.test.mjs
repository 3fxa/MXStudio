import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAgentApi } from '../scripts/agent-api.mjs';
import { digest } from '../scripts/agent-store.mjs';
import { publishingMaterials } from '../scripts/publishing-materials.mjs';
import { workflow } from '../public/production-workflow.mjs';
import { renderMedia } from '../scripts/motion-render.mjs';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const title = '为什么缓存可以减少重复计算？';
const paragraphs = '先看一个例子。\n\n缓存可以让后续处理复用已经计算过的结果。';
const topics = '#缓存 #计算机入门';
const copy = `# 小红书发布文案\n\n## 标题（主选）\n\n${title}\n\n## 备选标题\n\n- 换个标题\n\n## 正文\n\n${paragraphs}\n\n## 话题标签\n\n${topics}\n`;
const coverBytes = Buffer.from('fixture: cover');
const videoBytes = Buffer.from('fixture: new video');

async function harness(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-publishing-materials-'));
  const opened = [];
  const uiToken = 'publishing-materials-test';
  const api = createAgentApi({
    root, repositoryRoot, uiToken,
    revealFile: async file => {
      opened.push({ file, bytes: fs.readFileSync(file) });
    },
    runnerFactory: () => ({
      id:'host', jobs:new Map(), async close() {},
      launch() { assert.fail('Viewing or revealing delivery should not run the agent'); },
    }),
  });
  const server = http.createServer((req, res) => void api.handle(req, res, new URL(req.url, 'http://localhost')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await api.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive:true, force:true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const { store } = api;

  function addSnapshot(task, files) {
    // Store synthetic delivery bytes in the same layout as a validated export.
    const candidate_id = randomUUID();
    const directory = path.join(store.directory(task.task_id), 'candidates', candidate_id);
    fs.mkdirSync(directory, { recursive:true });
    const artifacts = Object.entries(files).map(([filename, bytes]) => {
      const sha256 = digest(bytes);
      fs.writeFileSync(path.join(directory, sha256), bytes);
      return { path:filename, sha256 };
    });
    const candidate = { candidate_id, stage:9, revision:task.revision, choices:[], artifacts };
    candidate.sha256 = digest(JSON.stringify(candidate));
    task.candidates.push(candidate);
    return candidate;
  }

  function delivery({ markdown = copy, platforms = ['xhs'] } = {}) {
    const task = store.create({ request:'测试发布材料', platforms, formats:['portrait_3_4'] });
    task.stage = 9;
    task.status = 'waiting';
    const previous = addSnapshot(task, { 'video-portrait_3_4.mp4':'fixture: previous video' });
    const candidate = addSnapshot(task, {
      'MXStudio.zip':'fixture: archived delivery',
      'copy-xhs.md':markdown,
      'video-portrait_3_4.mp4':videoBytes,
      'cover.png':coverBytes,
      'narration.md':'fixture: internal narration',
    });
    task.candidate = candidate;
    store.write(task);
    return { task, candidate, previous };
  }

  const request = (task, action, body, token = uiToken) => fetch(`${origin}/api/tasks/${task.task_id}/${action}`, {
    method:body === undefined ? 'GET' : 'POST',
    headers:{ 'X-Workbench-Token':token, ...(body !== undefined && { 'Content-Type':'application/json' }) },
    ...(body !== undefined && { body:JSON.stringify(body) }),
  });
  return { delivery, opened, request, store };
}

test('publishing materials expose current copy and reveal the real filenames before and after confirmation', async t => {
  const { delivery, opened, request, store } = await harness(t);
  const { task, candidate } = delivery();
  const materialsPath = `publishing-materials/${candidate.candidate_id}`;
  const response = await request(task, materialsPath);
  assert.equal(response.status, 200);
  const materials = await response.json();
  assert.equal(materials.title, title);
  assert.equal(materials.content, `${paragraphs}\n\n${topics}`);
  assert.equal(materials.cover.path, 'cover.png');
  assert.equal(materials.cover.sha256, digest(coverBytes));
  assert.equal(materials.video.path, 'video-portrait_3_4.mp4');
  assert.equal(materials.video.sha256, digest(videoBytes));
  assert.deepEqual(opened, []);

  const cover = await request(task, 'reveal-artifact', { candidate_id:candidate.candidate_id, sha256:materials.cover.sha256 });
  assert.equal(cover.status, 200);
  assert.equal((await cover.json()).opened, true);
  assert.equal(store.get(task.task_id).status, 'waiting');
  const approval = { candidate_id:candidate.candidate_id, sha256:candidate.sha256 };
  assert.equal((await request(task, 'approve', approval)).status, 200);
  assert.equal(store.get(task.task_id).status, 'complete');
  assert.equal((await request(task, materialsPath)).status, 200);
  const video = await request(task, 'reveal-artifact', { candidate_id:candidate.candidate_id, sha256:materials.video.sha256 });
  assert.equal(video.status, 200);
  assert.equal((await video.json()).opened, true);

  assert.deepEqual(opened.map(item => path.basename(item.file)), [materials.cover.path, materials.video.path]);
  assert.deepEqual(opened.map(item => item.bytes), [coverBytes, videoBytes]);
  for (const { file } of opened) {
    const relative = path.relative(store.directory(task.task_id), file);
    assert.ok(!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..');
  }

  const download = await request(task, `artifacts/${candidate.candidate_id}/${materials.video.sha256}`);
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /video-portrait_3_4\.mp4/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), videoBytes);
});

test('manual file reveal rejects unauthenticated, stale and non-media requests', async t => {
  const { delivery, opened, request } = await harness(t);
  const { task, candidate, previous } = delivery();
  const currentVideo = { candidate_id:candidate.candidate_id, sha256:digest(videoBytes) };
  assert.equal((await request(task, `publishing-materials/${candidate.candidate_id}`, undefined, 'wrong')).status, 401);
  assert.equal((await request(task, 'reveal-artifact', currentVideo, 'wrong')).status, 401);

  const otherPlatform = delivery({ platforms:['bili'] });
  for (const [owner, action, body] of [
    [task, `publishing-materials/${previous.candidate_id}`],
    [task, 'reveal-artifact', { candidate_id:previous.candidate_id, sha256:previous.artifacts[0].sha256 }],
    [task, 'reveal-artifact', { candidate_id:candidate.candidate_id, sha256:digest(copy) }],
    [task, 'reveal-artifact', { ...currentVideo, sha256:'../../task.json' }],
    [otherPlatform.task, `publishing-materials/${otherPlatform.candidate.candidate_id}`],
    [task, 'xhs-publish', currentVideo],
  ]) {
    const response = await request(owner, action, body);
    assert.ok(response.status >= 400 && response.status < 500, `Unexpected status ${response.status}`);
  }
  assert.deepEqual(opened, []);
});

test('legacy unstructured copy is returned for manual use', async t => {
  const { delivery, request } = await harness(t);
  const markdown = '一份旧版写法的发布文案。\n\n没有把标题和正文拆成各自的段落。';
  const { task, candidate } = delivery({ markdown });
  const response = await request(task, `publishing-materials/${candidate.candidate_id}`);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.raw_copy, markdown);
  assert.equal(result.title, '');
});

test('manual progression serves the Stage 10 accepted materials without an approval record', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-manual-publishing-'));
  t.after(() => fs.rmSync(directory, {recursive:true, force:true}));
  const video = {candidate_id:randomUUID(), stage:9, sha256:'video'};
  const materials = {candidate_id:randomUUID(), stage:10, sha256:'materials', artifacts:[
    {path:'copy-xhs.md', sha256:digest(copy)},
    {path:'video-portrait_3_4.mp4', sha256:digest(videoBytes)},
    {path:'cover.png', sha256:digest(coverBytes)},
  ]};
  const files = path.join(directory, 'candidates', materials.candidate_id);
  fs.mkdirSync(files, {recursive:true});
  fs.writeFileSync(path.join(files, digest(copy)), copy);
  const task = {workflow, stage:10, status:'complete',
    plan:{progression:'manual', goal:'publishing_materials', steps:[7,8,9,10]},
    decisions:[], accepted:[video, materials], candidates:[video, materials], platforms:['xhs'], formats:['portrait_3_4']};
  const result = publishingMaterials(task, directory, materials.candidate_id);
  assert.equal(result.title, title);
  assert.equal(result.video.sha256, digest(videoBytes));
  assert.throws(() => publishingMaterials(task, directory, video.candidate_id), /版本已更新/);
});

test('manual publishing keeps the original video bytes and renders a cover from the selected preview', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-publishing-render-'));
  t.after(() => fs.rmSync(directory, {recursive:true, force:true}));
  const preview = {stage:8, candidate_id:randomUUID(), preview_run:randomUUID(), motion_revisions:{square:'1000-0123abcd'}};
  const project = path.join(directory, 'preview', preview.preview_run, 'square', '.showreel-progress', 'revisions',
    preview.motion_revisions.square, 'project');
  fs.mkdirSync(project, {recursive:true});
  fs.writeFileSync(path.join(project, 'editor.json'), JSON.stringify({size:'96x96', fps:4, duration:1}));
  fs.writeFileSync(path.join(project, 'index.html'),
    '<!doctype html><body style="margin:0;background:#432890"><script>window.DUR=1;window.READY=true;window.render=()=>{};</script>');
  const video = {stage:9, candidate_id:randomUUID(), preview_run:preview.preview_run, sha256:'exported',
    artifacts:[{path:'video-square.mp4', sha256:digest(videoBytes)}]};
  const frozen = path.join(directory, 'candidates', video.candidate_id, video.artifacts[0].sha256);
  fs.mkdirSync(path.dirname(frozen), {recursive:true});
  fs.writeFileSync(frozen, videoBytes);
  const task = {workflow, stage:10, status:'running', run_id:randomUUID(), formats:['square'],
    plan:{progression:'manual', goal:'publishing_materials', steps:[7,8,9,10]}, candidates:[video], decisions:[], accepted:[video]};
  const events = [];
  const output = await renderMedia({task, directory, approved:preview, report:message => events.push(message)});
  assert.deepEqual(output.outputs.map(file => file.path), ['video-square.mp4', 'cover.png']);
  assert.equal(output.outputs[0].file, frozen);
  assert.deepEqual(fs.readFileSync(output.outputs[0].file), videoBytes);
  assert.equal(fs.readFileSync(output.outputs[1].file).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual(events, ['正在读取已导出的视频', '正在生成封面']);
});
