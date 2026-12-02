// Run from the repository with the same Hermes configuration as the workbench.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { digest } from '../scripts/agent-store.mjs';

const directory = process.argv[2];
if (!directory) throw Error('用法：node console/acceptance/hermes-live-smoke.mjs <隔离验收目录>');
if (process.env.MXSTUDIO_HERMES_WORKER || (process.env.MXSTUDIO_RUNNER && process.env.MXSTUDIO_RUNNER !== 'hermes')) {
  throw Error('真实验收需要 Hermes 执行器，且不可配置测试 worker。');
}
const root = path.resolve(directory);
fs.mkdirSync(root, {recursive:true, mode:0o700});
const sample = `制作一条 8 秒的中文无声科普动画，只用字幕与画面，画幅 3:4，目标平台小红书。选题需覆盖课程中的不同问题，成片只讲最后确认的一个问题。静帧需要两张；成片两镜各 4 秒，720×960、12fps、配字幕。
以下是为 MXStudio 验收编写的课程原文《网页缓存入门》，无原片时间。
课程第 1 节：浏览器拿到响应，可能在自己的缓存里保存一份。还在新鲜期的本地副本可直接复用，少一次到服务器的往返。
课程第 2 节：过期不等于丢弃。浏览器可以带上原副本的版本标签问服务器。服务器说没改时只返回 304 响应，正文沿用本地副本；变过才发新正文。
课程第 3 节：没有版本标签时，一个备选方案是拿上次修改时间验证。修改时间精度有限，同一秒内多次修改时，内容版本标签能更精确区分版本。
课程第 4 节：刷新与普通访问有时触发不同验证行为，取决于浏览器和请求。不要把一次手动刷新观察到的请求当成正常导航的必经步骤。
课程第 5 节：两个服务器响应虽然对应同一个地址，也可能因为请求语言不同而提供不同正文。服务器可以声明缓存需要按语言区分副本，避免中文读者拿到英文。
课程第 6 节：缓存键通常包含完整请求地址，参数变化可能导致下载第二份几乎一样的文件。静态资源文件名带内容版本号，能在长时间缓存的同时立即切换新版。
课程第 7 节：私人缓存只能给当前用户使用，共享缓存可服务多个用户。个人化页面应该明确限制共享复用，避免把一个人的内容发给下一个人。
课程第 8 节：要求使用前先验证，仍可允许保存副本。要求完全不保存，则不能依靠本地旧正文完成后续复用。两种要求解决的是不同问题。
课程第 9 节：共享缓存返回的副本可能先在缓存里放了一段时间。客户端判断它还能用多久时，需要把已经经过的时间计入。
课程第 10 节：第一次访问缓存是空的，后续访问才可能命中。清空缓存或切换设备后，第一次访问可能再次变慢。在开发者工具可区分从内存、磁盘和网络读取。
课程第 11 节：空间有限时，缓存可能提前淘汰副本。新鲜期表示允许复用多久，副本依然可能因空间不足提早离开缓存。
课程第 12 节：复用的是以前下载的响应，服务端新增内容不会主动改掉浏览器里的副本。可通过重新验证或用新的资源地址请求新版。`;
const launcher = fileURLToPath(new URL('../../.agents/skills/mxstudio/scripts/start.mjs', import.meta.url));
const child = spawn(process.execPath, [launcher, '--port', '0'], {
  env:{...process.env, XIXI_DATA_DIR:path.join(root, 'data')}, stdio:['ignore', 'pipe', 'pipe'],
});
const done = once(child, 'close');
let output = '', errorOutput = '';
child.stdout.setEncoding('utf8').on('data', chunk => { output = (output + chunk).slice(-8000); });
child.stderr.setEncoding('utf8').on('data', chunk => { errorOutput = (errorOutput + chunk).slice(-4000); });
try {
  let endpoint;
  const startup = Date.now() + 45000;
  while (!(endpoint = output.match(/(http:\/\/127\.0\.0\.1:\d+)\/(?:index\.html)?#token=([a-f0-9]{64})/))) {
    assert.ok(child.exitCode === null && Date.now() < startup, errorOutput || '工作台启动失败');
    await delay(100);
  }
  const [, origin, token] = endpoint;
  const headers = {'X-Workbench-Token':token, 'Content-Type':'application/json'};
  async function api(route, body) {
    const response = await fetch(origin + route, {headers, signal:AbortSignal.timeout(45000),
      method:body === undefined ? 'GET' : 'POST', body:body === undefined ? undefined : JSON.stringify(body)});
    const data = await response.json();
    assert.ok(response.ok, route + ' ' + response.status + ' ' + (data.error || ''));
    return data;
  }
  const {providers:[provider], stages} = await api('/api/agent/session');
  assert.equal(provider.id, 'hermes');
  assert.equal(stages, 9);
  const transport = provider.execution.transport;
  console.log('Hermes', provider.version, transport);
  const taskFile = path.join(root, 'task-id');
  let task;
  if (fs.existsSync(taskFile)) {
    ({task} = await api('/api/tasks/' + fs.readFileSync(taskFile, 'utf8')));
  } else {
    ({task} = await api('/api/tasks', {request:sample, platforms:['xhs'], formats:['portrait_3_4']}));
    fs.writeFileSync(taskFile, task.task_id);
  }
  console.log('任务', task.task_id);
  const route = '/api/tasks/' + task.task_id;
  if (['idle', 'failed', 'interrupted', 'cancelled'].includes(task.status)) ({task} = await api(route + '/start', {}));
  while (task.status !== 'complete') {
    const stage = task.stage;
    const deadline = Date.now() + 45 * 60000;
    while (task.status === 'running' && Date.now() < deadline) {
      await delay(700);
      ({task} = await api(route));
    }
    assert.equal(task.status, 'waiting', '第 ' + stage + ' 步：' + (task.error || task.status));
    const candidate = task.candidate;
    const runFile = path.join(root, 'data', 'tasks', task.task_id, 'runs', task.run_id, 'execution.json');
    const execution = JSON.parse(fs.readFileSync(runFile, 'utf8'));
    assert.equal(execution.provider, 'hermes');
    if (transport === 'plugin-runs') assert.equal(execution.transport, transport);
    console.log('第', stage, '步', candidate.summary, candidate.artifacts.map(file => file.path).join(', '));
    if (stage === 2) {
      assert.equal(candidate.choices.length, 10);
      assert.ok(task.events.some(event => event.run_id === task.run_id && /正在盲审/.test(event.message || '')));
    }
    if (stage === 6) assert.ok(candidate.artifacts.filter(file => file.path.endsWith('.png')).length >= 2);
    if ([7, 8].includes(stage)) {
      const {url} = await api(route + '/motion', {format:'portrait_3_4'});
      const response = await fetch(new URL('/api/progress', url), {signal:AbortSignal.timeout(15000)});
      assert.ok(response.ok);
      const {preview} = await response.json();
      assert.equal(preview.id, candidate.motion_revisions.portrait_3_4);
      assert.equal(preview.stage, stage === 7 ? 'scenes' : 'review');
    }
    ({task} = await api(route + '/approve', {candidate_id:candidate.candidate_id, sha256:candidate.sha256,
      choice:candidate.choices[0] || '', note:'隔离课程样例的端到端测试确认'}));
  }
  assert.equal(task.decisions.length, 9);
  const final = task.candidates.find(c => c.candidate_id === task.decisions.at(-1).candidate_id);
  const archive = final.artifacts.find(file => file.path === 'MXStudio.zip');
  assert.ok(archive);
  const download = await fetch(origin + route + '/artifacts/' + final.candidate_id + '/' + archive.sha256, {headers});
  assert.ok(download.ok);
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.equal(digest(bytes), archive.sha256);
  const materials = unzipSync(bytes);
  fs.writeFileSync(path.join(root, 'MXStudio.zip'), bytes);
  for (const name of ['copy-xhs.md', 'narration.md', 'cover.png', 'video-portrait_3_4.mp4']) {
    assert.ok(materials[name]?.length > 0, name);
    assert.equal(digest(materials[name]), final.artifacts.find(file => file.path === name).sha256);
    fs.writeFileSync(path.join(root, name), materials[name]);
  }
  const video = path.join(root, 'video-portrait_3_4.mp4');
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', video]));
  const stream = info.streams.find(item => item.codec_type === 'video');
  assert.equal(stream.codec_name, 'h264');
  assert.deepEqual([stream.width, stream.height], [720, 960]);
  assert.equal(Number(info.format.duration), 8);
  console.log('九步完成', info.format.duration + 's', stream.codec_name, stream.width + '×' + stream.height, 'ZIP', archive.sha256);
} finally {
  child.kill('SIGTERM');
  await done;
}
