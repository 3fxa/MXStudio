import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {TaskStore} from '../scripts/agent-store.mjs';
import {HostRunner} from '../scripts/host-runner.mjs';

test('Hermes automatically owns research after imported topics and releases its session', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-acp-stage-'));
  const store = new TaskStore(root);
  const runner = new HostRunner({store,repositoryRoot:path.resolve(import.meta.dirname,'../..')});
  t.after(async () => {await runner.close(); fs.rmSync(root,{recursive:true,force:true});});
  const {task_id:id} = store.create({progression:'manual',inputs:[{type:'topic',content:'缓存'}]});
  store.continue(id,{run_id:null,revision:0});
  const task = store.start(id);
  assert.equal(task.stage,3);
  let released = false;
  runner.executeHermes = async (job,{prompt}) => {
    job.closeHermes = () => {released = true;};
    assert.match(prompt,/缓存/);
    assert.match(prompt,/本阶段交付 JSON 结构/);
    return {agentId:'research',model:'fixture',result:{
      kind:'candidate',summary:'研究计划',content:'以一次缓存命中为例。',choices:[],artifacts:[]}};
  };
  runner.launch(task,{hermes:{model:'fixture'}});
  await runner.jobs.get(id).done;
  const saved = store.get(id);
  assert.equal(saved.status,'complete',saved.error);
  assert.equal(saved.candidates.at(-1).agent_id,'research');
  assert.ok(released);
});
