import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { TaskStore, digest } from '../scripts/agent-store.mjs';
import { workerEnv } from '../scripts/hermes-launch.mjs';
import { HermesRunner, resultSchema } from '../scripts/hermes-runner.mjs';
import { hermesRunsConfig, freezeFinalSubmission } from '../scripts/hermes-plugin-runner.mjs';
import { preparePluginReferences } from '../scripts/hermes-plugin-runner.mjs';
import { courseTranscriptPath } from '../public/production-workflow.mjs';
import { prepareStage, recordTopicPrompt } from '../scripts/stage-runner.mjs';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));

test('saved Runs configuration survives restart and never silently falls back', t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-runs-config-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'hermes-runs.json'),JSON.stringify({url:'http://127.0.0.1:8642/v1',key:'fixture-only'}));
  assert.equal(hermesRunsConfig({},root).url,'http://127.0.0.1:8642/v1');
  fs.writeFileSync(path.join(root,'hermes-runs.json'),'{}');
  assert.throws(()=>hermesRunsConfig({},root),/缺少/);
  assert.throws(()=>hermesRunsConfig({MXSTUDIO_HERMES_RUNS_URL:'http://127.0.0.1:8642/v1'},root),/凭据/);
});

test('terminal native JSON requires explicit structure and safe artifacts before freezing', t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-final-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const runDir=path.join(root,'run'), workspace=path.join(root,'workspace');
  fs.mkdirSync(runDir); fs.mkdirSync(workspace);
  fs.writeFileSync(path.join(workspace,'narration.md'),'confirmed');
  const options={schema:resultSchema,workspace,runDir,requiredArtifacts:['narration.md']};
  const result={kind:'candidate',summary:'done',content:'done',choices:[],artifacts:['narration.md']};
  assert.throws(()=>freezeFinalSubmission('文件已写好',options),/有效的阶段 JSON/);
  assert.throws(()=>freezeFinalSubmission(JSON.stringify({...result,artifacts:[]}),options),/必要附件/);
  assert.throws(()=>freezeFinalSubmission(JSON.stringify({...result,artifacts:['narration.md','../run/secret']}),options),/非法/);
  assert.ok(!fs.existsSync(path.join(runDir,'submission')));
  const structured = JSON.stringify(result);
  assert.throws(() => freezeFinalSubmission(structured+'\n'+structured,options), /有效的阶段 JSON/);
  const frozen=freezeFinalSubmission('口播稿已整理。\n\n```json\n'+structured+'\n```',options);
  fs.writeFileSync(path.join(workspace,'narration.md'),'new draft');
  assert.equal(fs.readFileSync(path.join(frozen.artifactRoot,'narration.md'),'utf8'),'confirmed');
});

test('native intake exposes acquired subtitles and uses a new relative transcript path', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-plugin-intake-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const store = new TaskStore(path.join(root,'tasks'));
  const task = store.start(store.create({request:'从带时间字幕制作课程视频。'}).task_id);
  const {prompt, runDir, workspace} = prepareStage(task,store,repositoryRoot);
  const subtitles = path.join(runDir,'course','course.zh.vtt');
  fs.mkdirSync(path.dirname(subtitles),{recursive:true});
  fs.writeFileSync(subtitles,'WEBVTT');
  const native = preparePluginReferences(store,task,repositoryRoot,prompt+'\n'+JSON.stringify([subtitles]));
  assert.ok(native.includes(JSON.stringify(workspace)));
  assert.ok(native.includes('reference/course/course.zh.vtt'));
  const transcriptPath = courseTranscriptPath(task.run_id);
  assert.ok(native.includes(JSON.stringify({path:transcriptPath,content:'在此填入逐字稿正文',expected_sha256:null})));
  assert.equal(fs.readFileSync(path.join(runDir,'references/course/course.zh.vtt'),'utf8'),'WEBVTT');

  const transcript = path.join(workspace, transcriptPath);
  fs.mkdirSync(path.dirname(transcript), {recursive:true});
  fs.writeFileSync(transcript, '已确认的逐字稿。\n');
  const {candidate} = store.result(task.task_id, task.run_id, {
    kind:'candidate', summary:'课程资料', content:'等待确认', choices:[], artifacts:[transcriptPath]
  });
  store.answer(task.task_id, {candidate_id:candidate.candidate_id, sha256:candidate.sha256});
  const next = store.start(task.task_id);
  const stage = prepareStage(next, store, repositoryRoot);
  const nextNative = preparePluginReferences(store, next, repositoryRoot, stage.prompt);
  assert.ok(nextNative.includes(transcriptPath));
  assert.ok(!fs.existsSync(path.join(stage.runDir,'references/course')));
  assert.doesNotMatch(nextNative, /course\.zh\.vtt/);
  const nextTranscript = path.join(stage.runDir,'references/candidates',candidate.candidate_id,candidate.artifacts[0].sha256);
  assert.equal(fs.readFileSync(nextTranscript,'utf8'),'已确认的逐字稿。\n');
});

test('topic run records the exact Skill and dispatched prompt', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-topic-audit-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const store = new TaskStore(path.join(root, 'tasks'));
  const task = store.start(store.create({request:'课程'}).task_id);
  task.stage = 2;
  const prepared = prepareStage(task, store, repositoryRoot);
  const skill = fs.readFileSync(path.join(repositoryRoot, '.agents/skills/course-to-topics/SKILL.md'), 'utf8');
  assert.equal(fs.readFileSync(path.join(prepared.runDir, 'topic-skill.md'), 'utf8'), skill);
  assert.ok(prepared.prompt.includes(skill));
  const dispatched = prepared.prompt + '\n执行器附加格式';
  recordTopicPrompt(task, prepared.runDir, dispatched);
  assert.equal(fs.readFileSync(path.join(prepared.runDir, 'prompt.txt'), 'utf8'), dispatched);
  assert.doesNotMatch(dispatched, /3–5 分钟|30～50 字|推荐顺序/);
});

test('Hermes plugin transport uses a scoped handoff and preserves workbench approval and cancellation', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-plugin-'));
  const store = new TaskStore(path.join(root, 'tasks'));
  const key = 'fixture-only';
  const gatewayId = 'run_' + 'a'.repeat(32);
  const bindingPath = run => path.join(root, 'hermes-plugin-runs', run + '.json');
  const narration = '# 口播稿\n我们用缓存命中来理解这个机制。\n';
  const starts = [];
  let finish = true, session, stops = 0;
  const server = http.createServer(async (req, res) => {
    const reply = (status, data) => { res.writeHead(status, {'Content-Type':'application/json'}); res.end(JSON.stringify(data)); };
    if (req.headers.authorization !== 'Bearer ' + key) return reply(401, {});
    if (req.url === '/v1/runs' && req.method === 'POST') {
      let input = '';
      for await (const chunk of req) input += chunk;
      const data = JSON.parse(input);
      session = data.session_id.slice('mxstudio-'.length);
      const { task_id:id } = JSON.parse(fs.readFileSync(bindingPath(session), 'utf8'));
      starts.push({ data, id, idempotencyKey:req.headers['idempotency-key'] });
      if (finish === true) {
        const directory=path.join(store.directory(id),'runs',session,'submission');
        fs.mkdirSync(path.join(directory,'files'),{recursive:true});
        fs.writeFileSync(path.join(directory,'files/narration.md'),narration);
        fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify({schema_version:1,
          result:{kind:'candidate',summary:'口播稿完成',content:'请审阅',choices:[],artifacts:['narration.md']},hashes:{'narration.md':digest(narration)}}));
        fs.writeFileSync(path.join(store.workspace(id),'narration.md'),'未提交的后续修改');
      }
      if (finish === 'final') fs.writeFileSync(path.join(store.workspace(id),'narration.md'),narration);
      reply(202, { run_id:gatewayId });
    } else if (req.url === '/v1/runs/' + gatewayId) {
      const last=starts.at(-1);
      if (last) fs.appendFileSync(path.join(store.directory(last.id),'runs',session,'plugin-progress.jsonl'),
        JSON.stringify({kind:'stream',chunks:99,argument_bytes:100,command:'SECRET_COMMAND',output:'SECRET_OUTPUT'})+'\n');
      reply(200, finish === 'final' ? {status:'completed',output:JSON.stringify({kind:'candidate',summary:'完成',content:'稿件',choices:[],artifacts:['narration.md']})}
        : { status:'running' }); // The model keeps going after tool submission.
    } else if (req.url === '/v1/runs/' + gatewayId + '/stop') {
      stops++;
      reply(200, { status:'stopping' });
    } else reply(404, {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = 'http://127.0.0.1:' + server.address().port + '/v1';
  assert.throws(() => hermesRunsConfig({MXSTUDIO_HERMES_RUNS_URL:'http://example.net/v1',MXSTUDIO_HERMES_RUNS_KEY:key}), /HTTPS/);
  const saved = { url:process.env.MXSTUDIO_HERMES_RUNS_URL, key:process.env.MXSTUDIO_HERMES_RUNS_KEY };
  process.env.MXSTUDIO_HERMES_RUNS_URL = address;
  process.env.MXSTUDIO_HERMES_RUNS_KEY = key;
  const runner = new HermesRunner({ store, repositoryRoot,
    spawnProcess() { assert.fail('第 4 步不应启动本机 Python worker'); } });
  t.after(async () => {
    await runner.close();
    await new Promise(resolve => server.close(resolve));
    for (const [name,value] of [['MXSTUDIO_HERMES_RUNS_URL',saved.url],['MXSTUDIO_HERMES_RUNS_KEY',saved.key]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, { recursive:true, force:true });
  });
  assert.equal(workerEnv(root, 'workspace').MXSTUDIO_HERMES_RUNS_KEY, undefined);

  let created = store.create({ request:'根据课程链接的确认逐字稿写口播。' });
  const course = store.start(created.task_id);
  const transcript = courseTranscriptPath(course.run_id);
  const source = path.join(store.workspace(created.task_id), transcript);
  fs.mkdirSync(path.dirname(source), { recursive:true });
  fs.writeFileSync(source, '课程专有事实：缓存预算为 48 MiB。');
  const courseCandidate = store.result(created.task_id, course.run_id, { kind:'candidate', summary:'课程已整理',
    content:'请查看逐字稿附件。', choices:[], artifacts:[transcript] }).candidate;
  created = store.answer(created.task_id, courseCandidate).task;
  fs.writeFileSync(source, '工作目录中的未确认改稿。');
  created.stage = 4;
  store.write(created);
  const first = store.start(created.task_id);
  await runner.launch(first).done;
  assert.equal(starts[0].idempotencyKey, first.run_id);
  assert.equal(starts[0].data.session_id, 'mxstudio-' + first.run_id);
  assert.match(starts[0].data.input, /mxstudio_submit/);
  assert.match(starts[0].data.input, /可按需调用网关已开放的工具/);
  const reference=path.join(store.directory(first.task_id),'runs',first.run_id,'references/candidates',courseCandidate.candidate_id,courseCandidate.artifacts[0].sha256);
  assert.match(fs.readFileSync(reference,'utf8'), /缓存预算为 48 MiB/);
  assert.doesNotMatch(starts[0].data.input, /未确认改稿/);
  assert.ok(!starts[0].data.input.includes(key));
  const ready = store.get(first.task_id);
  assert.equal(ready.status, 'waiting');
  assert.equal(ready.stage, 4);
  assert.equal(ready.candidate.content, narration.trim());
  assert.deepEqual(ready.candidate.artifacts.map(item => item.path), ['narration.md']);
  assert.equal(fs.existsSync(bindingPath(first.run_id)), false);
  assert.ok(ready.events.some(event => event.message?.includes('Hermes 插件')));

  finish = false;
  store.rewind(ready.task_id, { run_id:ready.run_id, revision:ready.revision, target_stage:4 });
  const second = store.start(ready.task_id);
  const dispatched = once(server, 'request');
  runner.launch(second);
  await dispatched;
  store.cancel(second.task_id, { run_id:second.run_id, revision:second.revision });
  await runner.stop(second.task_id);
  assert.equal(stops, 2);
  assert.equal(fs.existsSync(bindingPath(second.run_id)), false);
  assert.equal(store.get(second.task_id).status, 'cancelled');
  const timeoutSetting=process.env.MXSTUDIO_STAGE_TIMEOUT_MS;
  process.env.MXSTUDIO_STAGE_TIMEOUT_MS='1000';
  try {
    const third=store.start(second.task_id);
    const start=Date.now();
    await runner.launch(third).done;
    assert.equal(store.get(third.task_id).status,'failed');
    assert.match(store.get(third.task_id).error,/总执行时限/);
    assert.ok(store.get(third.task_id).events.some(e=>e.message?.includes('100 字节')));
    assert.doesNotMatch(JSON.stringify(store.get(third.task_id).events),/SECRET_/);
    assert.ok(Date.now()-start<6000,'持续 running 状态不能重置总时限');
    assert.equal(stops,3);
    assert.equal(fs.existsSync(bindingPath(third.run_id)),false);
  } finally {
    if (timeoutSetting===undefined) delete process.env.MXSTUDIO_STAGE_TIMEOUT_MS;
    else process.env.MXSTUDIO_STAGE_TIMEOUT_MS=timeoutSetting;
  }
  finish='final';
  const finalRun=store.start(created.task_id);
  await runner.launch(finalRun).done;
  assert.equal(store.get(created.task_id).status,'waiting');
  assert.equal(store.get(created.task_id).candidate.content,narration.trim());
  assert.ok(store.get(created.task_id).events.some(e=>e.message?.includes('已返回阶段 JSON')));
  assert.equal(fs.existsSync(bindingPath(finalRun.run_id)),false);
  assert.equal(stops,3,'已完成的原生 run 无需再发停止请求');
  const snapshot = path.join(store.directory(created.task_id), 'candidates', courseCandidate.candidate_id, courseCandidate.artifacts[0].sha256);
  fs.writeFileSync(snapshot, '被改坏的确认快照');
  assert.throws(() => preparePluginReferences(store, created, repositoryRoot, '保存口播'), /已确认资料内容发生变化/);
});
