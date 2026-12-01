import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskStore } from '../scripts/agent-store.mjs';
import { ChatService } from '../scripts/hermes-chat.mjs';

test('chat reuses a thread, streams replies and provides undo with conflict protection', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-chat-test-'));
  const stub=path.join(dir,'codex-stub.mjs');
  fs.writeFileSync(stub,`
    import fs from 'node:fs';
    const request = JSON.parse(fs.readFileSync(0,'utf8'));
    if (request.history.length && request.session_id !== 'thread-test') process.exit(2);
    fs.writeFileSync('workbench.txt', fs.readFileSync('workbench.txt','utf8')+' edited');
    const send = event => console.log(JSON.stringify(event));
    send({type:'text',text:'已'}); send({type:'text',text:'修改'});
    send({type:'result',text:'已修改',session_id:'thread-test'});
  `);
  const previous=process.env.MXSTUDIO_HERMES_WORKER; process.env.MXSTUDIO_HERMES_WORKER=stub;
  t.after(()=>{ if (previous===undefined) delete process.env.MXSTUDIO_HERMES_WORKER; else process.env.MXSTUDIO_HERMES_WORKER=previous; fs.rmSync(dir,{recursive:true,force:true}); });
  const store=new TaskStore(path.join(dir,'tasks')); const task=store.create({request:'test'});
  const chat=new ChatService(store); t.after(()=>chat.close());
  const id=task.task_id;
  assert.deepEqual(chat.view(id).workspace,{content:'',version:1});
  assert.deepEqual(chat.save(id,{content:'原文',version:1}).workspace,{content:'原文',version:2});
  assert.throws(()=>chat.save(id,{content:'冲突',version:1}),/已更新/);
  const run = message => new Promise((resolve,reject)=>{
    const events=[];
    chat.start(id,{message,version:chat.view(id).workspace.version},event=>{
      events.push(event);
      if (event.type==='error') reject(Error(event.message));
      if (event.type==='done') resolve(events);
    });
    assert.throws(()=>chat.save(id,{content:'并发',version:2}),/正在处理/);
  });
  const first=await run('请编辑');
  assert.equal(first.filter(e=>e.type==='delta').map(e=>e.text).join(''),'已修改');
  assert.equal(chat.view(id).workspace.content,'原文 edited');
  const resumed=await run('继续');
  assert.equal(resumed.at(-1).workspace.content,'原文 edited edited');
  assert.equal(chat.view(id).messages.length,4);
  assert.equal(chat.undo(id,{version:chat.view(id).workspace.version}).workspace.content,'原文 edited');
  assert.equal(chat.undo(id,{version:chat.view(id).workspace.version}).workspace.content,'原文');
});
