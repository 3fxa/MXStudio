import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { digest, safeFile } from './agent-store.mjs';

export function stageBudget(stage, env = process.env) {
  const read = (key, fallback, min, max) => {
    const value = Number(env[key] ?? fallback);
    if (!Number.isInteger(value) || value < min || value > max) throw Error('无效的阶段预算：' + key);
    return value;
  };
  return { milliseconds:read('MXSTUDIO_STAGE_TIMEOUT_MS', stage===7 ? 1200000 : [1,4].includes(stage) ? 900000 : 600000, 1000, 3600000),
    requests:read('MXSTUDIO_STAGE_MODEL_CALLS', 20, 1, 80), tools:read('MXSTUDIO_STAGE_TOOL_CALLS', 40, 1, 200) };
}

// Copy only approved bytes and project reference text into this run's read-only input area.
export function preparePluginReferences(store, task, repositoryRoot, prompt) {
  const runDir = path.join(store.directory(task.task_id), 'runs', task.run_id);
  const reference = path.join(runDir, 'references');
  fs.mkdirSync(reference, {recursive:true});
  const names = task.stage>=8 ? [] : ['docs/workflow.md','production/xixi-motion/head-motion-library/README.md','console/scripts/motion-format.md','production/voice-sync/references/workbench.md',
    'vendor/skills/motion-showreel/SKILL.md','vendor/skills/motion-showreel/references/progress.md',
    '.agents/skills/topic-to-script/references/technical-review.md',
    '.agents/skills/script-to-video/references/timeline-and-reuse.md',
    ...['integration','production','shots'].map(name=>'.agents/skills/mx-studio/references/'+name+'.md'),
    '.agents/skills/course-to-topics/references/workbench-transcript.md',
    ...['topic-to-script','script-to-video','mx-studio','voice-sync','xixi-motion'].map(name=>'.agents/skills/'+name+'/SKILL.md')];
  const copy = (name, bytes) => {
    const target = path.join(reference, name);
    fs.mkdirSync(path.dirname(target), {recursive:true}); fs.writeFileSync(target, bytes);
  };
  for (const name of names) copy('repository/'+name, fs.readFileSync(safeFile(repositoryRoot,name)));
  const index = [];
  for (const decision of task.decisions) {
    if (task.stage>=8 && !(task.stage===8?[4,7]:[2,4,8]).includes(decision.stage)) continue;
    const candidate = task.candidates.find(c=>c.candidate_id===decision.candidate_id && c.sha256===decision.sha256);
    if (!candidate) throw Error('已确认资料版本不符');
    for (const artifact of candidate.artifacts || []) {
      const relative = 'candidates/'+candidate.candidate_id+'/'+artifact.sha256;
      const bytes = fs.readFileSync(safeFile(store.directory(task.task_id),relative));
      if (digest(bytes)!==artifact.sha256) throw Error('已确认资料内容发生变化');
      copy(relative, bytes);
      index.push({stage:decision.stage, path:artifact.path, read:'reference/'+relative,
        kind:/\.(png|jpe?g)$/i.test(artifact.path)?'image-metadata-only':'file'});
      prompt = prompt.split(path.join(store.directory(task.task_id),relative)).join('reference/'+relative);
    }
  }
  // Timed subtitles are provenance, never substitute a mutable course draft.
  const course = task.decisions.find(d=>d.stage===1);
  const courseCandidate = task.candidates.find(c=>c.candidate_id===course?.candidate_id);
  if (courseCandidate) {
    const dir = path.join(store.directory(task.task_id),'runs',courseCandidate.run_id,'course');
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir).filter(n=>/\.(srt|vtt|ttml|json)$/.test(n)) : []) {
      const file = safeFile(dir,name), alias='course/'+name;
      copy(alias,fs.readFileSync(file)); prompt=prompt.split(file).join('reference/'+alias);
    }
  }
  prompt = prompt.split(repositoryRoot).join('reference/repository');
  prompt = prompt.replace('用 write_file 创建它，并核对实际路径后再返回', '将正文放入 mxstudio_submit.files，连同阶段结果一次保存并提交');
  if (task.stage===7) prompt+='\n本通道的文件工具只理解文本，PNG/JPG用于用户审核，不能当成可读取的场景代码。按确认候选的画面说明、对应SVG源码和用户的明确视觉规格制作；不要读取图片猜内容，不要扫描像素、OCR、列目录找库或探查字体/图像依赖。已有设计信息足够就直接写场景；必要构图信息确实缺失时返回blocked说明缺口。';
  const preview=task.candidates.find(c=>c.candidate_id===task.decisions.find(d=>d.stage===7)?.candidate_id);
  if (task.stage===8 && preview?.preview_run) prompt+='\n工作台已保留确认版浏览器预览供用户观看，版本为：'+JSON.stringify(preview.motion_revisions)+
    '。模型只读取下面reference/索引中的确认工程，不读取workspace外的preview目录，不把浏览器HTML当作文本工具的输入。';
  if (task.stage===8) prompt+='\n第8步不提供终端权限，也不要求额外读取制作Skill。只用文件工具读取确认版工程，核对画幅、镜头数、总时长、字幕范围、voice_sync及音轨清单；这些证据足够时立即提交600字以内的复核说明，artifacts可为空。说明人工观看试听的范围，不能把尚未人工试听当作程序阻塞。不得重复探查依赖或制作截图。';
  if (task.stage===9) prompt+='\n第9步只制作平台标题与正文，不提供终端权限，不重新核对工程、字体、配音或视频，也不再读取制作Skill。所选题目、原片时间、课程链接、确认口播和审片结论已给出。只需读取确认口播，按目标平台写 copy-<platform>.md，然后立即 mxstudio_submit 提交这些文案文件。已经存在的文案应先完整读取取得sha256；其他视频、封面、口播与ZIP由工作台自动生成。';
  return prompt + '\n确认附件的读取索引：'+JSON.stringify(index)+
    '\n可读取的项目参考文件：'+JSON.stringify(names.map(name=>'reference/repository/'+name))+
    '\n已有配音工具的实际入口（供命令工具运行）：'+path.join(repositoryRoot,'production/voice-sync/scripts/workbench.py')+
    '\n本轮通过 Hermes Runs 原生插件执行。只使用 mxstudio_* 工具。read_file/write_file 分别对应 mxstudio_read_file/mxstudio_write_file；路径用工作目录相对路径，确认资料用上述 reference/ 路径。覆盖前完整读取并传 expected_sha256；新文件传 null。\n'+
    '工程已有时直接读取并完成当前修改，保留已确认的时长、配音、字幕与风格。不要重新探查依赖或重复验证无关文件。需要运行程序用 mxstudio_run_command 的 argv 数组；本机系统为 '+process.platform+'，命令工作目录就是本轮工作目录，python 指安装的 Hermes Python，无需查找解释器。\n'+
    '最终文本文件优先直接放入 mxstudio_submit({result:阶段JSON,files:[{path,content,expected_sha256}]})，一次保存并提交；新文件的expected_sha256为null，覆盖仍须完整读取取得哈希。已保存附件只列入result.artifacts，不必重复放files。这就是收尾，写好后不要再读回、运行自检或探查依赖；工作台负责结构校验与真实渲染，有问题会返回可返修的具体错误。第7步同时提交 v2 清单、scene.js、所有自定义资源和音轨，不能自行导出。若工具或资料阻塞，提交 kind=blocked 的具体原因。';
}

export function readSubmission(runDir) {
  const manifest = path.join(runDir, 'submission/result.json');
  if (!fs.existsSync(manifest)) return null;
  if (fs.statSync(manifest).size > 200000) throw Error('插件提交结果超限');
  let submission;
  try { submission=JSON.parse(fs.readFileSync(safeFile(runDir,'submission/result.json'),'utf8')); }
  catch { throw Error('插件提交 JSON 无效；草稿已保留。'); }
  const root = path.join(runDir,'submission/files');
  if (submission.schema_version!==1 || !Array.isArray(submission.result?.artifacts) || submission.result.artifacts.length>30)
    throw Error('插件提交格式无效');
  let total=0;
  for (const name of submission.result.artifacts) {
    const file=safeFile(root,name), size=fs.statSync(file).size;
    total+=size;
    if (size>64*1024*1024 || total>256*1024*1024 || digest(fs.readFileSync(file))!==submission.hashes?.[name])
      throw Error('插件提交附件校验失败');
  }
  return {result:submission.result, artifactRoot:root};
}

// Runs may finish with the requested stage JSON instead of a final tool call.
// Only an explicit, schema-valid terminal result can take this path, never a draft's presence.
export function freezeFinalSubmission(output, {schema, workspace, runDir, requiredArtifacts}) {
  let result;
  try {
    if (typeof output!=='string' || Buffer.byteLength(output)>180000) throw Error();
    result=JSON.parse(output.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1'));
  } catch { throw Error('Hermes 已结束但未交付有效的阶段 JSON；草稿已保留。'); }
  if (!result || !schema.required.every(key=>Object.hasOwn(result,key)) ||
      !Object.keys(result).every(key=>Object.hasOwn(schema.properties,key)) ||
      !Object.entries(schema.properties).every(([key, field])=>field.type==='string'
        ? typeof result[key]==='string' : Array.isArray(result[key]) && result[key].every(v=>typeof v==='string')) ||
      !['candidate','blocked'].includes(result.kind) || !result.summary.trim() || !result.content.trim() ||
      result.artifacts.length>30 || new Set(result.artifacts).size!==result.artifacts.length)
    throw Error('Hermes 最终结果不符合阶段结构；草稿已保留。');
  if (result.kind==='candidate' && requiredArtifacts.some(name=>!result.artifacts.includes(name)))
    throw Error('Hermes 最终结果缺少本阶段必要附件；草稿已保留。');
  let total=0;
  const files=result.artifacts.map(name=>{
    const file=safeFile(workspace,name), size=fs.statSync(file).size;
    if (!size || size>64*1024*1024 || (total+=size)>256*1024*1024) throw Error('最终附件大小超限');
    const bytes=fs.readFileSync(file);
    if (bytes.length!==size || digest(fs.readFileSync(file))!==digest(bytes)) throw Error('最终附件正在变化，请重试');
    return {name,bytes};
  });
  const staging=fs.mkdtempSync(path.join(runDir,'.final-'));
  try {
    fs.mkdirSync(path.join(staging,'files'));
    for (const {name,bytes} of files) {
      const target=path.join(staging,'files',name);
      fs.mkdirSync(path.dirname(target),{recursive:true}); fs.writeFileSync(target,bytes);
    }
    fs.writeFileSync(path.join(staging,'result.json'),JSON.stringify({schema_version:1,result,
      hashes:Object.fromEntries(files.map(({name,bytes})=>[name,digest(bytes)]))}));
    fs.renameSync(staging,path.join(runDir,'submission'));
  } finally { fs.rmSync(staging,{recursive:true,force:true}); }
  return readSubmission(runDir);
}

export function hermesRunsConfig(env = process.env, dataDirectory) {
  let address = env.MXSTUDIO_HERMES_RUNS_URL, key = env.MXSTUDIO_HERMES_RUNS_KEY;
  if (!address && !key && dataDirectory && fs.existsSync(path.join(dataDirectory,'hermes-runs.json'))) {
    const file=safeFile(dataDirectory,'hermes-runs.json');
    if (fs.statSync(file).size>16384) throw Error('本机 Hermes Runs 配置超限。');
    let saved;
    try { saved=JSON.parse(fs.readFileSync(file,'utf8')); } catch { throw Error('本机 Hermes Runs 配置无效。'); }
    address=saved.url; key=saved.key;
    if (!address || !key) throw Error('本机 Hermes Runs 配置缺少地址或凭据。');
  }
  if (!address && !key) return null;
  let url;
  try { url = new URL(address); } catch { throw Error('Hermes Runs 地址必须是完整的 /v1 URL。'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (typeof key !== 'string' || !key.trim() || !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))
      || url.username || url.password || url.search || url.hash || !/\/v1\/?$/.test(url.pathname)) {
    throw Error('请设置 Hermes Runs 的 HTTPS（或本机 HTTP）/v1 地址及服务凭据。');
  }
  return { url: url.href.replace(/\/$/, ''), key: key.trim() };
}

export async function runPluginStage({ config, store, task, job, prompt, schema, permissions, requiredArtifacts, complete }) {
  const { task_id:id, run_id:runId } = task;
  const root = path.dirname(store.root);
  const runDir = path.join(store.directory(id), 'runs', runId);
  const bindingDir = path.join(root, 'hermes-plugin-runs');
  const binding = path.join(bindingDir, runId + '.json');
  const progress = (clientId, message) => { if (!job.stopped) store.progress(id, runId, { client_event_id:clientId, message }); };
  const budget = stageBudget(task.stage), deadline = Date.now()+budget.milliseconds;
  async function call(route, data, idempotencyKey) {
    const response = await fetch(config.url + route, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: 'Bearer ' + config.key,
        ...(data !== undefined && { 'Content-Type':'application/json' }),
        ...(idempotencyKey && { 'Idempotency-Key':idempotencyKey }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Error('Hermes Runs 请求失败（HTTP ' + response.status + '）。');
    return response.json();
  }

  fs.mkdirSync(runDir, { recursive:true, mode:0o700 });
  fs.mkdirSync(bindingDir, { recursive:true, mode:0o700 });
  fs.writeFileSync(binding, JSON.stringify({ task_id:id, stage:task.stage, revision:task.revision,
    deadline:deadline/1000, schema, permissions, formats:task.formats, required_artifacts:requiredArtifacts }), { flag:'wx', mode:0o600 });
  let route, ended = false;
  try {
    progress('plugin-dispatch', `正在向 Hermes 插件派发第 ${task.stage} 步 · 时限 ${budget.milliseconds/60000} 分钟`);
    const request = { session_id:'mxstudio-' + runId, input:prompt };
    let accepted;
    try { accepted = await call('/runs', request, runId); }
    catch (error) {
      if (error.name !== 'TypeError' && error.name !== 'TimeoutError') throw error;
      accepted = await call('/runs', request, runId);
    }
    if (typeof accepted.run_id !== 'string' || !/^run_[a-f0-9]{32}$/.test(accepted.run_id)) {
      throw Error('Hermes Runs 未返回有效的执行编号。');
    }
    route = '/runs/' + accepted.run_id;
    fs.writeFileSync(path.join(runDir, 'execution.json'), JSON.stringify({
      schema_version:1, provider:'hermes', transport:'plugin-runs', gateway_run_id:accepted.run_id, budget,
    }), { mode:0o600 });
    let lastOperation;
    const operations = new Map([
      ['queued', 'Hermes 插件任务正在排队'],
      ['running', 'Hermes 插件正在执行当前步骤'],
      ['tool.started', 'Hermes 正在调用制作工具'],
      ['tool.completed', 'Hermes 已完成一次工具调用'],
    ]);
    let sequence = 0, offset=0, requests=0, toolCalls=0;
    const labels={mxstudio_read_file:'读取文件',mxstudio_write_file:'保存文件',mxstudio_submit:'提交成果',mxstudio_run_command:'执行命令'};
    const collect = () => {
      const file=path.join(runDir,'plugin-progress.jsonl');
      if (!fs.existsSync(file)) return;
      if (fs.statSync(file).size>4000000) throw Error('工具进度超过上限；草稿已保留');
      const lines=fs.readFileSync(file,'utf8').split('\n'); lines.pop();
      for (const line of lines.slice(offset)) {
        let event;
        try { event=JSON.parse(line); } catch { throw Error('工具进度格式无效；草稿已保留。'); }
        const count = value => Number.isFinite(value) && value>=0 ? Math.round(value*10)/10 : 0;
        let message;
        if (event.kind==='model_request') message=`正在等待模型响应 · 请求 ${++requests}/${budget.requests}`;
        if (event.kind==='model_completed') {
          message='模型响应完成';
          if (Number.isFinite(event.seconds)) message+=` · 耗时 ${count(event.seconds)} 秒`;
          if (Number.isFinite(event.first_response_seconds)) message+=` · 首响应 ${count(event.first_response_seconds)} 秒`;
          if (Number.isInteger(event.input_tokens)) message+=` · 输入 ${count(event.input_tokens)} tokens`;
          if (Number.isInteger(event.output_tokens)) message+=` · 输出 ${count(event.output_tokens)} tokens`;
        }
        if (event.kind==='stream') message=event.argument_bytes ? `正在生成工具参数 · ${count(event.argument_bytes)} 字节 · ${count(event.chunks)} 个数据块` : `模型正在输出 · ${count(event.chunks)} 个数据块`;
        if (event.kind==='tool_started') { toolCalls++; message=`${labels[event.tool]||'调用工具'} · ${toolCalls}/${budget.tools}`; }
        if (event.kind==='tool_completed') message=`${labels[event.tool]||'工具'}${Number.isInteger(event.exit_code)?'已返回 · 退出码 '+event.exit_code:event.error?'返回错误':'已完成'} · ${count(event.seconds)} 秒`;
        if (message) progress('plugin-event-'+(++sequence),message);
      }
      offset=lines.length;
    };
    while (!job.stopped && Date.now() < deadline) {
      collect();
      const submission=readSubmission(runDir);
      if (submission) {
        // Close the tool binding before stopping the model: no post-submit writes.
        fs.rmSync(binding,{force:true});
        await call(route+'/stop',{}); ended=true;
        progress('plugin-submitted','成果已提交，模型执行已收尾，正在校验冻结版本');
        if (!job.stopped) await complete(submission.result, submission.artifactRoot);
        return;
      }
      if (requests>budget.requests || toolCalls>budget.tools) throw Error('当前阶段已达到模型或工具调用预算；草稿已保留，可检查后重试。');
      const status = await call(route);
      if (job.stopped) break;
      if (status.status === 'completed') {
        ended = true;
        if (readSubmission(runDir)) continue;
        fs.rmSync(binding,{force:true});
        const final=freezeFinalSubmission(status.output,{schema,workspace:store.workspace(id),runDir,requiredArtifacts});
        progress('plugin-final-json','Hermes 已返回阶段 JSON，正在校验冻结版本');
        if (!job.stopped) await complete(final.result,final.artifactRoot);
        return;
      }
      if (['failed', 'cancelled', 'interrupted'].includes(status.status)) {
        ended = true;
        throw Error('Hermes 插件执行未完成。请检查 Hermes 服务的本轮记录。');
      }
      if (status.status === 'waiting_for_approval') {
        throw Error('Hermes 服务正在等待工具授权，请检查插件工具配置。');
      }
      const action = operations.has(status.last_event) ? status.last_event : status.status;
      if (action !== lastOperation && operations.has(action)) {
        progress('plugin-status-' + (++sequence), operations.get(action));
        lastOperation = action;
      }
      await delay(800);
    }
    if (!job.stopped) throw Error('当前阶段超过总执行时限，已停止模型；草稿已保留，可检查后重试。');
  } finally {
    fs.rmSync(binding, { force:true });
    if (route && !ended) await call(route + '/stop', {}).catch(() => {});
  }
}
