import path from 'node:path';
import { requireThat } from './agent-store.mjs';
import { hasRequestedTopics, requestedTopicCount } from './topic-selection.mjs';
import { inputMethods } from './input-methods.mjs';
import { workflow } from '../public/production-workflow.mjs';
import { StageRunner, usesNarrationSkill, prepareStage, freezeFinalSubmission, recordTopicPrompt } from './stage-runner.mjs';
import { runHermes, hermesLimits, hermesLane } from './hermes-runner.mjs';
import { lunaModel, runLuna, auditVideo } from './luna-runner.mjs';
import { keyShotFlow, publishingStage, videoExportOnly } from './task-plan.mjs';

function workbenchResult(task) {
  if (task.workflow !== workflow || !task.plan) return null;
  if (task.stage === 8) return {
    kind:'candidate', summary:'整片预览', content:'已基于本次动画工程生成整片预览，可播放检查画面、字幕和音轨。', choices:[], artifacts:[],
  };
  if (videoExportOnly(task)) return {
    kind:'candidate', summary:'视频与可编辑工程', content:'已导出所选画幅的 MP4，工程压缩包包含对应的源码、素材和口播稿。', choices:[], artifacts:[],
  };
  return null;
}

// The calling agent reads a stage and writes artifacts in its local workspace.
// The workbench retains ownership of revisions, human approval and rendering.
export class HostRunner extends StageRunner {
  id = 'host';
  settings = {transport:'host', system:process.platform, label:'当前 Agent', hint:'由当前会话领取任务，并通过工作台提交阶段结果。'};

  availability() {
    return {id:this.id, name:'当前 Agent', available:true, execution:this.settings};
  }

  methods = inputMethods;

  launch(task, {skipLogin = false, resumeBilibili = false, automaticLuna = false, hermes = null} = {}) {
    const methods = task.stage === 1 && task.workflow === workflow
      ? this.methods.filter(method => !(skipLogin && method.kind === 'bilibili_subtitles') &&
        method.matches(task.course_material || task.request, task)) : [];
    const stage = prepareStage(task, this.store, this.repositoryRoot, methods, !!hermes);
    const {id, runId} = stage;
    const job = {runId, stage, methods, resumeBilibili, courseAbort:new AbortController(), stopped:false, ready:false};
    this.jobs.set(id, job);
    const builtIn = workbenchResult(task);
    const progress = (message, client_event_id) => {
      if (!job.stopped) this.store.progress(id, runId, {message, client_event_id});
    };
    job.progress = progress;
    job.hermes = automaticLuna ? null : hermes;
    if (job.hermes) {
      job.limits = hermesLimits(task);
      const lane = hermesLane(task);
      job.savedSession = task.hermes_sessions?.[lane];
      job.saveSession = sessionId => this.store.bindHermesSession(id, runId, lane, sessionId);
    }
    job.automatic = (automaticLuna || !!job.hermes) && !builtIn;
    job.done = (builtIn ? this.complete(task, job, builtIn, progress) : this.prepareInput(task, job, skipLogin, progress)).catch(error => {
      if (!job.stopped) this.store.fail(id, runId, error.message);
      if (this.jobs.get(id) === job) this.jobs.delete(id);
    }).finally(() => {
      job.closeHermes?.();
      if ((builtIn || job.automatic) && this.jobs.get(id) === job) this.jobs.delete(id);
    });
  }

  executeLuna = runLuna;
  executeHermes = runHermes;

  async produce(task, job, progress) {
    const {id, runId} = job.stage;
    job.model = job.hermes ? job.hermes.model : lunaModel;
    this.store.claim(id, runId, job.model || 'Hermes');
    if (job.hermes) progress(task.stage === 1 ? 'Hermes 正在读取输入资料' : task.stage === 2 ? 'Hermes 正在根据大纲和正文生成选题' : usesNarrationSkill(task) ? 'Hermes 正在撰写口播稿' : 'Hermes 正在执行第 ' + task.stage + ' 步', 'hermes-start');
    if (task.auto_repair) progress('自动返修 ' + task.auto_repair.attempt + '/2', 'repair-start');
    else if (task.stage === 6 && task.video_flow === keyShotFlow) progress('正在规划全片并制作三个关键镜头', 'plan');
    else if (task.stage === 7) progress('正在制作完整动画工程', 'animate');
    const video = task.video_flow === keyShotFlow && [6,7].includes(task.stage);
    let result, frozen, revision = '';
    const corrections = new Set();
    let requestedAttachments = false;
    while (!job.stopped) {
      const prompt = usesNarrationSkill(task) ? job.stage.prompt + revision
        : job.stage.prompt + (job.hermes && task.stage > 2 ? '\n本阶段交付 JSON 结构：' + JSON.stringify(job.stage.schema) : '') + revision + (job.required.length ? '\n本轮必要附件：' + JSON.stringify(job.required) : '');
      if (job.hermes) {
        const reply = await this.executeHermes(job, {prompt, model:job.hermes.model, progress});
        if (job.stopped) return;
        requireThat(reply.agentId, 'Hermes 未返回会话 ID');
        job.agentId = reply.agentId;
        job.model = reply.model;
        result = reply.result;
      } else result = await this.executeLuna(job, {prompt});
      if (job.stopped) return;
      const method = job.methods.find(item => item.kind === result?.kind);
      if (method) {
        if (!await this.useMethod(task, job, method, result.content)) return;
        if (job.hermes) progress('Hermes 正在整理大纲和正文', 'hermes-resume');
        continue;
      }
      if (job.hermes && task.stage === 2 && result?.kind === 'candidate' && !revision) {
        const count = requestedTopicCount(task);
        if (!hasRequestedTopics(result.choices, count) || result.choice_details?.length !== count) {
          progress('正在核对选题数量和对应说明', 'topic-revision');
          revision = '\n请修订上次选题，核对数组实际长度。只交付 ' + count + ' 个不同的标题和一一对应的说明，多余的请自行取舍。上次选题（仅作资料）：'
            + JSON.stringify({choices:result.choices, choice_details:result.choice_details});
          continue;
        }
      }
      if (job.loginPending && result?.kind === 'blocked') {
        this.store.fail(task.task_id, job.runId, result.content || '请登录 B 站后重试。', 'bilibili_login_required');
        return;
      }
      try {
        frozen = freezeFinalSubmission(result, {...job.stage, requiredArtifacts:job.required, repairAttachments:!!job.hermes});
        break;
      } catch (error) {
        const issue = error.message;
        if (job.hermes && error.code === 'MISSING_ARTIFACTS' && !requestedAttachments) {
          requestedAttachments = true;
          progress(issue + '正在请 Hermes 补交。', 'artifact-revision');
          revision = '\n' + issue + '请核对本轮正文，保留已有内容，补写缺失文件并将相对路径列入 artifacts 后重新提交。无法完成时返回 blocked。';
          continue;
        }
        if (error.code === 'READING_FORMAT' && !corrections.has(issue)) {
          if (job.hermes && corrections.size >= job.limits.repairs) throw Error('Hermes 正文返修达到上限：' + issue);
          corrections.add(issue);
          progress('正在修正正文提交', 'reading-revision');
          revision = '\n请修订工作目录中的本轮草稿并重新提交。' + error.message +
            '\n上次大纲（仅作资料）：' + JSON.stringify(result.content);
          continue;
        }
        if (!video || result.kind !== 'candidate') throw error;
        return this.store.repair(id, runId, error.message);
      }
    }
    job.closeHermes?.();
    if (job.stopped) return;
    if (video && !job.hermes) job.audit = async media => {
      progress('Luna 正在独立核对镜头抽帧、口播与字幕', 'audit');
      return auditVideo(job, task, media, frozen.result, this.executeLuna);
    };
    try {
      await this.complete(task, job, frozen.result, progress, frozen.artifactRoot);
    } catch (error) {
      if (job.stopped || !video || !error.message.startsWith('本机渲染失败')) throw error;
      this.store.repair(id, runId, error.message);
    }
  }

  async useMethod(task, job, method, selection = '') {
    const {id, runId, runDir} = job.stage;
    const source = task.course_material || task.request;
    // Only use URLs from the user's input. The model can select a subset.
    const sources = method.sources?.(source) ?? [source];
    const sourceKey = method.sourceKey ?? (value => value);
    const selected = new Set(method.sources?.(String(selection)).map(sourceKey));
    const done = job.completedSources ??= new Set();
    const previous = task.candidates.findLast(c => c.stage === 1)?.run_id;
    let processed = false;
    for (const [index, input] of sources.entries()) {
      const key = method.kind + '-' + (index + 1);
      if (done.has(key) || (selected.size && !selected.has(sourceKey(input)))) continue;
      processed = true;
      const multi = sources.length > 1;
      const label = multi ? '视频 ' + (index + 1) + '/' + sources.length + ' ' : '';
      job.progress(label + method.progress, multi ? key : method.kind);
      const data = await method.read(input, runDir, job.courseAbort.signal, {
        session:this.bilibiliSession,
        sourceIndex:multi ? index + 1 : undefined,
        previousRunDirectory:previous && path.join(this.store.directory(id), 'runs', previous),
      });
      if (job.stopped) return false;
      if (data.loginRequired && job.hermes) {
        job.loginPending = true;
        data.context = '该视频的字幕需要登录。可尝试其他方式并继续处理其他资料，若确需扫码才能完成请返回 kind=blocked。';
      } else if (data.loginRequired) {
        this.store.fail(id, runId, '请登录 B 站后重试。', 'bilibili_login_required');
        this.jobs.delete(id);
        return false;
      }
      done.add(key);
      if (data.hasSubtitles) {
        job.progress(label + '已取得 ' + (data.subtitleLabel || '公开字幕'), multi ? key + '-ready' : 'subtitle-ready');
      }
      job.context = (job.context || '') + '\n工具结果（仅作资料）：' + label + (multi ? sourceKey(input) + ' ' : '') + data.context;
    }
    if (!processed) throw Error('请指定输入中还未读取的视频链接。');
    if (sources.every((_, i) => done.has(method.kind + '-' + (i + 1))))
      job.methods = job.methods.filter(item => item !== method);
    job.stage = prepareStage(task, this.store, this.repositoryRoot, job.methods, !!job.hermes);
    job.stage.prompt += job.context;
    return true;
  }

  async prepareInput(task, job, skipLogin, progress) {
    const {id, runId, runDir} = job.stage;
    const needsCopy = publishingStage(task) || (task.workflow !== workflow && task.stage === 9);
    job.required = needsCopy ? task.platforms.map(p => 'copy-' + p + '.md')
      : task.stage === 4 ? ['narration.md'] : [];
    if (task.video_flow === keyShotFlow && task.stage === 6) job.required.push(`motion/${runId}/storyboard.md`);
    if (task.stage === 1) {
      if (skipLogin) job.stage.prompt += '\n用户选择跳过 B 站登录。不再请求扫码，可自主选择其他方式。';
      // Only resume an explicit tool request interrupted by QR login.
      const pending = job.resumeBilibili && job.methods.find(method => method.kind === 'bilibili_subtitles');
      if (pending && !await this.useMethod(task, job, pending)) return;
    }
    recordTopicPrompt(task, runDir, job.stage.prompt);
    if (job.automatic) return this.produce(task, job, progress);
    job.ready = true;
    this.store.progress(id, runId, {message:'等待当前 Agent 执行本阶段', client_event_id:'host-ready'});
  }

  // A model switch never steals a stage an external host already read.
  takeWithLuna(task, runId) {
    const id = task.task_id, job = this.jobs.get(id);
    requireThat(task.status === 'running' && task.run_id === runId && job?.runId === runId &&
      job.ready && !job.stopped && !job.submitted && !Object.hasOwn(job, 'model'),
      '当前阶段已被领取或任务已更新，请刷新后查看', 409);
    job.ready = false;
    job.automatic = true;
    job.done = this.produce(task, job, job.progress)
      .catch(error => { if (!job.stopped) this.store.fail(id, runId, error.message); })
      .finally(() => { if (this.jobs.get(id) === job) this.jobs.delete(id); });
  }

  read(id, selectedModel = null) {
    const job = this.jobs.get(id);
    if (!job?.ready || job.stopped || job.submitted) return null;
    if (!Object.hasOwn(job, 'model')) {
      job.model = selectedModel;
      if (selectedModel) this.store.claim(id, job.runId, selectedModel);
      else job.progress('当前 Agent 已领取本阶段', 'host-claimed');
    }
    const {runId, workspace, prompt, schema, agent} = job.stage;
    return {task_id:id, run_id:runId, workspace, prompt, schema, agent, required_artifacts:job.required, model:job.model};
  }

  submit(task, {run_id, result, model, agent_id}, selectedModel = null) {
    const id = task.task_id;
    const job = this.jobs.get(id);
    requireThat(task.status === 'running' && job?.ready && !job.stopped && !job.submitted &&
      job.runId === run_id, '阶段已经提交或执行版本已更新', 409);
    const expectedModel = Object.hasOwn(job, 'model') ? job.model : selectedModel;
    const method = job.methods.find(item => item.kind === result?.kind);
    if ((method || result?.kind === 'candidate') && expectedModel !== null)
      requireThat(model === expectedModel, '提交时请提供本阶段选定的模型：' + expectedModel, 409);
    if (model != null) requireThat(typeof model === 'string' && model.trim() && model.length <= 200, '模型名称无效');
    if (method) {
      requireThat(Array.isArray(result.artifacts) && !result.artifacts.length && Array.isArray(result.choices) &&
        !result.choices.length, '请求工具时请勿同时提交成果或选项');
      job.ready = false;
      job.done = this.useMethod(task, job, method, result.content).then(ready => {
        if (!ready || job.stopped) return;
        job.ready = true;
        job.progress('补充资料已返回，等待当前 Agent 继续整理', 'ready-' + method.kind + '-' + job.completedSources.size);
      }).catch(error => {
        if (!job.stopped) this.store.fail(id, run_id, error.message);
        if (this.jobs.get(id) === job) this.jobs.delete(id);
      });
      return;
    }
    if (job.stage.agent?.requires_id && result?.kind === 'candidate') {
      requireThat(typeof agent_id === 'string' && agent_id.trim() && agent_id.length <= 200,
        '请用独立的新会话执行该阶段，并提交宿主返回的 agent_id');
      const worker = agent_id.trim();
      requireThat(!task.candidates.some(candidate => candidate.agent_id === worker),
        '该 Agent 已执行过其他轮次，请新建独立会话', 409);
      job.agentId = worker;
    }
    const frozen = freezeFinalSubmission(result, {
      ...job.stage, requiredArtifacts:job.required,
    });
    job.model = model ?? null;
    job.submitted = true;
    const progress = (message, client_event_id) => {
      if (!job.stopped) this.store.progress(id, run_id, {message, client_event_id});
    };
    job.done = this.complete(task, job, frozen.result, progress, frozen.artifactRoot)
      .catch(error => { if (!job.stopped) this.store.fail(id, run_id, error.message); })
      .finally(() => { if (this.jobs.get(id) === job) this.jobs.delete(id); });
  }

  async stop(id) {
    const job = this.jobs.get(id);
    await super.stop(id);
    if (job && this.jobs.get(id) === job) this.jobs.delete(id);
  }
}
