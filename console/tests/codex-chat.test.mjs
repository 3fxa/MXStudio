import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskStore } from '../scripts/agent-store.mjs';
import { ChatService } from '../scripts/codex-chat.mjs';

test('chat reuses a thread, streams replies and provides undo with conflict protection', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mxstudio-chat-test-'));
  const stub=path.join(dir,'codex-stub.mjs');
  fs.writeFileSync(stub,`
    import fs from 'node:fs'; import readline from 'node:readline';
    const send = m => process.stdout.write(JSON.stringify(m)+'\\n');
    const rl=readline.createInterface({input:process.stdin});
    for await (const line of rl) {
      const m=JSON.parse(line); if (!m.id) continue;
      if (m.method==='initialize') send({id:m.id,result:{}});
      if (m.method==='thread/start') send({id:m.id,result:{thread:{id:'thread-test'}}});
      if (m.method==='thread/resume') { if (m.params.threadId!=='thread-test') process.exit(2); send({id:m.id,result:{}}); }
      if (m.method==='turn/start') {
        fs.writeFileSync('workbench.txt',fs.readFileSync('workbench.txt','utf8')+' edited');
        send({id:m.id,result:{turn:{id:'turn-test'}}});
        send({method:'item/agentMessage/delta',params:{threadId:'thread-test',turnId:'turn-test',delta:'已'}});
        send({method:'item/agentMessage/delta',params:{threadId:'thread-test',turnId:'turn-test',delta:'修改'}});
        send({method:'turn/completed',params:{threadId:'thread-test',turn:{id:'turn-test',status:'completed'}}});
      }
    }
  `);
  const previous=process.env.XIXI_CODEX_BIN; process.env.XIXI_CODEX_BIN=stub;
  t.after(()=>{ if (previous===undefined) delete process.env.XIXI_CODEX_BIN; else process.env.XIXI_CODEX_BIN=previous; fs.rmSync(dir,{recursive:true,force:true}); });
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
