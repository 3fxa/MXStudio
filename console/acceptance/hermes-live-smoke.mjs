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
const sample = fs.readFileSync(
  new URL('../../.agents/skills/mxstudio/references/example-course.md', import.meta.url), 'utf8',
).trim();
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
    if (stage === 1) {
      assert.ok(candidate.artifacts.some(file => file.path.endsWith('/course-transcript.md')));
    }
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
  const names = ['copy-xhs.md', 'cover.png', 'video-portrait_3_4.mp4'];
  assert.deepEqual(Object.keys(materials).sort(), [...names].sort());
  for (const name of names) {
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
