import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { client, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { StageRunner, prepareStage, freezeFinalSubmission } from './stage-runner.mjs';
import { requireThat, safeFile } from './agent-store.mjs';
import { validPathComponent } from './runtime-paths.mjs';
import { stopProcess, executionSettings } from './hermes-launch.mjs';
import { readCourse } from './course-input.mjs';
import { workflow, courseTranscriptPath } from '../public/production-workflow.mjs';

export function acpConfig(env = process.env) {
  const command = env.MXSTUDIO_ACP_COMMAND?.trim();
  if (!command) throw Error('请设置 MXSTUDIO_ACP_COMMAND 为 Agent 的 ACP 可执行程序。');
  let args;
  try { args = JSON.parse(env.MXSTUDIO_ACP_ARGS || '[]'); } catch { throw Error('MXSTUDIO_ACP_ARGS 必须是 JSON 字符串数组。'); }
  if (!Array.isArray(args) || args.length > 100 || !args.every(value => typeof value === 'string' && !value.includes('\0')))
    throw Error('MXSTUDIO_ACP_ARGS 必须是 JSON 字符串数组。');
  if (/\.(cmd|bat|ps1)$/i.test(command) || command.includes('\0'))
    throw Error('ACP 不通过 shell 启动。Windows 请指定 .exe，或使用 node 加脚本路径。');
  const permissions = env.MXSTUDIO_ACP_PERMISSIONS || 'deny';
  if (!['deny', 'allow-once'].includes(permissions)) throw Error('MXSTUDIO_ACP_PERMISSIONS 应为 deny 或 allow-once。');
  const connectTimeout = Number(env.MXSTUDIO_ACP_CONNECT_TIMEOUT_MS || 60000);
  if (!Number.isSafeInteger(connectTimeout) || connectTimeout < 1000 || connectTimeout > 120000) throw Error('ACP 连接时限应为1000–120000毫秒');
  const executable = command.split(/[\\/]/).at(-1);
  const defaultName = /^codex(?:-acp)?(?:\.exe)?$/i.test(executable) ? 'Codex' : 'ACP Agent';
  return {connectTimeout, command: /[\\/]/.test(command) ? path.resolve(command) : command, args,
    name: (env.MXSTUDIO_ACP_NAME || defaultName).slice(0, 100), mode: env.MXSTUDIO_ACP_MODE || null, permissions};
}

// ACP file callbacks are scoped. An agent's own tools still use its native permissions.
function scopedPath(root, file, write = false) {
  if (!path.isAbsolute(file)) throw Error('ACP 文件路径必须为绝对路径');
  const relative = path.relative(root, file).split(path.sep).join('/');
  if (!relative || path.isAbsolute(relative) || !relative.split('/').every(validPathComponent)) throw Error('ACP 文件路径越界');
  if (!fs.lstatSync(root).isDirectory()) throw Error('ACP 文件根目录无效');
  if (!write) return safeFile(root, relative);
  let current = root;
  const parts = relative.split('/');
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, {throwIfNoEntry:false});
    if (stat) {
      if (stat.isSymbolicLink() || (i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())) throw Error('ACP 不接受链接或特殊文件');
      if (i === parts.length - 1 && stat.nlink !== 1) throw Error('ACP 不覆盖链接文件');
    } else if (i < parts.length - 1) fs.mkdirSync(current);
  }
  return current;
}

export class AcpRunner extends StageRunner {
  constructor(options) {
    super(options);
    this.config = options.config || acpConfig();
    this.id = 'acp';
    this.settings = {...executionSettings({permissions:'workspace'}), transport:'acp', permissions:this.config.permissions, label:this.config.name+' · ACP',
      hint:'通过 ACP 运行当前步骤；Agent 自有工具遵循其本机权限配置。'};
  }
  // Startup uses the protocol handshake, not an agent-specific --version flag.
  async availability() {
    if (!this.probe) this.probe = this.checkConnection();
    const result = await this.probe;
    if (!result.available) this.probe = null;
    return result;
  }
  async checkConnection() {
    const job = {};
    let timer;
    try {
      const connection = this.connect(job, client(), this.repositoryRoot);
      this.probeConnection = connection;
      timer = setTimeout(() => connection.close(Error('ACP 握手超时')), this.config.connectTimeout || 60000);
      const hello = await this.initialize(connection);
      const discovered = hello.agentInfo?.title || hello.agentInfo?.name;
      const name = this.config.name === 'ACP Agent' && typeof discovered === 'string' && discovered.trim()
        ? discovered.trim().slice(0, 100) : this.config.name;
      return {id:'acp', name, available:true, version:hello.agentInfo?.version || null,
        execution:this.settings};
    } catch {
      return {id:'acp', name:this.config.name, available:false, error:'ACP 连接失败，请检查启动命令、参数和 Agent 安装。'};
    } finally {
      clearTimeout(timer);
      await this.terminate(job);
      this.probeConnection = null;
    }
  }
  connect(job, app, cwd) {
    const {command, args} = this.config;
    const env = {...process.env, PYTHONUTF8:'1', PYTHONIOENCODING:'utf-8'};
    for (const key of ['MXSTUDIO_HERMES_RUNS_KEY', 'XIXI_RUN_TOKEN', 'XIXI_WORKBENCH_URL', 'XIXI_TASK_ID', 'XIXI_RUN_ID']) delete env[key];
    const child = this.spawnProcess(command, args, {cwd, env, detached:process.platform !== 'win32',
      windowsHide:true, shell:false, stdio:['pipe','pipe','pipe']});
    job.child = child;
    job.stderr = '';
    job.childClosed = new Promise(resolve => {
      child.once('error', error => { job.connection?.close(error); resolve(); });
      child.once('close', () => { job.connection?.close(Error('ACP 进程已退出')); resolve(); });
    });
    child.stderr.on('data', bytes => { job.stderr = (job.stderr + bytes.toString()).slice(-8000); });
    child.stdin.on('error', () => {});
    job.connection = app.connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout), {maxMessageBytes:2_000_000}));
    return job.connection;
  }
  async initialize(connection) {
    const hello = await connection.agent.request('initialize', {protocolVersion:PROTOCOL_VERSION,
      clientInfo:{name:'mxstudio', version:'0.1.0'}, clientCapabilities:{fs:{readTextFile:true, writeTextFile:true}, terminal:false}});
    if (hello.protocolVersion !== PROTOCOL_VERSION) throw Error('ACP 协议版本不兼容');
    return hello;
  }
  async configureModel(connection, session, saved, change) {
    let options = session.configOptions || [];
    const selected = {};
    const categories = {model:'model', effort:'thought_level', fast:'speed'};
    const optionFor = key => options.find(option => option.type === 'select' && option.category === categories[key]
      && (key !== 'fast' || option.id === 'fast-mode'));
    const values = option => (option?.options || []).flatMap(item => item.options || [item]);
    for (const key of Object.keys(categories)) {
      const value = change?.[key] ?? saved[key];
      if (value === undefined) continue;
      const option = optionFor(key);
      const allowed = values(option).some(item => item.value === value);
      requireThat(!Object.hasOwn(change || {}, key) || allowed, '当前模型不支持此选项');
      if (!allowed) continue;
      if (value !== option.currentValue) {
        try {
          const response = await connection.agent.request('session/set_config_option', {sessionId:session.sessionId, configId:option.id, value});
          options = response.configOptions;
        } catch { requireThat(false, 'ACP 未能应用模型设置，请重试', 502); }
        requireThat(optionFor(key)?.currentValue === value, 'ACP 未确认模型设置，请重试', 502);
      }
      selected[key] = value;
    }
    const controls = {};
    for (const key of Object.keys(categories)) {
      const option = optionFor(key);
      const items = values(option);
      if (key === 'fast' && !['off', 'on'].every(value => items.some(item => item.value === value))) continue;
      if (option && items.length) controls[key] = { value:option.currentValue,
        options:items.map(({value, name}) => ({value, name})) };
    }
    return { controls, selected };
  }
  modelSettings(saved, change) {
    const job = {};
    const connection = this.connect(job, client(), this.repositoryRoot);
    this.modelProbe = job;
    const timer = setTimeout(() => connection.close(Error('ACP 模型设置读取超时')), this.config.connectTimeout || 60000);
    job.done = (async () => {
      try {
        await this.initialize(connection);
        const session = await connection.agent.request('session/new', {cwd:this.repositoryRoot, mcpServers:[]});
        return await this.configureModel(connection, session, saved, change);
      } catch (error) {
        if (error.status) throw error;
        requireThat(false, '无法读取 ACP 模型设置，请检查 Agent 连接和登录状态', 502);
      } finally {
        clearTimeout(timer);
        await this.terminate(job);
        if (this.modelProbe === job) this.modelProbe = null;
      }
    })();
    return job.done;
  }
  async terminate(job) {
    job.connection?.close();
    stopProcess(job.child);
    const timer = setTimeout(() => stopProcess(job.child, 'SIGKILL'), 2000);
    await job.childClosed;
    clearTimeout(timer);
  }
  launch(task, {skipLogin = false, modelSettings = {}} = {}) {
    const prepared = prepareStage(task, this.store, this.repositoryRoot);
    const {id, runId, workspace, runDir, schema, budget} = prepared;
    const job = {runId, stopped:false, courseAbort:new AbortController()};
    let serial = 0, text = '', accepting = true, lastTextProgress = 0;
    let submitting = false, topicTurn = false;
    const calls = new Set();
    const progress = message => {
      if (!job.stopped) {
        try { this.store.progress(id, runId, {message, client_event_id:'acp-'+(++serial)}); } catch { /* Stale run. */ }
      }
    };
    const active = sessionId => {
      if (!accepting || job.stopped || !job.sessionId || sessionId !== job.sessionId) throw Error('ACP 会话已结束或不匹配');
      if (topicTurn) throw Error('独立选题轮次不提供任何工作台工具。');
    };
    const fail = message => {
      if (job.stopped) return;
      try { this.store.fail(id, runId, message); } catch { /* Stale run. */ }
      void this.stop(id);
    };
    const app = client();
    app.onRequest('session/request_permission', ({params:{sessionId, options}}) => {
      active(sessionId);
      const allow = this.config.permissions === 'allow-once' && options.find(option => option.kind === 'allow_once');
      const selected = allow || options.find(option => option.kind === 'reject_once');
      if (!allow) progress('Agent 请求的工具权限未获允许；可检查 Agent 权限或 MXSTUDIO_ACP_PERMISSIONS 配置。');
      return {outcome:selected ? {outcome:'selected', optionId:selected.optionId} : {outcome:'cancelled'}};
    });
    const taskDir = this.store.directory(id);
    const allowedFiles = new Map();
    const allow = (root, name) => allowedFiles.set(path.resolve(root,name), () => safeFile(root,name));
    for (const name of ['docs/workflow.md','console/scripts/motion-format.md','production/voice-sync/references/workbench.md',
      'production/xixi-motion/head-motion-library/README.md','vendor/skills/motion-showreel/SKILL.md','vendor/skills/motion-showreel/references/progress.md']) allow(this.repositoryRoot,name);
    const skills = new Set(['course-to-topics','topic-to-script','script-to-video','mx-studio','voice-sync','xixi-motion']);
    const allowSubtitles = run => {
      const directory = 'runs/'+run+'/course';
      const names = fs.readdirSync(path.join(taskDir,directory), {withFileTypes:true});
      for (const entry of names) if (entry.isFile() && /\.(srt|vtt|json|ttml)$/i.test(entry.name)) allow(taskDir,directory+'/'+entry.name);
    };
    for (const decision of task.decisions) {
      const candidate = task.candidates.find(c => c.candidate_id === decision.candidate_id && c.sha256 === decision.sha256);
      if (!candidate) continue;
      for (const artifact of candidate.artifacts) allow(taskDir, 'candidates/'+candidate.candidate_id+'/'+artifact.sha256);
      if (decision.stage === 1 && fs.existsSync(path.join(taskDir,'runs',candidate.run_id,'course'))) allowSubtitles(candidate.run_id);
    }
    app.onRequest('fs/read_text_file', ({params:{sessionId, path:file, line, limit}}) => {
      active(sessionId);
      const relative = path.relative(this.repositoryRoot, file).split(path.sep).join('/');
      const [,skill] = /^\.agents\/skills\/([^/]+)\/(?:SKILL\.md|references\/[^/]+\.md)$/.exec(relative) || [];
      const target = skills.has(skill) ? safeFile(this.repositoryRoot, relative) : allowedFiles.get(path.resolve(file))?.() || scopedPath(workspace, file);
      if (!target || fs.statSync(target).size > 2_000_000) throw Error('ACP 文件不可读或超出文本大小限制');
      const content = fs.readFileSync(target, 'utf8');
      if (content.includes('\0')) throw Error('ACP 文本接口不能读取二进制文件');
      if (line != null && (!Number.isSafeInteger(line) || line < 1) || limit != null && (!Number.isSafeInteger(limit) || limit < 1)) throw Error('ACP 行范围无效');
      const start = (line || 1) - 1;
      return {content:line != null || limit != null ? content.split('\n').slice(start, limit == null ? undefined : start+limit).join('\n') : content};
    });
    app.onRequest('fs/write_text_file', ({params:{sessionId, path:file, content}}) => {
      active(sessionId);
      if (Buffer.byteLength(content) > 2_000_000) throw Error('ACP 文本写入超限');
      fs.writeFileSync(scopedPath(workspace, file, true), content, {mode:0o600});
      return {};
    });
    app.onNotification('session/update', ({params:{sessionId, update}}) => {
      if (!accepting || job.stopped || sessionId !== job.sessionId) return;
      if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
        text += update.content.text;
        if (Buffer.byteLength(text) > 200000) return fail('ACP 阶段回复超过大小限制；草稿已保留。');
        if (Date.now() - lastTextProgress > 5000) { progress('Agent 正在返回阶段内容'); lastTextProgress = Date.now(); }
      }
      if (update.sessionUpdate === 'tool_call') {
        if (topicTurn) return fail('独立选题轮次调用了工具，请重试。');
        calls.add(update.toolCallId);
        if (calls.size > budget.tools) return fail('ACP 当前阶段已达到工具调用预算；草稿已保留。');
      }
      if (['tool_call', 'tool_call_update'].includes(update.sessionUpdate)) {
        const operation = {read:'读取资料', edit:'保存文件', execute:'执行制作工具', search:'查找资料', fetch:'获取资料'}[update.kind] || '使用工具';
        progress('Agent ' + operation + (update.status === 'completed' ? ' · 已完成' : update.status === 'failed' ? ' · 失败' : ''));
      }
    });
    this.jobs.set(id, job);
    const timer = setTimeout(() => fail('ACP 当前阶段超过总执行时限；草稿已保留。'), budget.milliseconds);
    let handshakeTimer;
    job.done = (async () => {
      let prompt = prepared.prompt;
      const requiredArtifacts = [];
      if (task.workflow === workflow && task.stage === 4) requiredArtifacts.push('narration.md');
      if (task.workflow === workflow && task.stage === 9) requiredArtifacts.push(...task.platforms.map(p => 'copy-'+p+'.md'));
      if (task.workflow === workflow && task.stage === 1) {
        progress('正在准备课程资料');
        const previous = task.candidates.findLast(c => c.stage === 1)?.run_id;
        const input = await readCourse(task.request, runDir, job.courseAbort.signal, {session:this.bilibiliSession, skipLogin,
          previousRunDirectory:previous ? path.join(this.store.directory(id), 'runs', previous) : undefined});
        if (job.stopped) return;
        if (input.loginRequired) {
          this.store.fail(id, runId, '未取得字幕，请登录 B 站后重试。', 'bilibili_login_required'); return;
        }
        prompt += '\n'+input.context;
        if (fs.existsSync(path.join(runDir,'course'))) allowSubtitles(runId);
        if (input.hasSubtitles) {
          requiredArtifacts.push(courseTranscriptPath(runId));
          progress(`已取得 ${input.subtitleLabel || '课程字幕'}，正在整理逐字稿和大纲`);
        }
      }
      const outputPath = scopedPath(workspace, path.join(workspace, '.mxstudio-results', runId+'.json'), true);
      prompt += '\n本轮通过标准 ACP 执行。使用当前 Agent 可用的文件工具和项目 Skill；不依赖 Hermes 专用工具。'
        + '\n必须交付的附件：'+JSON.stringify(requiredArtifacts)
        + '\n完成文件后，将满足上述 schema 的结果 JSON 写入 '+outputPath+'，然后结束当前轮次。也可直接以唯一 JSON 对象作为最终回复。结果文件自身不列入 artifacts。不要调用工作台 API。';
      const connection = this.connect(job, app, workspace);
      handshakeTimer = setTimeout(() => connection.close(Error('ACP 初始化或创建会话超时')), this.config.connectTimeout || 60000);
      const hello = await this.initialize(connection);
      progress('ACP 握手完成，正在创建阶段会话');
      const session = await connection.agent.request('session/new', {cwd:workspace, mcpServers:[]});
      job.sessionId = session.sessionId;
      if (this.config.mode) {
        if (!session.modes?.availableModes?.some(mode => mode.id === this.config.mode)) throw Error('ACP Agent 不支持配置的会话模式，请检查 MXSTUDIO_ACP_MODE。');
        await connection.agent.request('session/set_mode', {sessionId:job.sessionId, modeId:this.config.mode});
      }
      const {controls} = await this.configureModel(connection, session, modelSettings);
      clearTimeout(handshakeTimer);
      fs.writeFileSync(path.join(runDir, 'execution.json'), JSON.stringify({schema_version:1, provider:'acp', transport:'acp',
        name:this.config.name, agent:hello.agentInfo, session_id:job.sessionId, mode:this.config.mode, permissions:this.config.permissions,
        ...Object.fromEntries(Object.entries(controls).map(([key, option]) => [key, option.value]))}));
      progress('ACP 已连接，正在执行当前步骤');
      job.promptDone = connection.agent.request('session/prompt', {sessionId:job.sessionId, prompt:[{type:'text', text:prompt}]});
      const response = await job.promptDone;
      accepting = false;
      if (job.stopped) return;
      // Text-only topic review has no files to freeze. Other stages stop the agent first.
      if (task.workflow !== workflow || task.stage !== 2) await this.terminate(job);
      if (response.stopReason !== 'end_turn') throw Error('ACP 当前轮次未正常完成（'+response.stopReason+'）；草稿已保留。');
      submitting = true;
      if (fs.existsSync(outputPath)) {
        const file = scopedPath(workspace, outputPath);
        if (fs.statSync(file).size > 180000) throw Error('ACP 结果文件超限');
        text = fs.readFileSync(file, 'utf8');
      }
      const {result, artifactRoot} = freezeFinalSubmission(text, {schema, workspace, runDir, requiredArtifacts, provider:'ACP'});
      const runTopicTurn = async input => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-acp-topic-'));
        try {
          if (job.stopped) return;
          const previousSession = job.sessionId;
          const isolated = await connection.agent.request('session/new', {cwd:directory, mcpServers:[]});
          if (job.stopped) return;
          if (!isolated.sessionId || isolated.sessionId === previousSession || isolated.sessionId === session.sessionId) {
            throw Error('ACP 未创建独立选题会话，请重试。');
          }
          job.sessionId = isolated.sessionId;
          await this.configureModel(connection, isolated, modelSettings);
          if (job.stopped) return;
          text = '';
          topicTurn = accepting = true;
          job.promptDone = connection.agent.request('session/prompt', {
            sessionId:job.sessionId, prompt:[{type:'text', text:input}],
          });
          const turn = await job.promptDone;
          if (turn.stopReason !== 'end_turn') throw Error('ACP 选题审阅未完成，请重试。');
          return text;
        } finally {
          accepting = false;
          fs.rmSync(directory, {recursive:true, force:true});
        }
      };
      if (task.stage !== 2) clearTimeout(timer);
      await this.complete(task, job, result, progress, artifactRoot, runTopicTurn);
    })().catch(error => {
      if (!job.stopped) {
        let message = 'ACP 阶段执行失败，请检查 Agent 登录、模型配置和本轮日志。';
        if (submitting || error.message.startsWith('ACP')) message = error.message;
        if (error.code === 'ENOENT' && !submitting) message = '找不到 ACP 可执行文件，请检查 MXSTUDIO_ACP_COMMAND。';
        if (error.code === -32000) message = 'ACP Agent 需要认证，请先在该 Agent 中完成登录。';
        try { this.store.fail(id, runId, message); } catch {}
      }
    }).finally(async () => {
      accepting = false;
      clearTimeout(timer); clearTimeout(handshakeTimer);
      await this.terminate(job);
      if (job.stderr) {
        try { fs.writeFileSync(path.join(runDir, 'stderr.log'), job.stderr, {mode:0o600}); } catch { /* Always release the job. */ }
      }
      if (this.jobs.get(id) === job) this.jobs.delete(id);
    });
    return job;
  }
  async stop(id) {
    const job = this.jobs.get(id);
    if (!job) return;
    job.stopped = true;
    job.courseAbort.abort();
    if (job.connection && job.sessionId && !job.connection.signal.aborted) {
      await Promise.race([job.connection.agent.notify('session/cancel', {sessionId:job.sessionId}).catch(() => {}), delay(250)]);
      // Allow agents backed by a daemon to acknowledge cancellation before closing stdio.
      if (job.promptDone) await Promise.race([job.promptDone.catch(() => {}), delay(2000)]);
    }
    job.connection?.close();
    await super.stop(id);
  }
  async close() {
    this.probeConnection?.close();
    this.modelProbe?.connection.close();
    await Promise.allSettled([this.probe, this.modelProbe?.done, super.close()]);
  }
}
