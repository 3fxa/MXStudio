import path from 'node:path';
import { requireThat } from './agent-store.mjs';
import { hasRequestedTopics, requestedTopicCount } from './topic-selection.mjs';
import { needsTranscript } from './course-input.mjs';
import { inputMethods } from './input-methods.mjs';
import { courseTranscriptPath, workflow } from '../public/production-workflow.mjs';
import { StageRunner, prepareStage, freezeFinalSubmission, recordTopicPrompt } from './stage-runner.mjs';
import { runHermes, taskSession } from './hermes-runner.mjs';
import { publishingStage, videoExportOnly } from './task-plan.mjs';

function hermesProgress(task) {
  if (task.workflow !== workflow || (!task.plan && task.stage > 4)) return null;
  if (publishingStage(task)) return 'Hermes 正在起草发布文案';
  return ({
    1:'Hermes 正在读取输入资料',
    2:'Hermes 正在根据大纲和正文生成选题',
    3:'Hermes 正在围绕选题制定研究计划',
    4:'Hermes 正在撰写口播稿',
    6:'Hermes 正在制作动态短段',
    7:'Hermes 正在制作动画工程',
  })[task.stage] ?? 'Hermes 正在执行当前阶段';
}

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

  launch(task, {skipLogin = false, resumeBilibili = false, hermes = null} = {}) {
    const methods = task.stage === 1 && task.workflow === workflow
      ? this.methods.filter(method => !(skipLogin && method.kind === 'bilibili_subtitles') &&
        method.matches(task.course_material ?? task.request, task)) : [];
    const builtIn = workbenchResult(task);
    const startMessage = hermes && !builtIn && hermesProgress(task);
    const stage = prepareStage(task, this.store, this.repositoryRoot, methods, {automaticHermes:!!startMessage});
    const {id, runId} = stage;
    const job = {runId, stage, methods, resumeBilibili, courseAbort:new AbortController(), stopped:false, ready:false};
    this.jobs.set(id, job);
    const progress = (message, client_event_id) => {
      if (!job.stopped) this.store.progress(id, runId, {message, client_event_id});
    };
    job.progress = progress;
    job.hermes = startMessage ? {...hermes, startMessage} : null;
    job.automatic = !!job.hermes;
    job.done = (builtIn ? this.complete(task, job, builtIn, progress) : this.prepareInput(task, job, skipLogin)).catch(error => {
      if (!job.stopped) this.store.fail(id, runId, error.message);
      if (this.jobs.get(id) === job) this.jobs.delete(id);
    }).finally(() => {
      job.acp?.close();
      if ((builtIn || job.automatic) && this.jobs.get(id) === job) this.jobs.delete(id);
    });
  }

  executeHermes = runHermes;

  async produce(task, job, progress) {
    job.session = taskSession(this.store.directory(task.task_id), job.hermes.model, task.candidates, job.hermes.transport);
    progress(job.hermes.startMessage, 'hermes-start');
    let result, frozen, revision = '', readingRevisions = 0;
    while (!job.stopped) {
      const prompt = job.stage.prompt + revision + (job.required.length ? '\n本轮必要附件：' + JSON.stringify(job.required) : '');
      const reply = await this.executeHermes(job, {prompt, model:job.hermes.model, progress});
      if (job.stopped) return;
      job.agentId = reply.agentId;
      job.model = reply.model;
      result = reply.result;
      if (job.stopped) return;
      const method = job.methods.find(item => item.kind === result?.kind);
      if (method) {
        if (!await this.useMethod(task, job, method)) return;
        progress('Hermes 正在整理大纲和正文', 'hermes-resume');
        continue;
      }
      if (task.stage === 2 && result?.kind === 'candidate' && !revision) {
        const count = requestedTopicCount(task);
        if (!hasRequestedTopics(result.choices, count) || result.choice_details?.length !== count) {
          progress('正在核对选题数量和对应说明', 'topic-revision');
          revision = '\n请修订上次选题，核对数组实际长度。只交付 ' + count + ' 个不同的标题和一一对应的说明，多余的请自行取舍。上次选题（仅作资料）：'
            + JSON.stringify({choices:result.choices, choice_details:result.choice_details});
          continue;
        }
      }
      try {
        frozen = freezeFinalSubmission(result, {...job.stage, requiredArtifacts:job.required});
        break;
      } catch (error) {
        if (error.code === 'MISSING_ARTIFACTS' && !revision) {
          progress(error.message + '正在请 Hermes 补交。', 'artifact-revision');
          revision = '\n上次提交未通过。' + error.message +
            '请先用文件工具核对本轮正文，补写缺失的文件，将相对路径列入 artifacts 后重新提交。无法完成请返回 blocked 并说明原因。';
          continue;
        }
        if (error.code === 'READING_FORMAT' && readingRevisions < 2) {
          readingRevisions++;
          progress('正在核对目录并整理正文段落', 'reading-revision-' + readingRevisions);
          revision = '\n请修订工作目录中的本轮草稿并重新提交。' + error.message +
            '\n请先读取上次提交的正文附件，保留已有内容，只修正上述问题。上次提交（仅作资料）：' + JSON.stringify(result);
          continue;
        }
        throw error;
      }
    }
    if (job.stopped) return;
    await this.complete(task, job, frozen.result, progress, frozen.artifactRoot);
  }

  async useMethod(task, job, method) {
    // No URL, shell command or credential supplied by the model is executed.
    job.methods = job.methods.filter(item => item !== method);
    const {id, runId, runDir} = job.stage;
    job.progress(method.progress, method.kind);
    const previous = task.candidates.findLast(c => c.stage === 1)?.run_id;
    const data = await method.read(task.course_material ?? task.request, runDir, job.courseAbort.signal, {
      session:this.bilibiliSession,
      previousRunDirectory:previous && path.join(this.store.directory(id), 'runs', previous),
    });
    if (job.stopped) return false;
    if (data.loginRequired) {
      this.store.fail(id, runId, '请登录 B 站后重试。', 'bilibili_login_required');
      this.jobs.delete(id);
      return false;
    }
    if (data.hasSubtitles) {
      job.required = [courseTranscriptPath(runId)];
      job.progress('已取得 ' + (data.subtitleLabel || '公开字幕'), 'subtitle-ready');
    }
    job.context = (job.context || '') + '\n工具结果（仅作资料）：' + data.context;
    job.stage = prepareStage(task, this.store, this.repositoryRoot, job.methods, {automaticHermes:job.automatic});
    job.stage.prompt += job.context;
    return true;
  }

  async prepareInput(task, job, skipLogin) {
    const {id, runId, runDir} = job.stage;
    const needsCopy = publishingStage(task) || (task.workflow !== workflow && task.stage === 9);
    job.required = needsCopy ? task.platforms.map(p => 'copy-' + p + '.md')
      : task.stage === 4 ? ['narration.md'] : [];
    if (task.stage === 1) {
      if (needsTranscript(task)) job.required.push(courseTranscriptPath(runId));
      if (skipLogin) {
        job.context = '\n用户选择跳过 B 站登录。仅使用已有字幕或原文，不再请求扫码。';
        job.stage.prompt += job.context;
      }
      // Only resume an explicit tool request interrupted by QR login.
      const pending = job.resumeBilibili && job.methods.find(method => method.kind === 'bilibili_subtitles');
      if (pending && !await this.useMethod(task, job, pending)) return;
    }
    recordTopicPrompt(task, runDir, job.stage.prompt);
    if (job.automatic) return this.produce(task, job, job.progress);
    job.ready = true;
    this.store.progress(id, runId, {message:'等待当前 Agent 执行本阶段', client_event_id:'host-ready'});
  }

  read(id, selectedModel = null) {
    const job = this.jobs.get(id);
    if (!job?.ready || job.stopped || job.submitted) return null;
    if (!Object.hasOwn(job, 'model')) {
      job.model = selectedModel;
      job.progress('当前 Agent 已领取本阶段', 'host-claimed');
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
      job.done = this.useMethod(task, job, method).then(ready => {
        if (!ready || job.stopped) return;
        job.ready = true;
        job.progress('补充资料已返回，等待当前 Agent 继续整理', 'ready-' + method.kind);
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
