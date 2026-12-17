import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import childProcess from 'node:child_process';
import {runHermes, taskSession} from '../scripts/hermes-runner.mjs';
import {randomUUID} from 'node:crypto';
import {chapterIndexes, contentSummaryPath, courseTranscriptPath, outlineEntries, workflow} from '../public/production-workflow.mjs';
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
  assert.match(stage.prompt,/宿主.*工具/);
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
  assert.ok(!prompt.includes(source));
  assert.doesNotMatch(prompt,/reader-1|bilibili_subtitles|未经确认的改稿/);
  const choices = Array.from({length:10},(_,i) => '选题 ' + i);
  const send = agent_id => runner.submit(topic,{run_id:topic.run_id,agent_id,
    result:{kind:'candidate',summary:'选题',content:'选题建议',choices,choice_details:choices.map(t=>t+' 的解释'),artifacts:[]}});
  assert.throws(() => send(),/agent_id/);
  assert.throws(() => send('reader-1'),/独立会话/);
  send('planner-2');
  await runner.jobs.get(id).done;
  assert.equal(store.get(id).status,'complete');
  assert.deepEqual(store.get(id).next.choices,choices);
  const file = path.join(store.directory(id),summary.path);
  assert.ok(prompt.includes(file));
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
  for (const bad of [{...file,name:'../x'}, {...file,base64:'!'}, {...file,base64:'Zh=='}, {...file,base64:'Zm9='}])
    assert.throws(() => store.create({source_files:[bad]}),/附件/);
});

test('Hermes reads UTF-8 and repairs each round independently without exposing stderr', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-test-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  const job = {stage:{workspace:root,runDir:root,agent:{role:'material_reader'}},session:taskSession(root)};
  const spawn = childProcess.spawn;
  const events = [];
  const options = {prompt:'整理中文资料 📖',progress:(message,id) => events.push(id)};
  let attempt = 0;
  function fixture(n) {
    const input = require('node:fs').readFileSync(0,'utf8');
    if (n === 5) {
      console.error('unknown exception\nAuthorization: Bearer private-value\nhttps://example.org/private-value');
      process.exitCode = 1;
      return;
    }
    const draft = '整理中文资料 📖';
    if (!input.includes(draft)) throw Error('invalid input');
    for (let i = 0; i < 31; ++i) console.log(JSON.stringify({type:'tool_use',name:'write_file'}));
    if (n % 2 === 0 && !input.startsWith('请仅修复')) throw Error('expected draft repair');
    const text = n % 2 ? '{"content":"整理中文资料 📖"' : '已完成整理：\n~~~json\n{"章节":{"内容":"中文 }"}}\n~~~\n供参考';
    console.log(JSON.stringify({type:'result',exit_code:0,session_id:'session-'+n,text}));
  }
  t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
    assert.equal(opts.env.PYTHONUTF8,'1');
    assert.equal(opts.env.PYTHONIOENCODING,'utf-8');
    assert.equal(opts.env.HERMES_SESSION_ID,undefined);
    assert.equal(args.includes('--resume'),attempt > 0);
    if (attempt) assert.deepEqual(args.slice(-2),['--resume','session-'+attempt]);
    return spawn(process.execPath,['-e','('+fixture+')('+(++attempt)+')'],opts);
  });
  for (let i = 0; i < 2; ++i) {
    const {result} = await runHermes(job,options);
    assert.deepEqual(result,{章节:{内容:'中文 }'}});
  }
  assert.equal(attempt,4);
  assert.equal(events.length,122);
  assert.equal(new Set(events).size,122);
  await assert.rejects(runHermes(job,options),error => /hermes-5\.stderr\.log/.test(error.message) && !error.message.includes('private-value'));
  const log = fs.readFileSync(path.join(root,'hermes-5.stderr.log'),'utf8');
  assert.match(log,/unknown exception/);
  assert.doesNotMatch(log,/private-value/);
});

test('automatic Hermes resumes the same task from QR login through narration and video production', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-session-'));
  const store = new TaskStore(root);
  const first = new HostRunner({store,repositoryRoot});
  const runner = new HostRunner({store,repositoryRoot});
  t.after(async () => {
    await first.close();
    await runner.close();
    fs.rmSync(root,{recursive:true,force:true});
  });
  const id = store.create({course_material:video,progression:'manual'}).task_id;
  const hermes = {model:'fixture'};
  first.methods = [{...bilibiliMethod,read:async () => ({loginRequired:true})}];
  runner.methods = [{...bilibiliMethod,read:async () => ({hasSubtitles:true,context:'字幕已获取'})}];
  const spawn = childProcess.spawn;
  const calls = [];
  t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
    const stage = (runner.jobs.get(id) || first.jobs.get(id)).stage;
    calls.push({args,cwd:opts.cwd,context:stage.agent?.context,prompt:stage.prompt});
    let result = requestSubtitles;
    if (calls.length === 2 || calls.length === 3) {
      const file = courseTranscriptPath(stage.runId);
      fs.writeFileSync(path.join(opts.cwd,file),calls.length === 2 ? '未分章' : '## 开篇\n\n这是一段原话。');
      result = {kind:'candidate',summary:'资料整理',choices:[],artifacts:[file],
        content:'**内容名称**：开场视频\n**一句话介绍**：介绍本期主题。\n\n## 内容大纲\n1. **开篇**\n   主讲人提出本期问题。'};
    } else if (calls.length === 6 || calls.length === 7) {
      result = {kind:'candidate',summary:'调研',content:'计划围绕选中的标题展开',choices:[],artifacts:[]};
    } else if (calls.length === 8) {
      fs.writeFileSync(path.join(opts.cwd,'narration.md'),'这是口播正文。');
      result = {kind:'candidate',summary:'口播稿',content:'完成口播稿',choices:[],artifacts:['narration.md']};
    } else if (calls.length === 9) {
      result = {kind:'blocked',summary:'等待音轨',content:'测试终止',choices:[],artifacts:[]};
    } else if (calls.length >= 4) {
      const choices = Array.from({length:calls.length === 4 ? 2 : 10},(_,i) => '选题 '+i);
      result = {kind:'candidate',summary:'选题',content:'选题建议',choices,choice_details:choices.map(t=>t+' 的解释'),artifacts:[]};
    }
    const event = {type:'result',session_id:'task-session',exit_code:0,text:JSON.stringify(result)};
    return spawn(process.execPath,['-e',"require('node:fs').readFileSync(0);console.log("+JSON.stringify(JSON.stringify(event))+")"],opts);
  });
  first.launch(store.start(id),{hermes});
  await first.jobs.get(id).done;
  assert.equal(store.get(id).status,'failed');
  assert.match(store.get(id).error,/登录/);
  runner.launch(store.start(id),{hermes,resumeBilibili:true});
  await runner.jobs.get(id).done;
  assert.equal(store.get(id).stage,2,store.get(id).error);
  runner.launch(store.start(id),{hermes});
  await runner.jobs.get(id).done;
  const saved = store.get(id);
  assert.deepEqual(saved.candidates.map(c=>c.agent_id),['task-session','task-session'],saved.error);
  assert.equal(calls.length,5);
  assert.ok(calls.every(call => call.context === 'task'));
  const advance = async extra => {
    const {run_id,revision} = store.get(id);
    store.continue(id,{run_id,revision,...extra});
    runner.launch(store.start(id),{hermes});
    await runner.jobs.get(id).done;
    return store.get(id);
  };
  const plan = await advance({choice:'选题 7'});
  assert.equal(plan.status,'complete',plan.error);
  assert.match(calls[5].prompt,/"topic":"选题 7"/);
  const narration = await advance({});
  assert.equal(narration.status,'complete',narration.error);
  assert.match(calls[6].prompt,/计划围绕选中的标题展开/);
  assert.match(calls[6].prompt,/本轮只交付口播稿/);
  assert.ok(narration.events.some(e=>/上一步的研究计划.*narration\.md.*补交/.test(e.message)));
  assert.deepEqual(calls[7].args,calls[6].args);
  assert.deepEqual(narration.candidates.map(c=>c.agent_id),Array(4).fill('task-session'));
  const videoTask = await advance({audio_mode:'generate',review_points:[]});
  assert.equal(videoTask.stage,7);
  assert.ok(videoTask.events.some(e=>e.client_event_id==='hermes-start' && e.run_id === videoTask.run_id));
  assert.ok(!videoTask.events.some(e=>e.client_event_id==='host-ready'));
  assert.equal(calls.length,9);
  assert.match(calls[8].prompt,/voice_sync\.py/);
  assert.ok(!calls[0].args.includes('--resume'));
  for (const {args,cwd} of calls) {
    assert.equal(cwd,store.workspace(id));
    assert.equal(args[args.indexOf('--toolsets')+1],'file,web,terminal,vision');
  }
  for (const call of calls.slice(1)) assert.deepEqual(call.args.slice(-2),['--resume','task-session']);
  assert.equal(taskSession(store.directory(id),'other-model').id,undefined);
  const other = store.create({course_material:video}).task_id;
  assert.equal(taskSession(store.directory(other),hermes.model).id,undefined);
});

test('legacy writing sessions upgrade once when video tools are needed', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'hermes-upgrade-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'hermes-session.json'),JSON.stringify({id:'writing',model:'fixture'}));
  const calls = [];
  const spawn = childProcess.spawn;
  t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
    calls.push(args);
    const event = {type:'result',exit_code:0,session_id:calls.length === 1 ? 'writing' : 'video',text:'{"kind":"candidate"}'};
    return spawn(process.execPath,['-e','console.log('+JSON.stringify(JSON.stringify(event))+')'],opts);
  });
  const events = [];
  for (const stage of [4,7,7]) {
    const job = {stage:{workspace:root,task:{workflow,stage}},session:taskSession(root,'fixture')};
    await runHermes(job,{model:'fixture',prompt:'本轮资料',progress:(_,id)=>events.push(id)});
  }
  assert.deepEqual(calls[0].slice(-2),['--resume','writing']);
  assert.ok(!calls[1].includes('--resume'));
  assert.deepEqual(calls[2].slice(-2),['--resume','video']);
  assert.deepEqual(calls.map(args=>args[args.indexOf('--toolsets')+1]),['file,web','file,web,terminal,vision','file,web,terminal,vision']);
  assert.deepEqual(events,['hermes-session-upgrade']);
});

test('Hermes restarts with current input only when the saved session is missing', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'hermes-expired-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const session = taskSession(root,'fixture');
  session.remember('expired');
  const job = {stage:{workspace:root,runDir:root,agent:{role:'material_reader'}},session};
  const spawn = childProcess.spawn;
  const calls = [];
  t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
    calls.push(args);
    const event = calls.length === 1
      ? {type:'result',exit_code:1,error:"No session found matching 'expired'. Use 'hermes sessions list'."}
      : {type:'result',exit_code:0,session_id:'fresh',text:'{"kind":"candidate"}'};
    return spawn(process.execPath,['-e',"if(require('node:fs').readFileSync(0,'utf8')==='本轮资料') console.log("+JSON.stringify(JSON.stringify(event))+")"],opts);
  });
  const reply = await runHermes(job,{model:'fixture',prompt:'本轮资料',progress:()=>{}});
  assert.equal(reply.agentId,'fresh');
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0].slice(-2),['--resume','expired']);
  assert.ok(!calls[1].includes('--resume'));
  assert.equal(taskSession(root,'fixture').id,'fresh');
});

test('Hermes retries the original task after a greeting and rejects non-object replies', async t => {
  const spawn = childProcess.spawn;
  const prompt = '读取字幕 course.zh.srt，写入 course-transcript.md';
  const greeting = 'Ready — what would you like me to do?';
  const replies = [greeting, JSON.stringify(greeting), '[]', '{"kind":"candidate"}'];
  const messages = [];
  const options = {prompt,progress:message => messages.push(message)};
  const job = {stage:{workspace:repositoryRoot,agent:{role:'material_reader'}}};
  function fixture(text, prompt, retry) {
    const input = require('node:fs').readFileSync(0,'utf8');
    if (!input.includes(prompt) || input.includes('Ready') || retry !== input.includes('请立即执行以上任务')) process.exit(1);
    console.log(JSON.stringify({type:'result',exit_code:0,session_id:'test',text}));
  }
  t.mock.method(childProcess,'spawn',(cmd,args,opts) => {
    const retry = replies.length % 2 === 1;
    const params = JSON.stringify([replies.shift(),prompt,retry]);
    return spawn(process.execPath,['-e','('+fixture+')(...'+params+')'],opts);
  });
  await assert.rejects(runHermes(job,options), error =>
    /Hermes 未返回有效的阶段 JSON 对象/.test(error.message) && !/草稿已保留|Ready/.test(error.message));
  assert.equal(replies.length,2);
  assert.deepEqual((await runHermes(job,options)).result,{kind:'candidate'});
  assert.equal(messages.length,2);
  assert.ok(messages.every(message => message.includes('重新执行')));
});

test('one outline and one nonempty matching detail are required before a submission freezes', t => {
  const {submit,candidate,run_id} = start(t,'1\n00:00:00,000 --> 00:00:01,000\n第一句');
  const wrong = candidate('不能用摘要代替逐字稿');
  assert.throws(() => submit(wrong), /内容逐字稿/);
  const transcript = courseTranscriptPath(run_id);
  assert.throws(() => submit(candidate('  ',transcript)), /非空/);
  assert.throws(() => submit(candidate('第一句\n第二句\n第三句',transcript)), /章节名/);
  assert.throws(() => submit(candidate('## 入口与主要流程\n\n00:01.000 --> 00:02.000\n第一句',transcript)), /时间轴/);
  assert.throws(() => submit(candidate('## 内容大纲\n\n1. 入口与主要流程\n\n## 入口与主要流程\n\n第一句。',transcript)),/从逐字稿文件中删掉/);
  // Short lines may be intentional (a dialogue, verse or code).
  const ok = candidate('## 入口与主要流程\n\n甲：准备好了吗？\n乙：好了。\n甲：从哪开始？\n乙：先看入口。\n甲：然后呢？\n乙：分发请求。',transcript);
  assert.throws(() => submit({...ok,content:'## 内容大纲\n- 入口与主要流程'}),/一句话介绍/);
  assert.throws(() => submit({...ok,content:ok.content.split('\n  入口负责')[0]}),/核心观点/);
  assert.throws(() => submit({...ok,content:ok.content.replace('入口与主要流程','其他章节')}),/章节名/);
  assert.throws(() => submit({...ok,artifacts:[]}),/内容逐字稿/);
  assert.throws(() => submit({...ok,artifacts:[...ok.artifacts,...wrong.artifacts]}),/内容逐字稿/);
  assert.throws(() => submit({...ok,content:'## 内容大纲'}),/内容大纲/);
  submit(ok);
});

test('Bilibili runs once on explicit agent request, preserving the original part', async t => {
  const calls = [];
  const method = {...bilibiliMethod, async read(source) {
    calls.push(source);
    return {context:'已取得第 2 分 P 的测试字幕', hasSubtitles:true, subtitleLabel:'B 站 AI 字幕'};
  }};
  const {runner,stage,submit,candidate,id,run_id,store} = start(t,video,{},[method]);
  assert.match(stage.prompt.split('\n')[0],/B 站视频优先用 AI 字幕.*"kind":"bilibili_subtitles"/);
  assert.match(stage.prompt,/本节核心观点/);
  assert.match(stage.prompt,/必要条件和不确定性/);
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
  assert.equal(resumed.prompt.match(/## 内容大纲/g)?.length,1);
  assert.doesNotMatch(resumed.prompt,/bilibili_subtitles/);
  assert.deepEqual(resumed.required_artifacts,[courseTranscriptPath(run_id)]);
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
  const {runner,id,stage,submit,store} = start(t,'https://private.example',{},[example],{skipLogin:true});
  assert.match(stage.prompt,/read_example/);
  submit({...requestSubtitles,kind:example.kind});
  await runner.jobs.get(id).done;
  assert.match(runner.read(id).prompt,/当前没有读取权限/);
  assert.match(runner.read(id).prompt,/用户选择跳过 B 站登录/);
  submit({...requestSubtitles,kind:'blocked',content:'请提供可访问的仓库版本'});
  assert.equal(store.get(id).status,'failed');
  assert.equal(store.get(id).candidates.length,0);
});

test('outline and transcript share ordered chapter matching with optional subheadings', async t => {
  const {runner,id,submit,candidate,store,run_id} = start(t,'00:00.000 --> 00:01.000\n这是一段原话。');
  const outline = '我们分两段看。\n1．入口：缓存\n先查副本。\n2) **返回结果**\n最后返回。';
  const titles = outlineEntries(outline).map(entry => entry.heading);
  assert.deepEqual(titles,['入口：缓存','返回结果']);
  assert.deepEqual(chapterIndexes(titles,['1) 入口，缓存！','示例','2．返回结果']),[0,2]);
  assert.deepEqual(chapterIndexes(['C++'],['C']),[]);
  assert.deepEqual(outlineEntries('1. **入口**\n2. 返回结果\n最后返回。'),[]);
  const make = text => {
    const result = candidate(text,courseTranscriptPath(run_id));
    result.content = result.content.split('## 内容大纲')[0] + '## 内容大纲\n' + outline;
    return result;
  };
  for (const invalid of ['## 入口缓存\n正文','## 返回结果\n正文\n## 入口缓存\n正文','## 入口缓存\n正文\n## 返回结果\n']) {
    assert.throws(() => submit(make(invalid)), {code:'READING_FORMAT'});
  }
  submit(make('## 1) 入口，缓存！\n先查副本。\n## 示例\n以请求为例。\n## 2．返回结果\n最后返回。'));
  await runner.jobs.get(id).done;
  assert.equal(store.get(id).stage,2);
});

for (const extraFile of [false,true]) test('automatic reading repair before topic handoff: ' +
    (extraFile ? 'extra attachment' : 'raw subtitle dump'), async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-structure-'));
  const store = new TaskStore(root);
  const runner = new HostRunner({store,repositoryRoot});
  t.after(async () => {await runner.close(); fs.rmSync(root,{recursive:true,force:true});});
  const task = store.start(store.create({course_material:'00:00.000 --> 00:01.000\n这是一段原话。'}).task_id);
  let calls = 0;
  runner.executeHermes = async ({stage},{prompt}) => {
    calls++;
    assert.match(prompt,/优先沿用原有章节标题/);
    assert.match(prompt,/合并字幕断行/);
    if (calls > 1) assert.match(prompt,/请修订工作目录.*\n.*上次提交.*开篇.*artifacts/s);
    const file = courseTranscriptPath(stage.runId);
    const artifacts = [file];
    if (extraFile && calls === 1) {
      fs.writeFileSync(path.join(stage.workspace,'content.md'),'单独的章节总结');
      artifacts.push('content.md');
    }
    if (extraFile && calls === 2) assert.ok(prompt.includes('artifacts 只填 '+JSON.stringify([file])));
    fs.writeFileSync(path.join(stage.workspace,file),calls < 3 ? '这是一段\n原话' : '## 开篇\n\n这是一段原话。');
    return {model:'fixture',agentId:'reader-'+calls,result:{kind:'candidate',summary:'已整理',
      content:'**内容名称**：开场视频\n**一句话介绍**：介绍本期主题。\n\n## 内容大纲\n1. **开篇**\n   主讲人提出本期问题。',
      choices:[],artifacts}};
  };
  runner.launch(task,{hermes:{model:'fixture'}});
  await runner.jobs.get(task.task_id).done;
  const saved = store.get(task.task_id);
  assert.equal(calls,3);
  assert.equal(saved.stage,2);
  assert.equal(saved.candidates.length,1);
  assert.equal(saved.candidates[0].agent_id,'reader-3');
});
