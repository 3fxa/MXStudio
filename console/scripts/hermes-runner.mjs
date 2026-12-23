import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {stripVTControlCharacters} from 'node:util';
import {createInterface} from 'node:readline';
import {stopProcess} from './stage-runner.mjs';

function diagnosis(text) {
  if (/unauthorized|invalid api key|401 Unauthorized|authentication failed/i.test(text)) return '请检查 Hermes 模型登录或密钥配置';
  if (/not a valid model|model.*(not found|not available|does not exist)|no endpoints found|invalid model/i.test(text)) return '请检查 Hermes 是否支持所选模型';
  if (/rate limit|insufficient credits|quota exceeded|429 Too Many Requests/i.test(text)) return '请检查模型服务限额';
  if (/timeout|connection refused|connection error|network is unreachable|ECONNRESET/i.test(text)) return '请检查 Hermes 与模型服务的连接';
  return '';
}

function sanitizeDiagnostic(text) {
  return stripVTControlCharacters(String(text))
    .replace(/https?:\/\/\S+/gi, '[URL]')
    .replace(/^.*(?:authorization|cookie|password|secret|api[_ -]?key|token|bearer|prompt|--query|sk-|tool[_ -]?(?:args|input)|private key).*$/gim, '[已隐藏]');
}

function permissionDiagnostic(params) {
  const tc = params?.toolCall;
  const kind = typeof tc?.kind === 'string' ? tc.kind.trim() : '';
  const tool = typeof tc?.rawInput?.tool === 'string' ? tc.rawInput.tool.trim() : '';
  const title = typeof tc?.title === 'string' ? tc.title.trim().replace(/\s+/g, ' ').slice(0, 500) : '';
  const targetPath = typeof tc?.rawInput?.arguments?.path === 'string'
    ? tc.rawInput.arguments.path.trim().replace(/\s+/g, ' ').slice(0, 500) : '';
  const parts = [`[permission_request] kind=${kind || 'unknown'}`];
  if (tool) parts.push(`tool=${tool}`);
  if (title) parts.push(`title=${title}`);
  if (targetPath && !title.includes(targetPath)) parts.push(`path=${targetPath}`);
  return parts.join(' ');
}

function denyOutcome(params) {
  const options = Array.isArray(params?.options) ? params.options : [];
  const reject = options.find(o => o?.kind === 'reject_once' || o?.optionId === 'deny');
  if (reject?.optionId != null) return {outcome:'selected', optionId:reject.optionId};
  return {outcome:'cancelled'};
}

function recordFailure(job, error) {
  const dir = job.stage?.runDir;
  const reason = error.diagnosis || diagnosis(job.stderr || '');
  const detail = error.diagnostic ? sanitizeDiagnostic(error.diagnostic) : '';
  if (reason) error.message += '。' + reason;
  if (!dir || (!job.stderr && !reason && !detail)) return;
  const tailText = job.stderr || '';
  const filtered = sanitizeDiagnostic(job.stderrTruncated ? tailText.replace(/^[^\n]*(?:\n|$)/, '') : tailText);
  if (!filtered && !reason && !detail) return;
  const head = reason ? reason + '\n' : '';
  const tail = detail ? '\n' + detail : '';
  const budget = Math.max(0, 16384 - head.length - tail.length);
  const body = budget ? filtered.slice(-budget) : '';
  try {
    fs.writeFileSync(path.join(dir,'hermes.stderr.log'),[reason,body,detail].filter(Boolean).join('\n').slice(-16384),
      {flag:'wx',mode:0o600});
    error.message += '。本机诊断见 runs/' + path.basename(dir) + '/hermes.stderr.log';
  } catch {}
}

function limit(name, fallback) {
  const value = Number(process.env['MXSTUDIO_HERMES_' + name]);
  return Number.isInteger(value) && value > 0 && value <= 2147483647 ? value : fallback;
}

export function hermesLane(task) {
  return [5,6,7,8].includes(task.stage) || (task.stage === 9 && (task.plan?.goal === 'video' || task.plan?.progression === 'manual')) ? 'video' : 'main';
}

export function hermesLimits(task) {
  return {
    timeout:limit('TIMEOUT_MS', hermesLane(task) === 'video' ? 3600000 : 1800000),
    wait:limit('WAIT_MS', 900000),
    idle:limit('MAIN_IDLE_MS', 1800000),
    repairs:limit('MAX_REPAIRS', 3),
  };
}

function openSession(job, progress) {
  const cwd = job.stage.workspace;
  const child = childProcess.spawn('hermes', ['acp'], {cwd, windowsHide:true,
    env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8'},
    detached:process.platform !== 'win32', stdio:['pipe','pipe','pipe']});
  job.child = child;
  const exited = new Promise(resolve => child.once('close', resolve));
  let idleTimer, idleSessions;
  let pending, id = 0, sessionId, chunks = [], closed = false, failure;
  let cancelPromptId = null, stdinEnded = false, cancelTimer = null;
  const lines = createInterface({input:child.stdout});
  const send = data => {
    if (stdinEnded || child.stdin.destroyed) return;
    child.stdin.write(JSON.stringify({jsonrpc:'2.0', ...data}) + '\n');
  };
  const lifetime = new AbortController();
  function endStdin() {
    clearTimeout(cancelTimer);
    cancelTimer = null;
    if (stdinEnded) return;
    stdinEnded = true;
    child.stdin.end();
    if (child.exitCode !== null || child.signalCode !== null) return;
    const timer = setTimeout(() => stopProcess(child,'SIGKILL'), 2500);
    timer.unref();
    child.once('close', () => clearTimeout(timer));
  }
  function cancelActivePrompt() {
    if (!sessionId || pending?.method !== 'session/prompt' || cancelPromptId !== null) return false;
    cancelPromptId = pending.id;
    send({method:'session/cancel',params:{sessionId}});
    return true;
  }
  function removeIdle() {
    clearTimeout(idleTimer);
    if (idleSessions?.get(taskId) === connection) idleSessions.delete(taskId);
    idleSessions = undefined;
  }
  function close(graceMs = 0) {
    if (closed) return exited;
    removeIdle();
    const cancelled = cancelActivePrompt();
    closed = true;
    if (job) delete job.permission;
    lifetime.abort();
    const waitMs = Math.max(graceMs, cancelled ? 400 : 0);
    if (waitMs > 0 && child.exitCode === null && child.signalCode === null) {
      cancelTimer = setTimeout(endStdin, waitMs);
      cancelTimer.unref();
      child.once('close', () => clearTimeout(cancelTimer));
    } else endStdin();
    return exited;
  }
  function fail(error) {
    const cancelled = cancelActivePrompt();
    failure ??= error;
    pending?.reject(failure);
    pending = null;
    close(cancelled ? 400 : 0);
  }
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => {
    if (!job) return;
    const text = (job.stderr || '') + chunk;
    if (text.length > 16384) job.stderrTruncated = true;
    job.stderr = text.slice(-16384);
  });
  child.once('error', () => fail(Error('无法启动 Hermes，请检查 PATH 和 hermes acp --check')));
  child.stdin.on('error', () => fail(Error('Hermes ACP 连接中断')));
  child.once('close', () => fail(Error('Hermes ACP 已退出，请检查 hermes acp --check 和模型配置')));
  lines.on('line', line => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (closed) {
      if (cancelPromptId !== null && msg?.id === cancelPromptId) endStdin();
      return;
    }
    if (msg?.jsonrpc !== '2.0') return;
    if (!job) {
      if (msg.method && msg.id != null) send({id:msg.id,result:{outcome:{outcome:'cancelled'}}});
      return;
    }
    if (msg.method === 'session/update') {
      if (!sessionId || msg.params?.sessionId !== sessionId || pending?.method !== 'session/prompt') return;
      const u = msg.params.update;
      if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') chunks.push(u.content.text);
      // Sample progress only. The event store has a fixed capacity, tools do not.
      if (u?.sessionUpdate === 'tool_call' && ++job.hermesToolCount <= 100) {
        const label = u.kind === 'edit' ? 'Hermes 正在保存结果' : 'Hermes 正在使用工具';
        try { progress(label, 'hermes-tool-' + job.hermesToolCount); }
        catch (error) { fail(error); }
      }
      return;
    }
    if (msg.method && msg.id != null) {
      if (msg.method === 'session/request_permission') {
        const params = msg.params;
        const call = params?.toolCall;
        const once = Array.isArray(params?.options) && params.options.find(o => o?.kind === 'allow_once' && o.optionId === 'allow_once');
        if (job.interactive && sessionId && params?.sessionId === sessionId && pending?.method === 'session/prompt') {
          if (!once || job.permission || !call?.title) return send({id:msg.id,result:{outcome:denyOutcome(params)}});
          const id = randomUUID();
          const input = call.rawInput;
          const detail = input?.arguments?.path || input?.command || input?.arguments?.command;
          const description = sanitizeDiagnostic([call.title,typeof detail === 'string' && detail].filter(Boolean).join('\n')).slice(0,4000);
          job.permission = {id,description,answer(allow) {
            if (closed || job.permission?.id !== id) return;
            delete job.permission;
            send({id:msg.id,result:{outcome:allow ? {outcome:'selected',optionId:once.optionId} : denyOutcome(params)}});
            progress(allow ? '已允许本次操作' : '已拒绝本次操作','permission-result-' + id);
          }};
          try { progress('等待你确认 Hermes 的操作','permission-' + id); }
          catch (error) { fail(error); }
          return;
        }
        send({id:msg.id,result:{outcome:denyOutcome(msg.params)}});
        fail(Object.assign(Error('Hermes 请求额外授权，请在 Hermes 中确认权限后重试'), {
          diagnostic:permissionDiagnostic(msg.params),
        }));
      } else send({id:msg.id,error:{code:-32601,message:'Method not supported'}});
      return;
    }
    if (!pending || msg.id !== pending.id) return;
    const request = pending;
    pending = null;
    if (msg.error) request.reject(Object.assign(Error('Hermes ACP 请求失败（' + request.method + '）'), {
      rpcError:true, diagnosis:diagnosis(msg.error.message),
    }));
    else request.resolve(msg.result);
  });
  function rpc(method, params) {
    if (failure || closed || job.stopped) throw failure || Error('已停止执行');
    return new Promise((resolve,reject) => {
      pending = {id:++id, method, resolve, reject};
      send({id,method,params});
    });
  }
  const taskId = job.stage.id;
  const modelId = job.hermes?.model ?? null;
  const connection = {close, park(sessions) {
    if (closed || pending || !sessionId || job.permission || job.stopped || !job.hermesSession) return false;
    idleSessions = sessions;
    sessions.set(taskId,connection);
    idleTimer = setTimeout(close,job.limits.idle);
    idleTimer.unref();
    job = progress = null;
    chunks = [];
    return true;
  }, resume(next, notify) {
    if (closed || job || child.exitCode !== null || child.signalCode !== null || !child.stdin.writable ||
        next.savedSession !== sessionId || next.stage.workspace !== cwd || (next.hermes.model ?? null) !== modelId) return false;
    removeIdle();
    job = next;
    progress = notify;
    job.child = child;
    job.hermesSession = connection.session;
    return true;
  }, async wait(ms) {
    await delay(ms, undefined, {signal:AbortSignal.any([lifetime.signal, job.courseAbort.signal])})
      .catch(error => { throw failure ?? error; });
  }, timeout(message) {
    if (closed) return;
    fail(Error(message));
    job.courseAbort.abort();
  }, async start(model) {
    const init = await rpc('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'MXStudio',version:'1'}});
    const params = {cwd,mcpServers:[]};
    const saved = job.savedSession;
    let info;
    if (saved && init?.agentCapabilities?.loadSession !== false) {
      try {
        info = await rpc('session/load',{...params,sessionId:saved});
        sessionId = saved;
      } catch (error) {
        if (!error.rpcError) throw error;
      }
    }
    if (!sessionId) {
      if (saved) progress('原会话无法恢复，使用当前任务资料新建会话','hermes-recover');
      job.newSession = true;
      info = await rpc('session/new',params);
      sessionId = info?.sessionId;
      if (typeof sessionId !== 'string' || !sessionId.trim()) throw Error('Hermes 未返回会话 ID');
      job.saveSession?.(sessionId);
    }
    const current = info?.models?.currentModelId;
    if (model && current !== model && !current?.endsWith(':' + model))
      await rpc('session/set_model',{sessionId,modelId:model});
    if (info?.modes?.availableModes?.some(m => m.id === 'accept_edits'))
      await rpc('session/set_mode',{sessionId,modeId:'accept_edits'});
    connection.session = {agentId:sessionId, model:model || current || 'Hermes'};
    return connection.session;
  }, async turn(text) {
    chunks = [];
    const result = await rpc('session/prompt',{sessionId,prompt:[{type:'text',text}]});
    if (result?.stopReason !== 'end_turn') throw Error('Hermes 未完成本轮任务');
    return chunks.join('').trim();
  }};
  return connection;
}

export async function runHermes(job, {prompt,model,progress}) {
  job.hermesToolCount ??= 0;
  const limits = job.limits ??= hermesLimits(job.stage.task);
  try {
    if (!job.acp) {
      const idle = job.mainSessions?.get(job.stage.id);
      if (idle?.resume(job,progress)) job.acp = idle;
      else {
        idle?.close();
        job.acp = openSession(job,progress);
      }
      job.hermesTimer = setTimeout(() => job.acp.timeout('Hermes 本阶段执行超时，已停止，请检查后重试'),limits.timeout);
      job.closeHermes = (keep = false) => {
        clearTimeout(job.hermesTimer);
        clearTimeout(job.waitTimer);
        job.closeHermes = undefined;
        if (keep && job.mainSessions && job.acp.park(job.mainSessions)) {
          job.child = undefined;
          job.acp = undefined;
        } else job.acp.close();
      };
    }
    if (!job.hermesSession) {
      job.hermesSession = await job.acp.start(model);
      if ((job.newSession || job.stage.firstUse) && job.stage.opening) prompt = job.stage.opening() + '\n' + prompt;
    }
    const text = await job.acp.turn(prompt);
    return {...job.hermesSession,text};
  } catch (error) {
    job.closeHermes?.();
    if (!job.stopped) recordFailure(job,error);
    throw error;
  }
}
