import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskStore, digest } from '../scripts/agent-store.mjs';
import { prepareStage, freezeFinalSubmission } from '../scripts/stage-runner.mjs';
import { HostRunner } from '../scripts/host-runner.mjs';
import { auditVideo, lunaModel } from '../scripts/luna-runner.mjs';
import { resolveBoard } from '../scripts/storyboard.mjs';
import { checkStoryboard } from '../scripts/check-storyboard.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const text = ['“放学后我想去……”你会怎么接？','你可能猜操场，也可能猜图书馆。','要是我先说，我得去借本书呢？','这时候，图书馆就更有可能了。','语言模型续写时也会参考前文。','它给下一块可能出现的文字分配概率。','假设这一轮，它选中了图书馆。','它就把这个词块接在原句后面。','再根据新的上文，预测下一块。','一轮接一轮，答案就写出来了。'];
function fixture(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(),'mx-board-'));
  t.after(() => fs.rmSync(data,{force:true, recursive:true}));
  const store = new TaskStore(data);
  const created = store.create({goal:'video',inputs:[{type:'narration',content:text.join('\n\n')}],audio_mode:'silent'});
  return {store,id:created.task_id};
}
const choice = {kind:'choice',items:['放学后我想去','操场','图书馆']};
const sample = {schema_version:1, theme:{gold:'#ffc64b'}, shots:[
  {...choice,id:'places',from:1,through:2,actor:'opening'},
  {kind:'custom',id:'explain',from:5,through:6,items:['候选概率'],module:'custom/clue.js'},
  {id:'append',from:7,through:8,kind:'sequence',items:['放学后','我想去','图书馆']},
]};
const full = {schema_version:1,duration:30,shots:[
  {sample:'places'}, {...choice,through:4,focus:3,cue:'更有可能',actor:'inspiration'},
  {sample:'explain'}, {sample:'append'},
  {through:10,kind:'sequence',items:['放学后','我想去','图书馆','借','书'],add:2},
]};
const candidate = {kind:'candidate',summary:'测试镜头',content:'预览',choices:[],artifacts:['storyboard.json']};
test('only the declared voice directory is shorthand and its required files are still validated', t => {
  const {store,id} = fixture(t);
  const task=store.start(id);
  task.plan.audio_mode='generate';
  const stage=prepareStage(task,store,root);
  const workspace=store.workspace(id);
  fs.mkdirSync(path.join(workspace,'voice'));
  const board={...sample,voice_bundle:'voice'};
  fs.writeFileSync(path.join(workspace,'storyboard.json'),JSON.stringify(board));
  const submit=name=>freezeFinalSubmission({...candidate,artifacts:[name,'storyboard.json']},
    {...stage,requiredArtifacts:[]});
  assert.throws(()=>submit('voice'),/voice\.wav/);
  fs.mkdirSync(path.join(workspace,'extra'));
  assert.throws(()=>submit('extra'),/不是文件/);
  fs.writeFileSync(path.join(workspace,'storyboard.json'),JSON.stringify({...board,voice_bundle:'../outside'}));
  assert.throws(()=>submit('../outside'),/配音目录/);
});

test('the compiler freezes a mixed sample and restores independent cue ranges, modules and theme', t => {
  const {store,id} = fixture(t);
  const workspace = store.workspace(id);
  const draft = board => fs.writeFileSync(path.join(workspace,'storyboard.json'), JSON.stringify(board));
  fs.mkdirSync(path.join(workspace,'custom'));
  const js = path.join(workspace,'custom/clue.js');
  fs.writeFileSync(js, 'export function draw({item}) {item(0,0,0,260,90)}');
  const original = digest(fs.readFileSync(js));
  const run = store.start(id);
  const stage = prepareStage(run,store,root);
  assert.match(stage.prompt,/storyboard-format/);
  draft({...sample, shots:sample.shots.map(s=>({...s,kind:'flow',items:['单项']}))});
  assert.throws(()=>checkStoryboard(workspace), /第 1 镜.*\n第 2 镜.*\n第 3 镜/);
  draft(sample);
  assert.equal(checkStoryboard(workspace, {excerpt:true}), [0,4,6].map(i=>text[i]+text[i+1]).join('\n\n'));
  assert.deepEqual(checkStoryboard(workspace).ranges.map(r=>r[1]),[1,5,7]);
  const {result,artifactRoot} = freezeFinalSubmission(candidate,{...stage,requiredArtifacts:[]});
  const manifest = (directory, task) => JSON.parse(fs.readFileSync(path.join(directory,'motion',task.run_id,'portrait_3_4.json')));
  const plan = manifest(artifactRoot, run);
  assert.equal(plan.shots.length,3);
  assert.equal(plan.shots[0].visual.actor,'opening');
  assert.deepEqual(plan.shots[0].visual.illustrations,['school','playground','library']);
  assert.equal(plan.shots[1].visual.cut,true);
  const revision = '123-abcdef01', folder = path.join(store.directory(id),'preview',run.run_id,'portrait_3_4','.showreel-progress');
  const project = path.join(folder,'revisions',revision,'project');
  fs.mkdirSync(project,{recursive:true});
  fs.writeFileSync(path.join(project,'index.html'), 'preview');
  fs.writeFileSync(path.join(folder,'status.json'), JSON.stringify({preview:{id:revision,stage:'scenes'}}));
  const waiting = store.result(id,run.run_id,result,{previewRun:run.run_id,revisions:{portrait_3_4:revision},outputs:[]},{artifactRoot});
  assert.equal(waiting.status,'waiting');
  store.answer(id, waiting.candidate);
  const film = store.start(id);
  const second = prepareStage(film,store,root);
  fs.writeFileSync(js,'invalid new module');
  draft({...full,theme:{gold:'#abcdef'}});
  assert.throws(()=>checkStoryboard(workspace),/配色/);
  draft(full);
  const final = freezeFinalSubmission(candidate,{...second,requiredArtifacts:[]});
  assert.equal(digest(fs.readFileSync(path.join(final.artifactRoot,'custom/clue.js'))),original);
  const movie = manifest(final.artifactRoot,film);
  assert.deepEqual(movie.theme,plan.theme);
  assert.deepEqual(movie.shots.map(s=>s.through),[2,4,6,8,10]);
  assert.equal(movie.shots[2].visual.cut,undefined);
  assert.equal(movie.shots.reduce((n,s)=>n+Math.round(s.seconds*24),0),720);
  assert.deepEqual(movie.shots.flatMap(s=>s.captions.map(c=>c[2])), text);
  store.repair(id,film.run_id,'调整说明镜头');
  const next = store.start(id);
  prepareStage(next,store,root);
  draft({}); // Local edits must not leak into a repair of a submitted board.
  const patch = 'changes.json';
  const change = shots => fs.writeFileSync(path.join(workspace,patch),JSON.stringify({shots}));
  change({explain:{kind:'flow',items:['前文','估计','概率']}});
  const repaired = checkStoryboard(workspace,{patch});
  assert.deepEqual(repaired.shots.filter((_,i)=>i!==2), full.shots.filter((_,i)=>i!==2));
  assert.equal(repaired.shots[2].replace,'explain');
  draft(repaired);
  assert.deepEqual(checkStoryboard(workspace).ranges[2],['explain',5,6]);
  change({missing:choice});
  assert.throws(()=>checkStoryboard(workspace,{patch}), /没有找到镜头/);
  change({places:{...choice,through:4}});
  assert.throws(()=>checkStoryboard(workspace,{patch}), /时长和口播范围/);
});
test('shots cannot overlap, skip the ending or silently omit approved designs', () => {
  const cues = text.map(text=>({text}));
  assert.throws(()=>resolveBoard({...sample,shots:sample.shots.slice(0,2)},cues,false),/三个/);
  assert.throws(()=>resolveBoard({...sample,shots:[sample.shots[0], {...sample.shots[1],from:2},sample.shots[2]]},cues,false),/重叠/);
  assert.throws(()=>resolveBoard({...full,shots:full.shots.slice(0,-1)},cues,true,sample),/未覆盖/);
  assert.throws(()=>resolveBoard({shots:[{through:10}]},cues,true,sample),/缺少关键镜头/);
  assert.throws(()=>resolveBoard({shots:[{sample:'append',from:1,through:2}]},cues,true,sample),/顺序引用/);
});
test('Luna may take an unclaimed host stage once, never an already claimed one', async t => {
  for (const claimed of [false,true]) {
    const {store,id} = fixture(t);
    const task = store.start(id);
    const runner = new HostRunner({store,repositoryRoot:root});
    runner.executeLuna = async () => ({...candidate,kind:'blocked'});
    runner.launch(task);
    await runner.jobs.get(id).done;
    assert.throws(() => runner.takeWithLuna(task,'stale'), /已更新/);
    if (claimed) {
      assert.equal(runner.read(id).model,null);
      assert.throws(() => runner.takeWithLuna(task,task.run_id), /已被领取/);
      await runner.stop(id);
      continue;
    }
    runner.takeWithLuna(task,task.run_id);
    assert.equal(runner.read(id),null);
    assert.throws(() => runner.takeWithLuna(task,task.run_id), /已被领取/);
    await runner.jobs.get(id).done;
    assert.equal(store.get(id).execution_model,lunaModel);
  }
});
test('automatic Luna holds the job exclusively and stops after two unsuccessful repairs', async t => {
  const {store,id} = fixture(t);
  const runner = new HostRunner({store,repositoryRoot:root});
  runner.executeLuna = async () => ({...candidate,artifacts:[]});
  for (let i=0;i<3;i++) {
    const task = store.start(id);
    runner.launch(task,{automaticLuna:true});
    assert.equal(runner.read(id),null);
    await runner.jobs.get(id).done;
    const result = store.get(id);
    assert.equal(result.execution_model,lunaModel);
    assert.equal(result.status,i===2?'failed':'idle');
    assert.equal(result.decisions.length,0);
  }
  assert.match(store.get(id).error,/两轮自动返修/);
});
test('independent visual audit receives bounded verified frames and preserves repair evidence', async t => {
  const {store,id} = fixture(t);
  const task=store.start(id);
  const stage=prepareStage(task,store,root);
  const plan = 'motion/' + task.run_id + '/' + task.formats[0] + '.json';
  const file = path.join(stage.runDir, 'submission/files', plan);
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, JSON.stringify({shots:[{id:'alternatives',visual:choice,captions:[[0,1,text[1]]]}]}));
  const review_frames=Array.from({length:29},(_,index)=>{
    fs.writeFileSync(path.join(stage.runDir,index+'.png'),'fixture');
    return {format:task.formats[0],path:'runs/'+task.run_id+'/'+index+'.png',
      shot:'shot-'+index,position:'s'+(index+1),start_seconds:index,end_seconds:index+1};
  });
  task.feedback=[{target_stage:task.stage,shot:'shot-24',time_seconds:23.7,message:'核对两组独立关系'}];
  task.auto_repair={attempt:1,message:'shot-9 需核对高亮'};
  const audit=await auditVideo({stage},task,{review_frames},{...candidate,artifacts:['storyboard.json',plan]},async (_,input)=>{
    assert.equal(input.review,true);
    assert.equal(input.images.length,12);
    const indices=input.images.map(file=>Number(path.basename(file,'.png')));
    assert.equal(new Set(indices).size,12);
    assert.deepEqual(indices,[...indices].sort((a,b)=>a-b));
    for (const index of [0,9,23,24,28]) assert.ok(indices.includes(index));
    assert.match(input.prompt,/shot-9 需核对高亮/);
    assert.match(input.prompt,/本轮冻结的最终分镜清单/);
    assert.match(input.prompt,/不要求覆盖全文/);
    assert.ok(input.prompt.includes(text[0]));
    assert.match(input.prompt, /"id":"alternatives","kind":"choice"/);
    return {decision:'repair',summary:'请复核最后一个镜头'};
  });
  assert.equal(audit.decision,'repair');
  assert.equal(audit.samples,12);
});
