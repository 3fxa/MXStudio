import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {courseReading, contentSummaryPath, courseTranscriptPath} from '../public/production-workflow.mjs';
import {TaskStore} from '../scripts/agent-store.mjs';
import {HostRunner} from '../scripts/host-runner.mjs';
import {bilibiliMethod} from '../scripts/input-methods.mjs';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const video = 'https://www.bilibili.com/video/BV1Be8X6RE2X/?p=2';
const requestSubtitles = {kind:'bilibili_subtitles',summary:'请求字幕',content:'需原文',choices:[],artifacts:[]};

function start(t, course_material, extra = {}, methods = [], options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-input-'));
  const store = new TaskStore(root);
  const runner = new HostRunner({store,repositoryRoot});
  t.after(async () => { await runner.close(); fs.rmSync(root,{force:true,recursive:true}); });
  const task = store.start(store.create({course_material,progression:'manual',...extra}).task_id);
  runner.methods = methods;
  runner.launch(task, options);
  const id = task.task_id, run_id = task.run_id;
  const stage = runner.read(id);
  const submit = result => runner.submit(store.get(id), {run_id,result,agent_id:'reader-1'});
  const candidate = (text, file = contentSummaryPath(run_id)) => {
    fs.writeFileSync(path.join(store.workspace(id),file),text);
    return {kind:'candidate',summary:'资料整理',content:'**内容名称**：示例资料\n**一句话介绍**：介绍主要流程。\n\n## 内容大纲\n- **入口与主要流程**\n  入口负责分发请求。',choices:[],artifacts:[file]};
  };
  return {store,runner,stage,submit,candidate,id,run_id};
}

for (const [kind,source] of [
  ['GitHub','https://github.com/pallets/flask/tree/main/src/flask'],
  ['GitLab','https://gitlab.com/gitlab-org/gitlab-runner/-/tree/main/commands'],
  ['self-hosted Git','https://git.example.org/group/subgroup/repo.git'],
  ['text','缓存命中时先读取副本。'],
]) test(kind + ' reaches the host intact and topics read the frozen summary', async t => {
  const {store,runner,stage,submit,candidate,id,run_id} = start(t,source,{},[bilibiliMethod]);
  assert.ok(stage.prompt.includes(source));
  assert.deepEqual(stage.schema.properties.kind.enum,['candidate','blocked']);
  assert.match(stage.prompt,/自主选择工具/);
  assert.doesNotMatch(stage.prompt,/本轮仅使用这些字幕|不得下载视频|bilibili_subtitles/);
  const result = candidate('资料总结：' + source);
  submit(result);
  await runner.jobs.get(id).done;
  const completed = store.get(id);
  assert.equal(completed.status,'idle');
  assert.equal(completed.stage,2);
  assert.deepEqual(stage.agent,{role:'material_reader',context:'fresh',requires_id:true});
  assert.deepEqual(completed.artifacts.map(a => a.type),['course_source','content_summary','course_outline']);
  const summary = completed.artifacts[1];
  fs.writeFileSync(path.join(stage.workspace,result.artifacts[0]),'未经确认的改稿');
  const topic = store.start(id);
  runner.launch(topic);
  const second = runner.read(id);
  assert.deepEqual(second.agent,{role:'topic_planner',context:'fresh',requires_id:true});
  assert.notEqual(second.run_id,run_id);
  assert.notEqual(second.workspace,stage.workspace);
  assert.deepEqual(fs.readdirSync(second.workspace),[]);
  const {prompt} = second;
  assert.match(prompt,/整理好的内容总结/);
  assert.match(prompt,/入口与主要流程/);
  const data = JSON.parse(prompt.split('任务资料：').at(-1).split('\n')[0]);
  if (kind === 'text') {
    assert.deepEqual(data.links,[]);
    assert.ok(!prompt.includes(source));
    assert.doesNotMatch(prompt,/原始链接见/);
  } else {
    assert.deepEqual(data.links,[source]);
    assert.match(prompt,/大纲和正文根据用户提供的课程资料提取整理/);
  }
  assert.doesNotMatch(prompt,/reader-1|bilibili_subtitles|未经确认的改稿/);
  assert.equal(topic.topic_count,20);
  assert.match(prompt,/返回 20 个不同的选题标题/);
  const choices = Array.from({length:topic.topic_count},(_,i) => '选题 ' + i);
  const send = agent_id => runner.submit(topic,{run_id:topic.run_id,agent_id,
    result:{kind:'candidate',summary:'选题',content:'选题建议',choices,choice_details:choices.map(t=>t+' 的解释'),artifacts:[]}});
  assert.throws(() => send(),/agent_id/);
  assert.throws(() => send('reader-1'),/独立会话/);
  send('planner-2');
  await runner.jobs.get(id).done;
  assert.equal(store.get(id).status,'complete');
  assert.deepEqual(store.get(id).next.choices,choices);
  const file = path.join(store.directory(id),summary.path);
  assert.ok(prompt.includes(JSON.stringify(file).slice(1,-1)));
  assert.ok(topic.run_inputs.some(item => item.sha256 === summary.sha256));
  assert.equal(fs.readFileSync(file,'utf8'),'资料总结：' + source);
});

test('binary attachments are snapshotted and survive a fork without entering the prompt as base64', t => {
  const bytes = Buffer.from([0,255,10,80,68,70,0,20,15]);
  const file = {name:'章节.pdf',base64:bytes.toString('base64')};
  const {store,id,stage,run_id} = start(t,'',{source_files:[file]});
  const task = store.get(id);
  const source = task.artifacts[0];
  assert.ok(stage.prompt.includes('章节.pdf'));
  assert.ok(!stage.prompt.includes(file.base64));
  assert.ok(!JSON.stringify(task).includes(file.base64));
  const fork = store.fork(id,{target_stage:1,client_request_id:randomUUID(),revision:task.revision,run_id}).task;
  assert.deepEqual(fs.readFileSync(path.join(store.directory(fork.task_id),source.path)),bytes);
  for (const bad of [{...file,name:'../x'}, {...file,base64:'!'},{...file,base64:'Zh=='},{...file,base64:'Zm9='}])
    assert.throws(() => store.create({source_files:[bad]}),/附件/);
});

test('free-form outlines retain source gaps and subsequent sections', () => {
  const outline = '### 资料缺口\n视频无法访问\n### 教材\n正文';
  assert.equal(courseReading(outline,true).outline,outline);
});

test('grouped sources and separate texts reach topics as immutable snapshots', async t => {
  const {submit,candidate,run_id,runner,store,id} = start(t,'00:00.000 --> 00:01.000\nGPU\n南瓜书\nLLM Cookbook');
  const a = candidate('## 开场\n00:00.000 --> 00:01.000\nGPU',courseTranscriptPath(run_id));
  const b = candidate('南瓜书');
  const c = candidate('LLM Cookbook','notes.txt');
  assert.throws(() => submit({...a,artifacts:[]}), /正文/);
  assert.throws(() => submit(candidate('  ','empty.md')), /非空/);
  assert.throws(() => submit(candidate('bad','bad.js')), /UTF-8/);
  submit({...a,content:'### 视频\n- GPU\n### 仓库\n- 南瓜书\n- LLM Cookbook',
    artifacts:[...a.artifacts,...b.artifacts,...c.artifacts]});
  await runner.jobs.get(id).done;
  const next = store.start(id);
  runner.launch(next);
  const {prompt} = runner.read(id);
  const inputs = next.artifacts.filter(a => ['transcript','content_summary'].includes(a.type));
  assert.equal(inputs.length,3);
  for (const file of inputs) {
    assert.ok(next.run_inputs.some(i => i.sha256 === file.sha256));
    assert.ok(prompt.includes(JSON.stringify(path.join(store.directory(id),file.path)).slice(1,-1)));
  }
});

test('Bilibili runs once on explicit agent request, preserving the original part', async t => {
  const calls = [];
  const method = {...bilibiliMethod, async read(source) {
    calls.push(source);
    return {context:'已取得第 2 分 P 的测试字幕', hasSubtitles:true, subtitleLabel:'B 站 AI 字幕'};
  }};
  const {runner,stage,submit,candidate,id,run_id,store} = start(t,video,{},[method]);
  assert.match(stage.prompt.split('\n')[0],/可选工具：获取 B 站字幕.*"kind":"bilibili_subtitles"/);
  assert.doesNotMatch(stage.prompt,/网页缓存|additionalProperties/);
  const tool = JSON.parse(stage.prompt.split('\n')[0].slice(stage.prompt.indexOf('{')));
  assert.equal(tool.kind,bilibiliMethod.kind);
  assert.doesNotMatch(stage.prompt,/只写短标题|3 到 7 项|不超过 40 字/);
  assert.doesNotMatch(stage.prompt,/TTS|workbench-transcript/);
  assert.deepEqual(calls,[]);
  assert.deepEqual(stage.required_artifacts,[]);
  submit(requestSubtitles);
  assert.deepEqual(calls,[video]);
  await runner.jobs.get(id).done;
  const resumed = runner.read(id);
  assert.match(resumed.prompt,/已取得第 2 分 P/);
  assert.equal(resumed.prompt.match(/左栏在 content 中交付内容大纲/g)?.length,1);
  assert.doesNotMatch(resumed.prompt,/bilibili_subtitles/);
  assert.deepEqual(resumed.required_artifacts,[]);
  assert.ok(!resumed.schema.properties.kind.enum.includes(method.kind));
  assert.throws(() => submit(requestSubtitles));
  assert.deepEqual(calls,[video]);
  submit(candidate('## 入口与主要流程\n\n第 2 分 P 原话。',courseTranscriptPath(run_id)));
  assert.equal(store.get(id).status,'idle');
});

test('pasted subtitles, attached subtitles and skipping login do not trigger another login', t => {
  let reads = 0;
  const methods = [{...bilibiliMethod,async read() { reads++; return {loginRequired:true}; }}];
  const inline = start(t,video + '\n00:01.000 --> 00:02.000\n本地字幕',{},methods);
  assert.match(inline.stage.prompt,/本地字幕/);
  const file = {name:'视频.srt',base64:Buffer.from('本地字幕').toString('base64')};
  const attached = start(t,video,{source_files:[file]},methods);
  assert.match(attached.stage.prompt,/视频.srt/);
  const skip = start(t,video,{},methods,{skipLogin:true});
  assert.match(skip.stage.prompt,/跳过 B 站登录/);
  assert.doesNotMatch(skip.stage.prompt,/bilibili_subtitles/);
  assert.equal(reads,0);
});

test('an extra method can return a gap to the host and blocked is never treated as a summary', async t => {
  const example = {kind:'read_example', matches:s => s.endsWith('.example'), description:'可选测试', progress:'读取示例',
    read:async () => ({context:'当前没有读取权限'})};
  const {runner,id,stage,submit,store} = start(t,'https://private.example',{},[example]);
  assert.match(stage.prompt,/read_example/);
  submit({...requestSubtitles,kind:example.kind});
  await runner.jobs.get(id).done;
  assert.match(runner.read(id).prompt,/当前没有读取权限/);
  submit({...requestSubtitles,kind:'blocked',content:'请提供可访问的仓库版本'});
  assert.equal(store.get(id).status,'failed');
  assert.equal(store.get(id).candidates.length,0);
});

test('Hermes loads course input from a file without downstream goals or prior drafts', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-context-'));
  const store = new TaskStore(root);
  const runner = new HostRunner({store,repositoryRoot});
  t.after(async () => {await runner.close(); fs.rmSync(root,{recursive:true,force:true});});
  const task = store.start(store.create({course_material:'原始教材',request:'制作一分钟视频'}).task_id);
  runner.executeHermes = async ({stage,nativeTools},{prompt}) => {
    assert.match(prompt,/current_task/);
    assert.doesNotMatch(prompt,/原始教材|视频|previous_candidates|JSON/);
    const source = stage.context.source_file;
    assert.equal(fs.readFileSync(source,'utf8'),'原始教材');
    fs.writeFileSync(path.join(stage.workspace,'notes.md'),'正文');
    await nativeTools.call('submit_result',{kind:'candidate',summary:'资料',content:'# 大纲',choices:[],artifacts:['notes.md']});
    return {model:'fixture',agentId:'reader'};
  };
  runner.launch(task,{hermes:{model:'fixture'}});
  await runner.jobs.get(task.task_id).done;
  const saved = store.get(task.task_id);
  assert.equal(saved.stage,2,saved.error);
  assert.equal(saved.request,'制作一分钟视频');
});

for (const blocked of [true,false]) test('Hermes decides whether login is necessary: ' + blocked, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-structure-'));
  const store = new TaskStore(root);
  const runner = new HostRunner({store,repositoryRoot});
  t.after(async () => {await runner.close(); fs.rmSync(root,{recursive:true,force:true});});
  runner.methods = [{...bilibiliMethod,read:async () => ({loginRequired:true})}];
  const task = store.start(store.create({course_material:video + '\n另有教材'}).task_id);
  let calls = 0;
  runner.executeHermes = async job => {
    const {nativeTools} = job;
    calls++;
    const source = await nativeTools.call('read_source',{method:'bilibili_subtitles'});
    assert.match(fs.readFileSync(source.source_result_file,'utf8'),/字幕需要登录/);
    if (blocked) {
      await nativeTools.call('submit_result',{...requestSubtitles,kind:'blocked',content:'需要登录'});
      return {model:'fixture',agentId:'reader'};
    }
    const name = 'book.md';
    const result = {kind:'candidate',summary:'资料',content:'教材大纲。视频未取得。',choices:[],artifacts:[]};
    await assert.rejects(nativeTools.call('submit_result',result),/缺少资料正文/);
    result.artifacts = [name];
    fs.writeFileSync(path.join(job.stage.workspace,name),' ');
    await assert.rejects(nativeTools.call('submit_result',result),/非空/);
    fs.writeFileSync(path.join(job.stage.workspace,name),'教材原文');
    await nativeTools.call('submit_result',result);
    return {model:'fixture',agentId:'reader'};
  };
  runner.launch(task,{hermes:{model:'fixture'}});
  await runner.jobs.get(task.task_id).done;
  const saved = store.get(task.task_id);
  if (blocked) assert.equal(saved.error_code,'bilibili_login_required');
  else {
    assert.equal(calls,1);
    assert.equal(saved.stage,2,saved.error);
  }
});

test('reader can select one part then fetch all remaining videos before a single topic handoff', async t => {
  const links = Array.from({length:10}, (_, i) => video.replace('p=2','p=' + (i+1)));
  const repo = 'https://github.com/pallets/flask';
  const calls = [];
  const method = {...bilibiliMethod, async read(url, dir, signal, {sourceIndex}) {
    calls.push([url,sourceIndex]);
    return {context:'字幕编号' + sourceIndex,hasSubtitles:true};
  }};
  const {runner,stage,submit,candidate,id,run_id,store} = start(t,
    [...links,repo,video].join('\n'),{request:'给我 1 个选题'},[method]);
  assert.deepEqual(JSON.parse(stage.prompt.split('\n').find(line => line.startsWith('{"task_id"'))).links,[...links,repo]);
  assert.deepEqual(calls,[]);
  submit({...requestSubtitles,content:video.replace('/?', '?')});
  await runner.jobs.get(id).done;
  assert.deepEqual(calls,[[video,2]]);
  assert.match(runner.read(id).prompt,/bilibili_subtitles/);
  submit(requestSubtitles);
  await runner.jobs.get(id).done;
  assert.deepEqual(calls.sort((a,b) => a[1]-b[1]),links.map((url,i) => [url,i+1]));
  const resumed = runner.read(id);
  assert.doesNotMatch(resumed.prompt,/bilibili_subtitles/);
  assert.equal(resumed.prompt.match(/字幕编号/g).length,10);
  submit(candidate('## 入口与主要流程\n\n综合总结。',courseTranscriptPath(run_id)));
  await runner.jobs.get(id).done;
  runner.launch(store.start(id));
  const topicPrompt = runner.read(id).prompt;
  assert.match(topicPrompt,/返回 1 个不同的选题标题/);
  assert.deepEqual(JSON.parse(topicPrompt.split('任务资料：').at(-1).split('\n')[0]).links,[...links,repo]);
});
