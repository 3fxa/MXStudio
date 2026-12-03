import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const mode = process.argv[2] || 'normal';
const pending = new Map();
let sequence = 0, sessions = 0, promptId, sessionId;
let model, effort, fast;
function modelOptions() {
  const select = (id, category, currentValue, values) => ({id, category, name:id, type:'select', currentValue,
    options:values.map(value => ({value, name:value}))});
  return [select('model', 'model', model, ['fixture-fast', 'fixture-standard']),
    select('reasoning_effort', 'thought_level', effort, model === 'fixture-fast' ? ['low', 'high'] : ['low']),
    ...(model === 'fixture-fast' ? [select('fast-mode', 'speed', fast, ['off', 'on'])] : [])];
}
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
    [model, effort, fast] = ['fixture-fast', 'low', 'off'];
    send({id:message.id, result:{sessionId, modes:{currentModeId:'default', availableModes:[{id:'default',name:'Default'}]},
      ...(mode === 'settings' ? {configOptions:modelOptions()} : {})}});
  } else if (message.method === 'session/set_config_option') {
    const {configId, value} = message.params;
    if (configId === 'model') [model, effort, fast] = [value, 'low', 'off'];
    if (configId === 'reasoning_effort') effort = value;
    if (configId === 'fast-mode') fast = value;
    send({id:message.id, result:{configOptions:modelOptions()}});
  } else if (message.method === 'session/set_mode') send({id:message.id,result:{}});
  else if (message.method === 'session/cancel') {
    fs.writeFileSync('cancelled.txt', 'yes');
    send({id:promptId, result:{stopReason:'cancelled'}});
  } else if (message.method === 'session/prompt') {
    promptId = message.id;
    const prompt = message.params.prompt[0].text;
    if (sessions > 1) {
      const payload = JSON.parse(prompt.split('\n').at(-1));
      if (mode === 'topic-revision' && !Array.isArray(payload)) {
        if (!prompt.includes('主 Agent') || payload.edit.length !== 1 || payload.edit[0].index !== 1)
          throw Error('unexpected topic edit');
        notify({sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify({
          revisions:[{index:1,title:'改写后更具体的标题',detail:'说明要讲的具体机制。'}],
        })}});
        send({id:message.id, result:{stopReason:'end_turn'}});
        return;
      }
      const titles = payload;
      if (prompt.includes('课程专有正文') || titles.length !== result.choices.length) throw Error('blind review received unexpected context');
      const reviews = titles.map((title, index) => {
        const pass = mode !== 'topic-revision' || index > 0;
        return {index:index+1, plain_language:pass, understood_as:'复述 '+title, feedback:pass ? '' : '标题不够具体'};
      });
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
      const count = Number(prompt.match(/恰好 (\d+) 个不同的标题/)[1]);
      result.choices = Array.from({length:count}, (_, index) => '标题 '+(index+1));
      result.choice_details = result.choices.map(() => '解释课程中的原理。用一个例子说明它如何发挥作用。');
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
    if (stage === 6 && prompt.includes('代表性动态短段')) {
      fs.mkdirSync('motion/fixture', {recursive:true});
      fs.writeFileSync('motion/fixture/scene.js', 'export function createScene({ctx,width,height}) { return {render(t) {ctx.clearRect(0,0,width,height);ctx.fillRect(t*5,0,20,20);}}; }');
      fs.writeFileSync('motion/fixture/portrait_3_4.json', JSON.stringify({schema_version:2,engine:'mx-studio',width:96,height:128,fps:4,
        scene:'motion/fixture/scene.js',assets:[],shots:[{name:'缓存',seconds:1,captions:[[0,1,'缓存减少重复计算。']]}]}));
      result.artifacts = ['motion/fixture/portrait_3_4.json','motion/fixture/scene.js'];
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
