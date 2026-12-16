import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {stopProcess} from './stage-runner.mjs';

// Start a new CLI session per invocation. The host controls the executable and model.
// Never echo stderr, tool arguments, model output or source material to task events.
export async function runHermes(job, {prompt, model, progress}) {
  const {workspace,agent} = job.stage;
  const args = ['chat','--oneshot','--format','stream-json','--query-file','-',
    '--toolsets', agent.role === 'topic_planner' ? 'file' : 'file,web', '--ignore-rules'];
  if (model) args.push('--model',model);
  const child = spawn('hermes',args,{cwd:workspace,windowsHide:true,detached:process.platform !== 'win32',
    stdio:['pipe','pipe','pipe']});
  job.child = child;
  let final, actual, reason = '', count = 0;
  function diagnose(text) {
    if (/unauthorized|invalid api key|401 Unauthorized|authentication failed/i.test(text)) reason = '请检查 Hermes 的模型登录或密钥配置';
    else if (/not a valid model|model.*(not found|not available|does not exist)|no endpoints found|invalid model/i.test(text)) reason = '请检查 Hermes 当前配置是否支持所选模型';
    else if (/timeout|connection refused|connection error|network is unreachable/i.test(text)) reason = '请检查 Hermes 与模型服务的连接';
    else if (/rate limit|insufficient credits|quota exceeded/i.test(text)) reason = '请检查模型服务限额';
  }
  child.stderr.setEncoding('utf8');
  child.stderr.on('data',diagnose);
  child.stdin.on('error',()=>{});
  const lines = createInterface({input:child.stdout});
  lines.on('line', line => {
    let e;
    try {e = JSON.parse(line);} catch { return; }
    if (e?.type === 'system' && e.subtype === 'init') actual = e.model;
    if (e?.type === 'result') { final = e; if (e.error) diagnose(e.error); }
    if (e?.type === 'tool_use' && !job.stopped && ++count <= 30)
      progress(e.name === 'write_file' ? 'Hermes 正在保存整理结果' : 'Hermes 正在查阅资料', 'hermes-tool-'+count);
  });
  child.stdin.end(prompt);
  const code = await new Promise((resolve,reject) => {
    const timer = setTimeout(() => {
      reason = '本次执行超时';
      stopProcess(child);
      const force = setTimeout(()=>stopProcess(child,'SIGKILL'),2000);
      child.once('close',()=>clearTimeout(force));
    }, 15*60_000);
    child.once('error',err=>{clearTimeout(timer);reject(Error('无法启动 Hermes CLI，请检查安装和 PATH（'+err.code+'）'));});
    child.once('close',code=>{clearTimeout(timer);resolve(code);});
  });
  if (job.stopped) throw Error('已停止执行');
  if (code !== 0 || !final || final.exit_code !== 0 || final.error) {
    diagnose(final?.text || '');
    throw Error('Hermes 执行失败。'+(reason || '请检查 Hermes CLI 的模型与连接配置'));
  }
  if (!final.session_id) throw Error('Hermes 未返回独立会话 ID，请检查 CLI 版本');
  if (model && actual && actual !== model) throw Error('Hermes 返回的模型与所选模型不一致');
  let result;
  try {result = JSON.parse(final.text.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));}
  catch {throw Error('Hermes 未返回本阶段所需的 JSON，请重试');}
  return {result, agentId:final.session_id, model:actual || model};
}
