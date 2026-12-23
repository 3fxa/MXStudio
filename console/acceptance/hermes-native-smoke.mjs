import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {TaskStore} from '../scripts/agent-store.mjs';
import {HostRunner} from '../scripts/host-runner.mjs';

const directory = process.argv[2] && path.resolve(process.argv[2]);
if (!directory || fs.existsSync(directory)) throw Error('请提供不存在的隔离验收目录');
const store = new TaskStore(directory);
const runner = new HostRunner({store,repositoryRoot:path.resolve(import.meta.dirname,'../..')});
const id = store.create({progression:'manual',inputs:[{type:'topic',content:'解释缓存命中与未命中，用书桌和书架举例'}],
  request:'通信验收：只写两句、80字以内的中文口播。无需检索、配音、视频或委派。'}).task_id;
store.continue(id,{run_id:null,revision:0});
const phases = [];
async function execute() {
  const task = store.start(id);
  const started = Date.now();
  runner.launch(task,{hermes:{}});
  const job = runner.jobs.get(id);
  const pid = job.child?.pid;
  assert.ok(pid);
  await job.done;
  const saved = store.get(id);
  assert.equal(saved.status,'complete',saved.error);
  assert.ok(saved.candidates.at(-1).artifacts.some(item => item.path === 'narration.md'));
  assert.ok(saved.hermes_sessions.main);
  phases.push({pid,elapsed_ms:Date.now()-started,run_id:saved.run_id,session:saved.hermes_sessions.main,candidate:saved.candidates.at(-1).candidate_id});
  return saved;
}
try {
  const first = await execute();
  store.feedback(id,{run_id:first.run_id,revision:first.revision,target_stage:4,message:'保留书桌和书架的例子，最后加上“这就是缓存命中”。仍只写两句。'});
  const revised = await execute();
  assert.equal(phases[0].pid,phases[1].pid);
  assert.equal(phases[0].session,phases[1].session);
  assert.notEqual(phases[0].candidate,phases[1].candidate);
  assert.match(revised.candidates.at(-1).content,/这就是缓存命中/);
  fs.writeFileSync(path.join(directory,'verification.json'),JSON.stringify({schema_version:1,passed:true,task_id:id,phases},null,2));
  console.log(JSON.stringify({passed:true,directory,task_id:id,phases},null,2));
} finally {await runner.close();}
