import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

export const stages = ['课程输入', '选题', '研究与计划', '口播稿', '视觉风格', '视频制作', '预览与修改', '发布包', '发布与沉淀'];
export const digest = value => createHash('sha256').update(value).digest('hex');
export function requireThat(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
export function textField(value, limit = 20000) {
  requireThat(typeof value === 'string' && value.trim().length > 0 && value.length <= limit, '文本为空或过长');
  return value.trim();
}
export function safeFile(root, relative) {
  requireThat(typeof relative === 'string' && relative.length < 1024 && !relative.includes('\\') && !path.isAbsolute(relative) && relative.split('/').every(p => p && p !== '.' && p !== '..'), '非法文件路径');
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    requireThat(!fs.lstatSync(current).isSymbolicLink(), '不接受符号链接');
  }
  requireThat(fs.statSync(current).isFile(), '不是文件');
  return current;
}

// One atomic file contains both state and its ordered event journal.
// A single local server owns this store; no read/modify/write await boundary.
export class TaskStore extends EventEmitter {
  constructor(root) {
    super();
    this.root = root;
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    for (const task of this.list()) {
      if (task.status === 'running') this.change(task.task_id, 'interrupted', current => {
        current.status = 'interrupted';
        current.error = '服务已重启。请检查已有文件后重试当前阶段。';
      });
    }
  }
  directory(id) {
    requireThat(/^[a-f0-9-]{36}$/.test(id || ''), '任务不存在', 404);
    return path.join(this.root, id);
  }
  workspace(id) { return path.join(this.directory(id), 'workspace'); }
  get(id) {
    const file = path.join(this.directory(id), 'task.json');
    requireThat(fs.existsSync(file), '任务不存在', 404);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  list() {
    return fs.readdirSync(this.root).filter(id => /^[a-f0-9-]{36}$/.test(id) && fs.existsSync(path.join(this.root, id, 'task.json'))).map(id => this.get(id));
  }
  write(task) {
    const dir = this.directory(task.task_id);
    const temp = path.join(dir, 'task.json.tmp');
    fs.writeFileSync(temp, JSON.stringify(task), { mode: 0o600 });
    fs.renameSync(temp, path.join(dir, 'task.json'));
  }
  event(task, type, data = {}) {
    const event = { schema_version: 1, event_id: task.events.length + 1, type, task_id: task.task_id, run_id: task.run_id, revision: task.revision, stage: task.stage, at: new Date().toISOString(), ...data };
    task.updated_at = event.at;
    task.events.push(event);
    return event;
  }
  change(id, type, update, data = {}) {
    const task = this.get(id);
    update(task);
    const event = this.event(task, type, data);
    this.write(task);
    this.emit(id, event);
    return task;
  }
  create(input) {
    const request = textField(input.request);
    const platforms = input.platforms || ['xhs'], formats = input.formats || ['portrait'];
    requireThat(Array.isArray(platforms) && platforms.length && platforms.length <= 4 && platforms.every(p => ['xhs', 'bili', 'douyin', 'channels'].includes(p)), '请选择发布平台');
    requireThat(Array.isArray(formats) && formats.length && formats.length <= 3 && formats.every(p => ['portrait', 'landscape', 'square'].includes(p)), '请选择画幅');
    requireThat(input.provider === undefined || input.provider === 'codex', '尚未安装该 Agent 适配器');
    const task = { schema_version: 1, task_id: randomUUID(), request, platforms: [...new Set(platforms)], formats: [...new Set(formats)], provider: 'codex', stage: 1, revision: 0, run_id: null, status: 'idle', candidate: null, candidates: [], decisions: [], feedback: [], events: [], error: null };
    fs.mkdirSync(path.join(this.workspace(task.task_id), 'motion'), { recursive: true, mode: 0o700 });
    this.event(task, 'created');
    this.write(task);
    return task;
  }
  start(id) {
    return this.change(id, 'started', task => {
      requireThat(['idle', 'failed', 'interrupted', 'cancelled'].includes(task.status), '当前状态不能启动', 409);
      task.run_id = randomUUID(); task.revision++; task.status = 'running'; task.candidate = null; task.error = null;
    });
  }
  current(task, runId) { requireThat(task.status === 'running' && task.run_id === runId, '执行已结束或版本已过期', 409); }
  progress(id, runId, data) {
    const message = textField(data.message, 4000);
    const clientId = textField(data.client_event_id, 128);
    const task = this.get(id);
    this.current(task, runId);
    const old = task.events.find(e => e.run_id === runId && e.client_event_id === clientId);
    if (old) { requireThat(old.message === message, '重复事件内容不一致', 409); return task; }
    requireThat(task.events.filter(e => e.run_id === runId && e.type === 'progress').length < 2000, '本轮进展条数已达上限', 429);
    return this.change(id, 'progress', () => {}, { message, client_event_id: clientId });
  }
  result(id, runId, input) {
    const task = this.get(id);
    const submissionHash = digest(JSON.stringify(input));
    if (task.candidate?.run_id === runId && task.candidate.submission_hash === submissionHash) return task;
    this.current(task, runId);
    requireThat(['candidate', 'blocked'].includes(input.kind), '结果 kind 无效');
    const summary = textField(input.summary, 2000), content = textField(input.content, 100000);
    if (input.kind === 'blocked') return this.fail(id, runId, summary + '\n' + content);
    const choices = input.choices || [], artifacts = input.artifacts || [];
    requireThat(Array.isArray(choices) && choices.length <= 12 && choices.every(v => typeof v === 'string' && v.trim() && v.length <= 1000) && new Set(choices).size === choices.length, '候选选项无效');
    requireThat(Array.isArray(artifacts) && artifacts.length <= 30, '文件列表无效');
    const candidateId = randomUUID(), snapshot = path.join(this.directory(id), 'candidates', candidateId);
    let totalBytes = 0;
    const files = artifacts.map(relative => {
      const file = safeFile(this.workspace(id), relative);
      requireThat(fs.statSync(file).size <= 64 * 1024 * 1024, '单个附件不能超过64MB');
      totalBytes += fs.statSync(file).size;
      requireThat(totalBytes <= 256 * 1024 * 1024, '附件总量不能超过256MB');
      const bytes = fs.readFileSync(file), sha256 = digest(bytes);
      return { path: relative, sha256, bytes };
    });
    fs.mkdirSync(snapshot, { recursive: true });
    for (const file of files) fs.writeFileSync(path.join(snapshot, file.sha256), file.bytes);
    const motionFile = path.join(this.workspace(id), 'motion/.showreel-progress/status.json');
    const motion = fs.existsSync(motionFile) ? JSON.parse(fs.readFileSync(motionFile, 'utf8')).preview : null;
    const candidate = { candidate_id: candidateId, run_id: runId, stage: task.stage, revision: task.revision, summary, content, choices, artifacts: files.map(({ bytes, ...file }) => file), motion_revision: motion?.id || null, submission_hash: submissionHash };
    candidate.sha256 = digest(JSON.stringify(candidate));
    return this.change(id, 'candidate', current => {
      current.candidate = candidate; current.candidates.push(candidate); current.status = 'waiting';
    }, { candidate_id: candidateId });
  }
  answer(id, input) {
    const task = this.get(id);
    const old = task.decisions.find(d => d.candidate_id === input.candidate_id);
    if (old) {
      requireThat(old.sha256 === input.sha256 && old.choice === (input.choice || '') && old.note === (input.note || ''), '该版本已有不同的确认', 409);
      return { task, duplicate: true };
    }
    const c = task.candidate;
    requireThat(task.status === 'waiting' && c?.candidate_id === input.candidate_id && c.sha256 === input.sha256, '候选已过期，请刷新后确认', 409);
    requireThat(c.choices.length ? c.choices.includes(input.choice) : !input.choice, '请选择一个当前候选');
    requireThat(typeof (input.note || '') === 'string' && (input.note || '').length <= 10000, '确认备注过长');
    for (const file of c.artifacts) requireThat(digest(fs.readFileSync(path.join(this.directory(id), 'candidates', c.candidate_id, file.sha256))) === file.sha256, '附件已变化，请重新生成', 409);
    return { duplicate: false, task: this.change(id, 'approved', current => {
      current.decisions.push({ candidate_id: c.candidate_id, sha256: c.sha256, stage: current.stage, revision: c.revision, choice: input.choice || '', note: input.note || '', at: new Date().toISOString(), source: 'workbench' });
      current.candidate = null;
      if (current.stage === 9) current.status = 'complete';
      else { current.stage++; current.status = 'idle'; }
    }, { decision: { candidate_id: c.candidate_id, sha256: c.sha256, choice: input.choice || '', note: input.note || '', approved_stage: task.stage } }) };
  }
  feedback(id, input) {
    const message = textField(input.message, 10000);
    const target = input.target_stage;
    return this.change(id, 'feedback', task => {
      requireThat(input.run_id === task.run_id && input.revision === task.revision, '反馈版本已过期', 409);
      requireThat(Number.isInteger(target) && target >= 1 && target <= task.stage, '返修阶段无效');
      requireThat(input.time_seconds == null || (Number.isFinite(input.time_seconds) && input.time_seconds >= 0), '时间点无效');
      for (const key of ['shot', 'motion_revision']) requireThat(input[key] == null || (typeof input[key] === 'string' && input[key].length <= 128), '镜头或版本无效');
      task.feedback.push({ message, run_id: task.run_id, revision: task.revision, candidate_id: task.candidate?.candidate_id || null, target_stage: target, shot: input.shot || null, time_seconds: input.time_seconds ?? null, motion_revision: input.motion_revision || null, at: new Date().toISOString() });
      task.decisions = task.decisions.filter(d => d.stage < target);
      task.stage = target; task.status = 'cancelled'; task.candidate = null;
    }, { message });
  }
  fail(id, runId, message) {
    return this.change(id, 'failed', task => { this.current(task, runId); task.status = 'failed'; task.error = String(message).slice(0, 6000); });
  }
  cancel(id) {
    return this.change(id, 'cancelled', task => {
      requireThat(task.status !== 'complete', '任务已完成', 409);
      task.status = 'cancelled'; task.candidate = null;
    });
  }
}
