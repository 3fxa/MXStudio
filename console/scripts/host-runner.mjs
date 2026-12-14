import path from 'node:path';
import { requireThat } from './agent-store.mjs';
import { readCourse } from './course-input.mjs';
import { courseTranscriptPath, workflow } from '../public/production-workflow.mjs';
import { StageRunner, prepareStage, freezeFinalSubmission, recordTopicPrompt } from './stage-runner.mjs';
import { publishingStage, videoExportOnly } from './task-plan.mjs';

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

  launch(task, {skipLogin = false} = {}) {
    const stage = prepareStage(task, this.store, this.repositoryRoot);
    const {id, runId} = stage;
    const job = {runId, stage, courseAbort:new AbortController(), stopped:false, ready:false};
    this.jobs.set(id, job);
    const builtIn = workbenchResult(task);
    const progress = (message, client_event_id) => {
      if (!job.stopped) this.store.progress(id, runId, {message, client_event_id});
    };
    job.done = (builtIn ? this.complete(task, job, builtIn, progress) : this.prepareInput(task, job, skipLogin)).catch(error => {
      if (!job.stopped) this.store.fail(id, runId, error.message);
      if (this.jobs.get(id) === job) this.jobs.delete(id);
    }).finally(() => {
      if (builtIn && this.jobs.get(id) === job) this.jobs.delete(id);
    });
  }

  async prepareInput(task, job, skipLogin) {
    const {id, runId, runDir} = job.stage;
    const needsCopy = publishingStage(task) || (task.workflow !== workflow && task.stage === 9);
    job.required = needsCopy ? task.platforms.map(p => 'copy-' + p + '.md')
      : task.stage === 4 ? ['narration.md'] : [];
    if (task.stage === 1) {
      const previous = task.candidates.findLast(c => c.stage === 1)?.run_id;
      const course = await readCourse(task.course_material ?? task.request, runDir, job.courseAbort.signal, {
        session:this.bilibiliSession, skipLogin,
        previousRunDirectory:previous && path.join(this.store.directory(id), 'runs', previous),
      });
      if (job.stopped) return;
      if (course.loginRequired) {
        this.store.fail(id, runId, '请登录 B 站后重试。', 'bilibili_login_required');
        this.jobs.delete(id);
        return;
      }
      job.stage.prompt += '\n' + course.context;
      if (course.hasSubtitles) job.required.push(courseTranscriptPath(runId));
    }
    recordTopicPrompt(task, runDir, job.stage.prompt);
    job.ready = true;
    this.store.progress(id, runId, {message:'等待当前 Agent 执行本阶段', client_event_id:'host-ready'});
  }

  read(id, selectedModel = null) {
    const job = this.jobs.get(id);
    if (!job?.ready || job.stopped || job.submitted) return null;
    if (!Object.hasOwn(job, 'model')) job.model = selectedModel;
    const {runId, workspace, prompt, schema} = job.stage;
    return {task_id:id, run_id:runId, workspace, prompt, schema, required_artifacts:job.required, model:job.model};
  }

  submit(task, {run_id, result, model}, selectedModel = null) {
    const id = task.task_id;
    const job = this.jobs.get(id);
    requireThat(task.status === 'running' && job?.ready && !job.stopped && !job.submitted &&
      job.runId === run_id, '阶段已经提交或执行版本已更新', 409);
    const expectedModel = Object.hasOwn(job, 'model') ? job.model : selectedModel;
    if (result?.kind === 'candidate' && expectedModel !== null)
      requireThat(model === expectedModel, '提交时请提供本阶段选定的模型：' + expectedModel, 409);
    const frozen = freezeFinalSubmission(result, {
      ...job.stage, requiredArtifacts:job.required,
    });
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
