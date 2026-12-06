import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createInterface } from 'node:readline';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { courseUrl, readCourse } from './course-input.mjs';
import { courseTranscriptPath, workflow } from '../public/production-workflow.mjs';
import { requireThat, safeFile } from './agent-store.mjs';
import { normalizeArtifactPath } from './runtime-paths.mjs';
import { hermesInvocation, executionSettings, workerEnv, workerError } from './hermes-launch.mjs';
import { hermesRunsConfig, runPluginStage, preparePluginReferences, runPluginTopicTurn } from './hermes-plugin-runner.mjs';
import { StageRunner, prepareStage, isVideoProductionStage, usesVideoSkill } from './stage-runner.mjs';
import { parseModelObject } from './model-response.mjs';

export {resultSchema, makePrompt} from './stage-runner.mjs';

const runFile = promisify(execFile);

export class HermesRunner extends StageRunner {
  constructor({ store, repositoryRoot, executable, permissions, spawnProcess = spawn, bilibiliSession }) {
    super({store, repositoryRoot, spawnProcess, bilibiliSession});
    this.id = 'hermes';
    this.invocation = hermesInvocation(executable);
    this.settings = executionSettings({ permissions });
    this.pluginRuns = hermesRunsConfig(process.env,path.dirname(store.root));
  }
  availability() {
    const { command, args } = this.invocation;
    const result = spawnSync(command, [...args, '--version'], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    return { id: 'hermes', available: result.status === 0, version: result.status === 0 ? result.stdout.trim().slice(0, 200) : null,
      execution: {...this.settings, transport:this.pluginRuns?'plugin-runs':'sdk-worker'} };
  }
  async modelSettings(saved, change) {
    if (this.pluginRuns) {
      requireThat(!change, 'Hermes Runs 的模型设置由网关管理', 409);
      return {controls:{}, selected:{}};
    }
    const {command, args} = this.invocation;
    const model = change?.model ?? saved.model ?? '';
    let controls;
    try {
      const {stdout} = await runFile(command, [...args, '--model-settings', model], {timeout:12000, windowsHide:true,
        cwd:this.repositoryRoot, env:workerEnv(this.repositoryRoot, 'workspace')});
      const line = stdout.split('\n').find(value => value.startsWith('{"type": "model_settings"'));
      controls = line ? JSON.parse(line).controls : {};
    } catch { requireThat(false, '无法读取 Hermes 模型设置，请检查本机 Hermes 配置', 502); }
    const selected = {};
    for (const key of ['model', 'effort', 'fast']) {
      const value = change?.[key] ?? saved[key];
      if (value === undefined) continue;
      const allowed = controls[key]?.options.some(option => option.value === value);
      requireThat(!Object.hasOwn(change || {}, key) || allowed, '当前 Hermes 模型不支持此选项');
      if (!allowed) continue;
      selected[key] = controls[key].value = value;
    }
    return {controls, selected};
  }
  async runTopicTurn(job, prompt, budget, modelSettings) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-topic-review-'));
    try {
      if (job.stopped) return;
      const {command, args} = this.invocation;
      const child = this.spawnProcess(command, args, {cwd:directory, env:workerEnv(directory, 'workspace'),
        detached:process.platform !== 'win32', windowsHide:true, stdio:['pipe','pipe','pipe']});
      job.child = child;
      const closed = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', resolve);
      });
      closed.catch(() => {});
      child.stderr.resume();
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({prompt, topic_turn:true, budget, model_settings:modelSettings}));
      let result, errorCode;
      for await (const line of createInterface({input:child.stdout, crlfDelay:Infinity})) {
        if (line.length > 400000) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event.type === 'result') result = event.text;
        if (event.type === 'error') errorCode = event.code;
      }
      if (await closed !== 0 && !job.stopped) throw Error(workerError(errorCode));
      return result;
    } finally {
      fs.rmSync(directory, {recursive:true, force:true});
    }
  }
  launch(task, { skipLogin = false, modelSettings = {} } = {}) {
    const prepared = prepareStage(task, this.store, this.repositoryRoot);
    const {id, runId, budget, workspace, runDir, schema, topicExamples} = prepared;
    const courseIntake = task.workflow === workflow && task.stage === 1;
    const videoTools = isVideoProductionStage(task);
    const settings = videoTools ? executionSettings({permissions:'full-access'})
      : courseIntake ? executionSettings({permissions:'workspace'}) : this.settings;
    let {prompt} = prepared;
    if (this.pluginRuns) {
      const job={runId,stopped:false,child:null,courseAbort:new AbortController()};
      const deadline = Date.now() + budget.milliseconds;
      this.jobs.set(id,job);
      const progress=(message,clientId)=>{ if (!job.stopped) this.store.progress(id,runId,{message,client_event_id:clientId}); };
      job.done=(async()=>{
        const requiredArtifacts=task.stage===9 ? task.platforms.map(p=>'copy-'+p+'.md') : task.stage===4 ? ['narration.md'] : [];
        if (courseIntake) {
          progress('正在获取课程字幕','course-input');
          const previous=task.candidates.findLast(c=>c.stage===1)?.run_id;
          const input=await readCourse(task.request,runDir,job.courseAbort.signal,{session:this.bilibiliSession,skipLogin,
            previousRunDirectory:previous?path.join(this.store.directory(id),'runs',previous):undefined});
          if (job.stopped) return;
          if (input.loginRequired) {
            this.store.fail(id,runId,'未取得字幕，请登录 B 站后重试。','bilibili_login_required'); return;
          }
          prompt+='\n'+input.context;
          if (input.hasSubtitles) {
            requiredArtifacts.push(courseTranscriptPath(runId));
            progress(`已取得 ${input.subtitleLabel || '课程字幕'}，正在整理逐字稿和大纲`, 'course-transcript');
          }
        }
        prompt=preparePluginReferences(this.store,task,this.repositoryRoot,prompt);
        prompt+='\n必须提交的附件：'+JSON.stringify(requiredArtifacts);
        await runPluginStage({config:this.pluginRuns,store:this.store,task,job,prompt,schema,
          permissions:task.stage>=8?'workspace':settings.permissions,requiredArtifacts,
          deadline, complete:(result,artifactRoot)=>this.complete(task,job,result,progress,artifactRoot,
            text => runPluginTopicTurn(this.pluginRuns, text, job, deadline))});
      })().catch(error=>{
        if (!job.stopped) { try { this.store.fail(id,runId,error.message); } catch {} }
      }).finally(()=>{ if (this.jobs.get(id)===job) this.jobs.delete(id); });
      return job;
    }
    fs.writeFileSync(path.join(runDir, 'execution.json'), JSON.stringify({ schema_version: 1, provider:'hermes', ...settings }));
    fs.writeFileSync(path.join(workspace, 'agent-progress.jsonl'), '');
    const token = randomBytes(32).toString('hex');
    const { command, args: prefix } = this.invocation;
    const args = prefix;
    const child = this.spawnProcess(command, args, {
      cwd: workspace, env: { ...workerEnv(workspace, settings.permissions), XIXI_TASK_ID: id, XIXI_RUN_ID: runId, XIXI_RUN_TOKEN: token, XIXI_WORKBENCH_URL: this.baseUrl || '' },
      detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let resolveDone;
    const courseAbort = new AbortController();
    const job = { child, courseAbort, token, runId, stopped: false, done: new Promise(resolve => { resolveDone = resolve; }) };
    this.jobs.set(id, job);
    let response, errorCode;
    let buffer = '', serial = 0, stderr = '', finished = false, fileOffset = 0, fileTail = '';
    let inactivityTimer;
    let modelCalls=0,toolCalls=0;
    const totalTimer=setTimeout(()=>{
      try { this.store.fail(id,runId,'当前阶段超过总执行时限；草稿已保留。'); } catch {}
      void this.stop(id);
    },budget.milliseconds);
    const progress = (message, clientId) => {
      inactivityTimer?.refresh();
      try { this.store.progress(id, runId, { message: message.slice(0, 4000), client_event_id: clientId }); } catch { /* Superseded or already completed. */ }
    };
    child.stdout.setEncoding('utf8').on('data', chunk => {
      buffer += chunk;
      if (buffer.length > 2_000_000) { buffer = ''; return; }
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
        try {
          const event = JSON.parse(line);
          // Only relay tool activity. The model's raw output can contain course material.
          if (event.type === 'heartbeat') progress('模型持续返回输出', 'model-' + (++serial));
          if (event.type === 'status' && typeof event.message === 'string' && event.message.trim())
            progress(event.message, 'status-' + (++serial));
          if (event.type === 'budget') {
            if (event.counter==='request') modelCalls++;
            if (event.counter==='tool') toolCalls++;
            if (modelCalls>budget.requests || toolCalls>budget.tools) {
              try { this.store.fail(id,runId,'当前阶段已达到模型或工具调用预算；草稿已保留。'); } catch {}
              void this.stop(id);
            }
          }
          if (event.type === 'error') errorCode = event.code;
          if (event.type === 'activity') progress('Hermes 正在使用制作工具', 'tool-' + (++serial));
          if (event.type === 'result') response = event;
        } catch { /* Incomplete or unsupported CLI event. */ }
      }
    });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-6000); });
    const poll = setInterval(() => {
      try {
        const file = safeFile(workspace, 'agent-progress.jsonl');
        const size = fs.statSync(file).size;
        if (size <= fileOffset || size > 2_000_000) return;
        fileTail += fs.readFileSync(file).subarray(fileOffset).toString('utf8'); fileOffset = size;
        const lines = fileTail.split('\n'); fileTail = lines.pop();
        for (const line of lines) {
          try { const value = JSON.parse(line); progress(value.message, `file-${value.client_event_id}`); } catch { /* Wait for a valid complete event. */ }
        }
      } catch { /* File not yet available. */ }
    }, 800);
    const finish = async (code, error) => {
      if (finished) return; finished = true; clearInterval(poll);
      if (!job.stopped) {
        try {
          if (error || code !== 0) throw Error(error?.code === 'ENOENT' ? '未找到 Hermes 工作进程，请检查安装路径。' : workerError(errorCode));
          if (typeof response?.text !== 'string' || Buffer.byteLength(response.text) > 200000)
            throw Error('Hermes 的阶段结果缺失或超出大小限制');
          let result;
          try { result = parseModelObject(response.text); } catch { throw Error('Hermes 未返回有效的阶段 JSON，请重试。'); }
          if (!result || !schema.required.every(key => Object.hasOwn(result, key)) ||
              !Object.keys(result).every(key => Object.hasOwn(schema.properties, key)) ||
              !Object.entries(schema.properties).every(([key, field]) => field.type === 'string'
                ? typeof result[key] === 'string' : Array.isArray(result[key]) && result[key].every(v => typeof v === 'string')) ||
              !['candidate','blocked'].includes(result.kind)) throw Error('Hermes 阶段结果不符合字段约定');
          fs.writeFileSync(path.join(runDir, 'execution.json'), JSON.stringify({schema_version:1, provider:'hermes',
            ...settings, session_id:response.session_id, model:response.model, effort:response.effort}));
          if (Array.isArray(result.artifacts)) {
            result.artifacts = result.artifacts.map(normalizeArtifactPath);
          }
          const topicTurn = text => this.runTopicTurn(job, text, budget, modelSettings);
          if (task.stage !== 2) clearTimeout(totalTimer);
          await this.complete(task,job,result,progress,undefined,topicTurn);
        } catch (failure) {
          try { this.store.fail(id, runId, failure.message); } catch { /* Stale completion. */ }
        }
      }
      // Diagnostics are local only; UI receives actionable errors, not raw stderr.
      if (stderr) {
        try { fs.writeFileSync(path.join(runDir, 'stderr.log'), stderr, { mode: 0o600 }); } catch { /* Cleanup must still finish. */ }
      }
      clearTimeout(inactivityTimer); clearTimeout(totalTimer);
      if (this.jobs.get(id) === job) this.jobs.delete(id);
      resolveDone();
    };
    inactivityTimer = setTimeout(() => {
      try { this.store.fail(id, runId, '当前阶段已连续30分钟没有返回模型、工具或渲染进度，已停止。可检查成果后重试。'); } catch {}
      void this.stop(id);
    }, 30 * 60 * 1000);
    child.once('error', error => finish(null, error));
    child.once('close', code => finish(code));
    child.stdin.on('error', () => {});
    const requiredArtifacts = [];
    if (task.workflow === workflow && task.stage === 9) {
      requiredArtifacts.push(...task.platforms.map(platform => 'copy-'+platform+'.md'));
      prompt += '\n本轮只提交这些文案附件：'+JSON.stringify(requiredArtifacts)+'。工作台会随成片和封面交付。';
    }
    const motionFormats = usesVideoSkill(task) ? task.formats : [];
    if (motionFormats.length) prompt += '\n为所选画幅交付 createScene 场景和 mx-studio v2 清单。可直接写清单，也可调用 save_motion_plan。最后在 artifacts 同时列出清单、场景代码、所有依赖与音轨。';
    const submit = text => child.stdin.end(JSON.stringify({prompt:text, topic_examples:topicExamples,
      required_artifacts:requiredArtifacts, motion_formats:motionFormats, video_tools:videoTools, budget, model_settings:modelSettings}));
    if (courseIntake) {
      progress(courseUrl(task.request) ? '正在获取课程字幕' : '正在准备已提供的课程资料', 'course-input');
      const previousRunId = task.candidates.findLast(candidate => candidate.stage === 1)?.run_id;
      const previousRunDirectory = /^[a-f0-9-]{36}$/.test(previousRunId)
        ? path.join(this.store.directory(id), 'runs', previousRunId)
        : undefined;
      readCourse(task.request, runDir, courseAbort.signal, { session: this.bilibiliSession, skipLogin, previousRunDirectory })
        .then(({ context, hasSubtitles, subtitleLabel, loginRequired }) => {
          if (job.stopped || finished) return;
          if (loginRequired) {
            this.store.fail(id, runId, '未取得这个视频的字幕。可扫码登录 B 站后重试，或继续使用已有的课程资料。', 'bilibili_login_required');
            void this.stop(id);
            return;
          }
          if (hasSubtitles) {
            requiredArtifacts.push(courseTranscriptPath(runId));
            progress(`已取得 ${subtitleLabel || '课程字幕'}，正在整理逐字稿和大纲`, 'course-transcript');
          }
          submit(prompt+'\n'+context);
        })
        .catch(() => { if (!job.stopped && !finished) submit(prompt+'\n未取得字幕。请核对用户提供的课程原文。'); });
    } else {
      progress('正在准备本轮任务与已确认资料', 'prepare-input');
      submit(prompt);
    }
    return job;
  }
}
