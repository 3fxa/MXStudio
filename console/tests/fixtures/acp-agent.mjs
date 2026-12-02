import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const mode = process.argv[2] || 'normal';
const pending = new Map();
let sequence = 0, sessions = 0, promptId, sessionId;
const send = value => process.stdout.write(JSON.stringify({jsonrpc:'2.0', ...value})+'\n');
const request = (method, params) => new Promise((resolve, reject) => {
  const id = 'agent-'+(++sequence);
  pending.set(id, {resolve, reject}); send({id, method, params});
});
const notify = update => send({method:'session/update', params:{sessionId, update}});
const result = {kind:'candidate', summary:'阶段已完成', content:'我们用缓存命中解释这个机制。', choices:[], artifacts:[]};
async function handle(message) {
  if (!message.method) {
    const handler = pending.get(message.id);
    if (handler) { pending.delete(message.id); message.error ? handler.reject(Error('denied')) : handler.resolve(message.result); }
    return;
  }
  if (message.method === 'initialize') {
    if (mode === 'bad-wire') { process.stdout.write('invalid protocol\n'); return; }
    send({id:message.id, result:{protocolVersion:mode === 'version' ? 999 : 1, agentCapabilities:{}, agentInfo:{name:'fixture',version:'1'}}});
  } else if (message.method === 'session/new') {
    sessionId = 'fixture-session-' + (++sessions);
    send({id:message.id, result:{sessionId, modes:{currentModeId:'default', availableModes:[{id:'default',name:'Default'}]}}});
  } else if (message.method === 'session/set_mode') send({id:message.id,result:{}});
  else if (message.method === 'session/cancel') {
    fs.writeFileSync('cancelled.txt', 'yes');
    send({id:promptId, result:{stopReason:'cancelled'}});
  } else if (message.method === 'session/prompt') {
    promptId = message.id;
    const prompt = message.params.prompt[0].text;
    if (sessions > 1) {
      const titles = JSON.parse(prompt.split('\n').at(-1));
      if (prompt.includes('课程专有正文') || titles.length !== 10) throw Error('blind review received task context');
      const reviews = titles.map((title, index) => ({
        index:index+1, plain_language:true, understood_as:'复述 '+title, feedback:'',
      }));
      notify({sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify({reviews})}});
      send({id:message.id, result:{stopReason:'end_turn'}});
      return;
    }
    const stage = Number(prompt.match(/只执行第 (\d) 步/)[1]);
    const base = {sessionId};
    notify({sessionUpdate:'tool_call',toolCallId:'one',title:'Do not relay secret command',kind:'edit',status:'in_progress'});
    if (mode === 'crash') process.exit(4);
    if (mode === 'oversize') { notify({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'x'.repeat(210000)}}); return; }
    if (mode === 'scope') {
      const rejected = [];
      for (const params of [
        {path:path.resolve('../task.json'), content:'corrupt'},
        {path:path.resolve('wrong-session.txt'),content:'corrupt',sessionId:'wrong'},
      ]) {
        try { await request('fs/write_text_file', {...base,...params}); rejected.push(false); } catch { rejected.push(true); }
      }
      try { await request('fs/read_text_file', {...base,path:path.resolve('../task.json')}); rejected.push(false); } catch { rejected.push(true); }
      fs.writeFileSync('scope.json', JSON.stringify(rejected));
    }
    if (mode === 'permission') {
      const permission = await request('session/request_permission', {...base,toolCall:{toolCallId:'one'},options:[
        {optionId:'always',name:'Always',kind:'allow_always'}, {optionId:'yes',name:'Once',kind:'allow_once'}, {optionId:'no',name:'Deny',kind:'reject_once'}]});
      fs.writeFileSync('permission.json', JSON.stringify(permission));
    }
    if (stage === 2) {
      result.choices = Array.from({length:10}, (_, index) => '标题 '+(index+1));
      result.choice_details = result.choices.map(() => '课程专有正文的摘要。');
      result.choice_tags = result.choices.map(() => '原理');
      result.choice_sources = result.choices.map(() => '课程第 2 节');
    }
    if (stage === 4) {
      await request('fs/write_text_file', {...base,path:path.resolve('narration.md'),content:'# 口播稿\n我们用缓存命中解释这个机制。\n'});
      const read = await request('fs/read_text_file', {...base,path:path.resolve('narration.md'),line:2,limit:1});
      if (!read.content.includes('缓存命中')) throw Error('line read failed');
      result.artifacts = ['narration.md'];
    }
    if (stage === 5) {
      const directory = fs.readdirSync('style-references')[0];
      result.choices = ['工程蓝图','扁平插画','编辑拼贴'];
      result.artifacts = ['a_t4.00.png','b_t4.00.png','c_t4.00.png'].map(name => 'style-references/'+directory+'/'+name);
    }
    const outputPath = prompt.match(/结果 JSON 写入 (.+?)，然后/)[1];
    if (mode !== 'text-only') fs.writeFileSync(outputPath, mode === 'invalid' ? 'not json' : JSON.stringify(result));
    if (mode === 'hang') return;
    notify({sessionUpdate:'agent_message_chunk',content:{type:'text',text:mode === 'text-only' ? JSON.stringify(result).slice(0,20) : '文件已保存。'}});
    if (mode === 'text-only') notify({sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify(result).slice(20)}});
    notify({sessionUpdate:'tool_call_update',toolCallId:'one',status:'completed'});
    send({id:message.id, result:{stopReason:mode === 'incomplete' ? 'max_tokens' : 'end_turn'}});
  }
}
createInterface({input:process.stdin}).on('line', line => {
  handle(JSON.parse(line)).catch(error => { console.error(error.message); process.exit(5); });
});
