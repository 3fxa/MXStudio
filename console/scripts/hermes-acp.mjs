import {createInterface} from 'node:readline';
import {stopProcess} from './stage-runner.mjs';

export function createAcp(child, signal, diagnose) {
  let serial = 0, pending, failure, sessionId, actual;
  const lines = createInterface({input:child.stdout});

  function send(message) {
    child.stdin.write(JSON.stringify({jsonrpc:'2.0', ...message}) + '\n');
  }

  function close(error = Error('Hermes ACP 已关闭')) {
    if (failure) return;
    failure = error;
    signal?.removeEventListener('abort', cancel);
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      pending = undefined;
    }
    lines.close();
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      const force = setTimeout(() => stopProcess(child,'SIGKILL'), 2000);
      child.once('close', () => clearTimeout(force));
    }
  }

  function cancel() {
    if (pending?.method === 'session/prompt') send({method:'session/cancel', params:{sessionId}});
    close(Error(signal?.aborted ? '已停止执行' : 'Hermes ACP 执行超时'));
  }

  function rpc(method, params, update, timeout = 120_000, onError = diagnose) {
    if (failure) throw failure;
    return new Promise((resolve,reject) => {
      pending = {id:++serial, method, resolve, reject, update, onError, timer:setTimeout(cancel, timeout)};
      send({id:serial, method, params});
    });
  }

  child.once('error', err => close(Error('无法启动 Hermes ACP，请检查安装和 PATH（'+err.code+'）')));
  child.stdin.on('error', () => close(Error('Hermes ACP 管道已断开')));
  child.once('close', code => close(Error('Hermes ACP 进程意外退出（'+code+'），请运行 hermes acp --check')));
  signal?.addEventListener('abort', cancel, {once:true});
  if (signal?.aborted) cancel();

  lines.on('line', line => {
    if (failure || !line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return close(Error('Hermes ACP 返回了无效的 JSON 消息')); }
    if (message?.jsonrpc !== '2.0') return close(Error('Hermes ACP 协议版本不匹配'));
    const {id,method,params,result,error} = message;
    if (method === 'session/update' && params?.sessionId === sessionId) {
      try { pending?.update?.(params.update); } catch (err) { close(err); }
      return;
    }
    if (method && id != null) {
      if (method === 'session/request_permission') {
        send({id,result:{outcome:{outcome:'cancelled'}}});
        return close(Error('Hermes ACP 需要交互审批，已取消操作。请检查本机 Hermes 工具权限后重试'));
      }
      send({id,error:{code:-32601,message:'Method not found'}});
      return;
    }
    if (method || !pending || id !== pending.id) return;
    if (error || result == null) {
      if (typeof error?.message === 'string') pending.onError?.(error.message);
      const hint = pending.method === 'session/load' ? '，未能恢复原会话，请检查本机 Hermes 会话记录' : '';
      const code = Number.isInteger(error?.code) ? '（'+error.code+'）' : '';
      return close(Error('Hermes ACP '+pending.method+' 失败'+code+hint));
    }
    clearTimeout(pending.timer);
    pending.resolve(result);
    pending = undefined;
  });

  async function open(workspace, session, model) {
    const init = await rpc('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'MXStudio',version:'1'}});
    if (init.protocolVersion !== 1 || !init.agentCapabilities?.loadSession)
      throw Error('本机 Hermes ACP 不支持会话恢复，请升级 Hermes');
    const params = {cwd:workspace, mcpServers:[]};
    const info = session.id
      ? await rpc('session/load',{...params,sessionId:session.id})
      : await rpc('session/new',params);
    if (session.id && info.sessionId && info.sessionId !== session.id) throw Error('Hermes ACP 恢复的会话不一致');
    sessionId = session.id ?? info.sessionId;
    session.remember(sessionId);
    const current = info.models?.currentModelId;
    if (model && current !== model && !current?.endsWith(':'+model))
      await rpc('session/set_model',{sessionId,modelId:model});
    actual = model || current;
    if (info.modes?.availableModes?.some(mode => mode.id === 'accept_edits'))
      await rpc('session/set_mode',{sessionId,modeId:'accept_edits'});
  }

  async function prompt(text, onTool, onError) {
    let reply = '';
    const result = await rpc('session/prompt',{sessionId,prompt:[{type:'text',text}]}, update => {
      if (update?.sessionUpdate === 'tool_call') {
        reply = '';
        onTool(update.kind === 'edit' ? 'write_file' : '');
      }
      if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text')
        reply += update.content.text;
    }, 15*60_000, onError);
    if (result.stopReason !== 'end_turn') throw Error('Hermes ACP 本轮未正常完成，请检查模型输出限制或取消状态');
    return {text:reply, session_id:sessionId, model:actual};
  }

  return {child, open, prompt, close};
}
