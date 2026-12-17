import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { zipSync } from 'fflate';
import { TaskStore, digest, readNarration, selectedCandidate } from '../scripts/agent-store.mjs';
import { createTaskPlan, rewindPlan } from '../scripts/task-plan.mjs';
import { HostRunner } from '../scripts/host-runner.mjs';
import { taskSession } from '../scripts/hermes-runner.mjs';

function temporaryStore(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-artifacts-'));
  t.after(() => fs.rmSync(directory, {recursive:true, force:true}));
  return new TaskStore(directory);
}

function candidate(fields = {}) {
  return {kind:'candidate', summary:'本轮交付', content:'生成的 Markdown 正文', choices:[], artifacts:[], ...fields};
}

test('Hermes gets one correction for missing narration and reports the actual remaining gap', async t => {
  const store = temporaryStore(t);
  const {task_id:id} = store.create({goal:'narration', inputs:[{type:'topic', content:'缓存'}]});
  const runner = new HostRunner({store,repositoryRoot:path.resolve(import.meta.dirname,'../..')});
  const prompts = [];
  runner.executeHermes = async (job,{prompt}) => {
    prompts.push(prompt);
    if (prompts.length === 2) fs.writeFileSync(path.join(job.stage.workspace,'narration.md'),'本轮口播正文');
    return {agentId:'writing-session',model:'fixture',
      result:candidate({artifacts:prompts.length === 1 ? ['narration.md'] : []})};
  };
  runner.launch(store.start(id),{hermes:{model:'fixture'}});
  await runner.jobs.get(id).done;
  const task = store.get(id);
  assert.equal(prompts.length,2,task.error);
  assert.match(prompts[1],/工作目录中缺少文件 narration\.md/);
  assert.equal(task.status,'failed');
  assert.match(task.error,/提交清单中缺少附件 narration\.md/);
  assert.doesNotMatch(task.error,/草稿已保留/);
  assert.equal(task.candidates.length,0);
});

test('the requested goal plans only its needed capabilities and selected review points', () => {
  assert.equal(createTaskPlan({request:'既有调用方'}), null);
  const course = {start_from:'course', course_material:'课程资料'};
  const defaults = createTaskPlan({course_material:'正文'}).plan;
  assert.deepEqual(defaults.steps,[1,2]);
  assert.equal(defaults.goal,'topics');
  assert.deepEqual(defaults.review_points,[]);
  assert.deepEqual(rewindPlan(defaults,1),defaults);
  assert.ok(!createTaskPlan(course).plan.review_points.includes('course_outline'));
  assert.deepEqual(createTaskPlan({...course, goal:'topics'}).plan.steps, [1,2]);
  assert.deepEqual(createTaskPlan({...course, goal:'narration', review_points:[]}).plan,
    {start_from:'course', goal:'narration', steps:[1,2,3,4], review_points:['topics']});
  assert.deepEqual(createTaskPlan({...course, goal:'publishing_materials'}).plan.steps, [1,2,3,4,6,7,8,9]);
  const topic = {inputs:[{type:'topic', content:'如何复用已经计算的 KV？'}]};
  assert.deepEqual(createTaskPlan({...topic, goal:'research_plan'}).plan.steps, [3]);
  assert.deepEqual(createTaskPlan({...topic, goal:'narration'}).plan.steps, [4]);
  const narration = {inputs:[{type:'narration', content:'原稿'}], goal:'video'};
  assert.deepEqual(createTaskPlan(narration).plan,
    {start_from:'narration', goal:'video', steps:[7,8,9], review_points:['final_preview'], audio_mode:'generate'});
  assert.deepEqual(createTaskPlan({...narration, review_points:['short_preview']}).plan.steps, [6,7,8,9]);
  assert.throws(() => createTaskPlan({...narration, goal:'topics'}), /无法满足/);
  assert.throws(() => createTaskPlan({start_from:'narration', goal:'video'}), /提供口播稿/);
  assert.throws(() => createTaskPlan({...course, goal:'video', progression:'manual'}), /无法满足/);
  assert.throws(() => createTaskPlan({...topic, goal:'video', progression:'manual'}), /无法满足/);
  assert.deepEqual(createTaskPlan({...topic, goal:'narration', progression:'manual'}).plan.steps, [4]);
});

test('imported narration is preserved and can be used in a fork without past approvals', t => {
  const store = temporaryStore(t);
  const original = '\n  原稿留有空格和换行。\r\n  请保留这些内容。\n';
  const task = store.create({start_from:'narration', goal:'video', platforms:[], inputs:[{type:'narration', content:original}]});
  assert.equal(task.stage, 7);
  assert.deepEqual(task.decisions, []);
  assert.deepEqual(task.candidates, []);
  const started = store.start(task.task_id);
  const script = readNarration(started, store.directory(task.task_id));
  assert.equal(script.candidate, undefined);
  assert.equal(script.bytes.toString(), original);
  assert.equal(script.artifact.source, 'user');
  assert.equal(script.artifact.confirmation_status, 'provided');
  assert.equal(started.run_inputs[0].sha256, digest(original));
  assert.deepEqual(started.events.at(-1).input_refs, started.run_inputs);
  assert.equal(task.artifacts[0].content, undefined);

  const forkRequest = {run_id:started.run_id, revision:started.revision, target_stage:7, client_request_id:randomUUID()};
  const {task:fork} = store.fork(task.task_id, forkRequest);
  assert.deepEqual(fork.plan, task.plan);
  assert.deepEqual(fork.decisions, []);
  assert.equal(readNarration(fork, store.directory(fork.task_id)).bytes.toString(), original);
  assert.throws(() => store.fork(task.task_id, {...forkRequest, target_stage:4, client_request_id:randomUUID()}), /分叉阶段无效/);
  assert.throws(() => store.rewind(task.task_id, {...forkRequest, target_stage:4}), /返修阶段无效/);
  fs.writeFileSync(path.join(store.directory(task.task_id), script.artifact.path), '被改过的源文件');
  assert.throws(() => readNarration(started, store.directory(task.task_id)), /口播快照内容发生变化/);
});

test('course-to-topics auto-advances and completes with a list and no selected topic', t => {
  let store = temporaryStore(t);
  const task = store.create({start_from:'course', goal:'topics', course_material:'课程原文', platforms:[], formats:[]});
  const events = [];
  store.on('advanced', event => events.push(event));
  const first = store.start(task.task_id);
  const advance = store.result(task.task_id, first.run_id, candidate());
  assert.equal(advance.stage, 2);
  assert.equal(advance.status, 'idle');
  assert.equal(advance.decisions.length, 0);
  assert.equal(events[0].accepted_stage, 1);
  assert.equal(events[0].stage, 2);
  assert.equal(selectedCandidate(advance, 1).run_id, first.run_id);

  store = new TaskStore(store.root);
  assert.equal(store.get(task.task_id).events.at(-1).type, 'advanced');
  const second = store.start(task.task_id);
  const choices = Array.from({length:second.topic_count}, (_, index) => `选题 ${index + 1}`);
  const complete = store.result(task.task_id, second.run_id, candidate({choices, choice_details:choices.map(title => `${title}的知识点。`)}));
  assert.equal(complete.status, 'complete');
  assert.equal(complete.candidate, null);
  assert.deepEqual(complete.decisions, []);
  assert.ok(complete.artifacts.every(item => item.type !== 'topic'));
  const outline = complete.artifacts.find(item => item.type === 'course_outline');
  const topics = complete.artifacts.find(item => item.type === 'topics');
  assert.equal(topics.content.length, choices.length);
  assert.equal(topics.confirmation_status, 'validated');
  assert.ok(topics.dependencies.some(ref => ref.artifact_id === outline.artifact_id && ref.sha256 === outline.sha256));
});

test('rewinding an independently generated script preserves prior versions and imported inputs', t => {
  const store = temporaryStore(t);
  const task = store.create({goal:'narration', inputs:[{type:'topic', content:'缓存'}]});
  assert.equal(task.stage, 4);
  const render = text => {
    const run = store.start(task.task_id);
    fs.writeFileSync(path.join(store.workspace(task.task_id), 'narration.md'), text);
    return store.result(task.task_id, run.run_id, candidate({artifacts:['narration.md']}));
  };
  const first = render('第一稿');
  const firstScript = first.artifacts.find(item => item.type === 'narration');
  assert.equal(first.status, 'complete');
  assert.equal(firstScript.dependencies[0].artifact_id, task.artifacts[0].artifact_id);
  assert.equal(readNarration(first, store.directory(task.task_id)).candidate.stage, 4);
  const rewound = store.feedback(task.task_id, {run_id:first.run_id, revision:first.revision,
    target_stage:4, message:'继续修改口播'});
  assert.equal(rewound.artifacts.find(item => item.type === 'narration').state, 'stale');
  assert.equal(rewound.artifacts.find(item => item.type === 'topic').state, 'current');
  const second = render('第二稿');
  const secondScript = second.artifacts.find(item => item.type === 'narration' && item.state === 'current');
  assert.equal(secondScript.artifact_id, firstScript.artifact_id);
  assert.equal(secondScript.version, 2);
  assert.equal(readNarration(second, store.directory(task.task_id)).bytes.toString(), '第二稿');
  assert.equal(fs.readFileSync(path.join(store.directory(task.task_id), firstScript.path), 'utf8'), '第一稿');
  assert.throws(() => store.result(task.task_id, first.run_id, candidate()), /已结束或版本已过期/);
});

test('feedback revises an imported manual narration and Continue binds only the new version', t => {
  const store = temporaryStore(t);
  const originalText = '导入的原始稿。\r\n保留原始换行。\n';
  const task = store.create({progression:'manual', inputs:[{type:'narration', content:originalText}]});
  const id = task.task_id;
  const directory = store.directory(id);
  const original = task.artifacts[0];
  const feedback = (base, message) => store.feedback(id, {run_id:base.run_id, revision:base.revision, target_stage:4, message});
  const submit = (run, content) => {
    fs.writeFileSync(path.join(store.workspace(id), 'narration.md'), content);
    return store.result(id, run.run_id, candidate({artifacts:['narration.md']}));
  };

  const firstFeedback = feedback(task, '改一下开场');
  assert.deepEqual(firstFeedback.plan.steps, [4]);
  assert.equal(firstFeedback.feedback.at(-1).narration_source.sha256, original.sha256);
  const firstRun = store.start(id);
  assert.equal(readNarration(firstRun, directory).bytes.toString(), originalText);
  assert.deepEqual(firstRun.events.at(-1).input_refs, firstRun.run_inputs);
  const originalPath = path.join(directory, original.path);
  fs.writeFileSync(originalPath, '外部进程改过的内容');
  assert.throws(() => readNarration(firstRun, directory), /口播快照内容发生变化/);
  fs.writeFileSync(originalPath, originalText);
  const revised = submit(firstRun, '带新开场的口播稿。\n');
  const current = revised.artifacts.find(item => item.type === 'narration' && item.state === 'current');
  assert.equal(revised.status, 'complete');
  assert.equal(revised.next.goal, 'video');
  assert.equal(current.version, 2);
  assert.equal(current.dependencies[0].sha256, original.sha256);
  assert.equal(revised.artifacts[0].state, 'stale');
  assert.equal(fs.readFileSync(originalPath, 'utf8'), originalText);
  assert.equal(readNarration(revised, directory).artifact.sha256, current.sha256);

  store.continue(id, {run_id:revised.run_id, revision:revised.revision, review_points:[], audio_mode:'silent'});
  const video = store.start(id);
  assert.deepEqual(video.run_inputs.map(item => item.sha256), [current.sha256]);
  const format = video.formats[0];
  const root = path.join(directory, 'preview', video.run_id, format);
  const version = {id:'1-aaaaaaaa', directory:'.showreel-progress/revisions/1-aaaaaaaa/project', stage:'scenes'};
  fs.mkdirSync(path.join(root, version.directory), {recursive:true});
  fs.writeFileSync(path.join(root, version.directory, 'index.html'), '以前的镜头');
  fs.writeFileSync(path.join(root, '.showreel-progress', 'status.json'), JSON.stringify({preview:version}));
  const animated = store.result(id, video.run_id, candidate(), {previewRun:video.run_id, revisions:{[format]:version.id}, outputs:[]});
  const reopened = feedback(animated, '只收紧结尾');
  assert.deepEqual(reopened.plan.steps, [4]);
  assert.equal(reopened.feedback.at(-1).candidate_id, current.candidate_id);
  assert.equal(reopened.feedback.at(-1).narration_source.sha256, current.sha256);
  assert.equal(reopened.artifacts.find(item => item.type === 'editable_project').state, 'stale');
  const running = store.start(id);
  assert.equal(readNarration(running, directory).bytes.toString(), '带新开场的口播稿。\n');
  feedback(running, '仍保留上一轮开场');
  const replacement = store.start(id);
  assert.equal(readNarration(replacement, directory).artifact.sha256, current.sha256);
  assert.throws(() => submit(running, '旧执行的结果'), /已结束或版本已过期/);
  const final = submit(replacement, '保留开场，结尾已收紧。\n');
  assert.equal(final.status, 'complete');
  assert.equal(final.artifacts.find(item => item.type === 'narration' && item.state === 'current').version, 3);
});

test('feedback revising an explicit imported script retains its video goal', t => {
  const store = temporaryStore(t);
  const task = store.create({goal:'video', inputs:[{type:'narration', content:'原稿'}]});
  const id = task.task_id;
  const video = store.start(id);
  const revision = store.feedback(id, {run_id:video.run_id, revision:video.revision, target_stage:4, message:'补充一句说明'});
  assert.deepEqual(revision.plan.steps, [4,7,8,9]);
  assert.equal(revision.plan.goal, 'video');
  assert.deepEqual(revision.plan.review_points, video.plan.review_points);
  const run = store.start(id);
  assert.equal(readNarration(run, store.directory(id)).bytes.toString(), '原稿');
  fs.writeFileSync(path.join(store.workspace(id), 'narration.md'), '更新版');
  const updated = store.result(id, run.run_id, candidate({artifacts:['narration.md']}));
  assert.equal(updated.stage, 7);
  assert.equal(updated.status, 'idle');
  const next = store.start(id);
  assert.deepEqual(next.run_inputs.map(item => item.sha256), [digest('更新版')]);
});

test('a direct video fork and revision preserve validated preview inputs without adding approvals', t => {
  const store = temporaryStore(t);
  const id = store.create({goal:'video', audio_mode:'silent', inputs:[{type:'narration', content:'原稿'}]}).task_id;
  const production = store.start(id);
  const format = production.formats[0];
  const root = path.join(store.directory(id), 'preview', production.run_id, format);
  const previews = [];
  const preview = (revision, stage, final) => {
    const directory = `.showreel-progress/revisions/${revision}/project`;
    const version = {id:revision, directory, stage, final};
    fs.mkdirSync(path.join(root, directory), {recursive:true});
    fs.writeFileSync(path.join(root, directory, 'index.html'), `${stage} ${revision}`);
    previews.push(version);
    fs.writeFileSync(path.join(root, '.showreel-progress', 'status.json'), JSON.stringify({preview:version, previews}));
    return {previewRun:production.run_id, revisions:{[format]:revision}, outputs:[]};
  };
  const prepared = store.result(id, production.run_id, candidate(), preview('1-aaaaaaaa', 'scenes', false));
  const project = prepared.artifacts.find(artifact => artifact.type === 'editable_project');
  assert.equal(prepared.stage, 8);
  assert.equal(project.confirmation_status, 'validated');
  assert.equal(project.dependencies[0].artifact_id, production.artifacts[0].artifact_id);
  assert.deepEqual(prepared.decisions, []);

  const revision = store.start(id);
  const pending = store.result(id, revision.run_id, candidate(), preview('2-bbbbbbbb', 'review', true));
  assert.equal(pending.status, 'waiting');
  assert.equal(pending.artifacts.at(-1).confirmation_status, 'pending');
  assert.equal(pending.artifacts.at(-1).dependencies[0].artifact_id, project.artifact_id);
  const {task:fork} = store.fork(id, {target_stage:8, run_id:revision.run_id,
    revision:revision.revision, client_request_id:randomUUID()});
  assert.equal(selectedCandidate(fork, 7).run_id, production.run_id);
  assert.deepEqual(fork.decisions, []);
  assert.equal(fs.readFileSync(path.join(store.directory(fork.task_id), project.path), 'utf8'), 'scenes 1-aaaaaaaa');
  assert.equal(readNarration(fork, store.directory(fork.task_id)).bytes.toString(), '原稿');

  const rewound = store.feedback(id, {target_stage:7, run_id:revision.run_id, revision:revision.revision,
    message:'请调整第一个镜头', shot:'s01'});
  assert.deepEqual(rewound.accepted, []);
  assert.deepEqual(rewound.decisions, []);
  assert.equal(rewound.artifacts.find(artifact => artifact.type === 'narration').state, 'current');
  assert.ok(rewound.artifacts.filter(artifact => artifact.stage >= 7).every(artifact => artifact.state === 'stale'));
  assert.equal(rewound.feedback.at(-1).candidate_id, prepared.candidates[0].candidate_id);
});

test('the explicit outline-only route pauses at each result and saves the selected topic on Continue', t => {
  const store = temporaryStore(t);
  const task = store.create({progression:'manual', goal:'course_outline', course_material:'课程原文', platforms:[], formats:[]});
  const id = task.task_id;
  assert.deepEqual(task.plan.steps, [1]);
  assert.throws(() => store.continue(id, {run_id:null, revision:0}), /尚无可继续/);
  const started = store.start(id);
  const complete = store.result(id, started.run_id, candidate());
  assert.equal(complete.status, 'complete');
  assert.deepEqual(complete.next, {goal:'topics', stage:2});
  assert.equal(new TaskStore(store.root).get(id).next.goal, 'topics');

  const next = {run_id:complete.run_id, revision:complete.revision};
  const continued = store.continue(id, next);
  assert.equal(continued.task.status, 'idle');
  assert.equal(continued.task.next, undefined);
  assert.equal(continued.task.events.at(-1).type, 'continued');
  assert.equal(store.continue(id, next).duplicate, true);
  assert.throws(() => store.continue(id, {...next, choice:'不同的重复请求'}), /不同的继续操作/);
  const second = store.start(id);
  const choices = Array.from({length:second.topic_count}, (_, index) => `待选 ${index + 1}`);
  const topics = store.result(id, second.run_id, candidate({choices, choice_details:choices.map(choice => `${choice}相关知识点`)}));
  assert.deepEqual(topics.next, {goal:'research_plan', stage:3, choices});
  assert.throws(() => store.continue(id, {run_id:topics.run_id, revision:topics.revision}), /选择一个已有选题/);
  assert.throws(() => store.continue(id, {run_id:next.run_id, revision:next.revision - 1}), /版本已更新/);

  const research = store.continue(id, {run_id:topics.run_id, revision:topics.revision, choice:choices[2]}).task;
  const picked = research.artifacts.find(item => item.type === 'topic');
  assert.equal(picked.content, choices[2]);
  assert.equal(picked.detail, `${choices[2]}相关知识点`);
  assert.deepEqual(research.decisions, []);
  assert.equal(picked.dependencies[0].artifact_id, research.artifacts.find(item => item.type === 'topics').artifact_id);
  const researchRun = store.start(id);
  assert.ok(researchRun.run_inputs.some(ref => ref.artifact_id === picked.artifact_id));
  const result = store.result(id, researchRun.run_id, candidate());
  assert.deepEqual(result.next, {goal:'narration', stage:4});
  assert.equal(result.status, 'complete');
});

test('manual imports immediately complete their chosen public step and retain the starting point', t => {
  const store = temporaryStore(t);
  const topic = store.create({progression:'manual', inputs:[{type:'topic', content:'缓存'}]});
  assert.deepEqual(topic.next, {goal:'research_plan', stage:3});
  assert.equal(topic.stage, 2);
  assert.equal(topic.status, 'complete');
  assert.deepEqual(topic.plan.steps, []);
  const topicNext = store.continue(topic.task_id, {run_id:null, revision:0}).task;
  assert.equal(topicNext.stage, 3);

  const script = store.create({progression:'manual', inputs:[{type:'narration', content:'原稿'}], formats:[], platforms:[]});
  assert.equal(script.stage, 4);
  assert.equal(script.status, 'complete');
  assert.deepEqual(script.next, {goal:'video', stage:7});
  assert.deepEqual(script.candidates, []);
  const next = store.continue(script.task_id, {run_id:null, revision:0, formats:['landscape'], audio_mode:'silent',
    review_points:['short_preview']}).task;
  assert.equal(next.stage, 6);
  assert.deepEqual(next.plan.steps, [6,7,8,9]);
  assert.deepEqual(next.formats, ['landscape']);
  assert.equal(next.plan.audio_mode, 'silent');
  assert.deepEqual(next.decisions, []);
  assert.equal(readNarration(next, store.directory(next.task_id)).bytes.toString(), '原稿');
});

test('Hermes resumes for publishing copy after video, keeps the exact MP4 and respects the manual video stop on rewind', async t => {
  const store = temporaryStore(t);
  const script = store.create({progression:'manual', inputs:[{type:'narration', content:'原稿'}]});
  const id = script.task_id;
  store.continue(id, {run_id:null, revision:0, audio_mode:'silent', review_points:[]});
  const production = store.start(id);
  const format = production.formats[0];
  const root = path.join(store.directory(id), 'preview', production.run_id, format);
  const previews = [];
  const preview = (id, stage, final) => {
    const directory = `.showreel-progress/revisions/${id}/project`;
    const item = {id, directory, stage, final};
    fs.mkdirSync(path.join(root, directory), {recursive:true});
    fs.writeFileSync(path.join(root, directory, 'index.html'), `${stage} ${id}`);
    previews.push(item);
    fs.writeFileSync(path.join(root, '.showreel-progress', 'status.json'), JSON.stringify({preview:item, previews}));
    return {previewRun:production.run_id, revisions:{[format]:id}, outputs:[]};
  };
  store.result(id, production.run_id, candidate(), preview('1-aaaaaaaa','scenes',false));
  const review = store.start(id);
  store.result(id, review.run_id, candidate(), preview('2-bbbbbbbb','review',true));

  const name = `video-${format}.mp4`;
  const workspace = store.workspace(id);
  const video = path.join(workspace, name);
  const fixture = spawnSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=c=blue:s=60x80:d=0.2',
    '-c:v','libx264','-pix_fmt','yuv420p',video], {windowsHide:true});
  assert.equal(fixture.status, 0, fixture.stderr?.toString());
  const archive = path.join(workspace, 'MXStudio-project.zip');
  const contents = ['narration.md','source/scene.js', `source/motion/${format}.json`,
    ...['index.html','editor.json','scene.json'].map(name => `preview/${format}/${name}`)];
  fs.writeFileSync(archive, zipSync(Object.fromEntries(contents.map(name => [name, Buffer.from('fixture')]))));
  const exportRun = store.start(id);
  const delivery = store.result(id, exportRun.run_id, candidate(), {outputs:[{path:name, file:video},
    {path:'MXStudio-project.zip', file:archive}]});
  assert.deepEqual(delivery.next, {goal:'publishing_materials', stage:10});
  assert.equal(delivery.status, 'complete');
  const stage9 = selectedCandidate(delivery, 9);
  const videoFile = stage9.artifacts.find(artifact => artifact.path === name);
  store.continue(id, {run_id:delivery.run_id, revision:delivery.revision, platforms:['xhs']});
  const publish = store.start(id);
  const cover = path.join(workspace, 'cover.png');
  fs.copyFileSync(new URL('../public/motion/style-examples/a_t4.00.png', import.meta.url), cover);
  const runner = new HostRunner({store,repositoryRoot:path.resolve(import.meta.dirname,'../..')});
  taskSession(store.directory(id),'fixture').remember('writing-session');
  runner.executeHermes = async (job,{prompt}) => {
    assert.equal(job.session.id,'writing-session');
    assert.match(prompt,/copy-xhs\.md/);
    assert.match(prompt,/不登录、上传或公开发布/);
    fs.writeFileSync(path.join(workspace, 'copy-xhs.md'), '标题和正文');
    return {agentId:job.session.id,model:'fixture',result:candidate({artifacts:['copy-xhs.md']})};
  };
  let copy;
  runner.complete = async (task,job,result) => { copy = result; };
  runner.launch(publish,{hermes:{model:'fixture'}});
  await runner.jobs.get(id).done;
  assert.deepEqual(copy?.artifacts,['copy-xhs.md'],store.get(id).error);
  const fakeVideo = path.join(workspace, 'unrelated.mp4');
  fs.writeFileSync(fakeVideo, 'changed video');
  const media = file => ({outputs:[{path:name, file},{path:'cover.png', file:cover}]});
  assert.throws(() => store.result(id, publish.run_id, copy, media(fakeVideo)), /成片版本已变化/);
  const material = store.result(id, publish.run_id, copy, media(video));
  assert.equal(material.status, 'complete');
  assert.equal(material.next, undefined);
  assert.equal(selectedCandidate(material, 10).artifacts.find(artifact => artifact.path === name).sha256, videoFile.sha256);
  const packageArtifact = material.artifacts.find(artifact => artifact.type === 'publishing_materials');
  assert.ok(packageArtifact.dependencies.some(ref => ref.sha256 === videoFile.sha256));
  assert.deepEqual(material.decisions, []);

  const version = {run_id:material.run_id, revision:material.revision, target_stage:7};
  const {task:fork} = store.fork(id, {...version, client_request_id:randomUUID()});
  assert.equal(fork.plan.goal, 'video');
  assert.deepEqual(fork.plan.steps, [7,8,9]);
  const rewound = store.rewind(id, version);
  assert.equal(rewound.plan.goal, 'video');
  assert.deepEqual(rewound.plan.steps, [7,8,9]);
  assert.equal(rewound.artifacts.find(artifact => artifact.artifact_id === packageArtifact.artifact_id).state, 'stale');
  assert.equal(rewound.candidates.length, 4);
});
