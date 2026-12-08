import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

import { courseTranscriptPath, maxTaskRequestLength, taskRequestLimitMessage, workflow } from '../public/production-workflow.mjs';
import { courseSubtitleFiles, hasSubtitleCues } from './course-input.mjs';
import { createMaterials, validateStage } from './materials.mjs';
import { validPathComponent } from './runtime-paths.mjs';
import { updateProgress } from '../../vendor/skills/motion-showreel/scripts/lib/editor-progress.mjs';
import { requestedTopicCount } from './topic-selection.mjs';
export const digest = value => createHash('sha256').update(value).digest('hex');
export const playbackRates = Object.freeze([1, 1.2, 1.5, 2]);
export function requireThat(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
export function textField(value, limit = 20000) {
  requireThat(typeof value === 'string' && value.trim().length > 0 && value.length <= limit, '文本为空或过长');
  return value.trim();
}
export function safeFile(root, relative) {
  requireThat(typeof relative === 'string' && relative.length < 1024 && !relative.includes('\\') && !path.isAbsolute(relative) && relative.split('/').every(validPathComponent), '非法文件路径');
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    requireThat(!fs.lstatSync(current).isSymbolicLink(), '不接受符号链接');
  }
  requireThat(fs.statSync(current).isFile(), '不是文件');
  return current;
}

export function readApprovedNarration(task, directory) {
  const decision = task.decisions.find(item => item.stage === 4);
  if (!decision) return null;
  const candidate = task.candidates.find(item => item.candidate_id === decision.candidate_id);
  requireThat(candidate?.stage === 4 && candidate.sha256 === decision.sha256, '已确认的口播版本不符');
  const artifact = candidate.artifacts.find(item => item.path === 'narration.md');
  requireThat(/^[a-f0-9]{64}$/.test(artifact?.sha256), '缺少已确认的 narration.md');
  const bytes = fs.readFileSync(safeFile(directory, 'candidates/'+candidate.candidate_id+'/'+artifact.sha256));
  requireThat(digest(bytes) === artifact.sha256, '已确认口播快照内容发生变化');
  return { candidate, artifact, bytes };
}

function readDraft(files) {
  const manifest = files.find(file => file.path === 'xhs-draft.json');
  requireThat(manifest, '请提交 xhs-draft.json 和对应视频');
  requireThat(manifest.bytes.length <= 16000, '小红书发布清单过大');
  const draft = JSON.parse(manifest.bytes.toString('utf8'));
  requireThat(draft?.schema_version === 1 && typeof draft.title === 'string' && draft.title.trim() && [...draft.title].length <= 20, '小红书标题需为 1–20 字');
  requireThat(typeof draft.content === 'string' && draft.content.trim() && [...draft.content].length <= 1000, '小红书正文需为 1–1000 字');
  const file = files.find(item => item.path === draft.video);
  requireThat(file && /\.mp4$/i.test(file.path) && file.bytes.length > 8 && file.bytes.toString('ascii', 4, 8) === 'ftyp', '小红书清单需引用本候选的 MP4 视频附件');
  return { title: draft.title.trim(), content: draft.content.trim(), video: file.path, video_sha256: file.sha256 };
}

function readReceipt(task, files) {
  const decision = task.decisions.find(d => d.stage === 8);
  const pkg = decision && task.candidates.find(candidate => candidate.candidate_id === decision.candidate_id &&
    candidate.sha256 === decision.sha256 && candidate.xhs_draft);
  const file = files.find(item => item.path === 'xhs-draft-receipt.json');
  requireThat(pkg && file && file.bytes.length <= 16000, '缺少草稿箱回执或已确认的发布包');
  const r = JSON.parse(file.bytes.toString('utf8'));
  requireThat(r?.schema_version === 1 && r.package_sha256 === pkg.sha256 &&
    r.video_sha256 === pkg.xhs_draft.video_sha256 && r.title === pkg.xhs_draft.title, '草稿回执与已确认的内容版本不符');
  const account = textField(r.account, 200);
  requireThat(typeof r.saved_at === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(r.saved_at) && Number.isFinite(Date.parse(r.saved_at)), '需要平台显示的保存时间');
  const proof = files.find(item => item.path === r.evidence);
  const png = proof?.bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const jpg = proof?.bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
  requireThat(proof && /\.(jpe?g|png)$/i.test(proof.path) && (png || jpg), '需要草稿箱实测截图');
  return { title: r.title, account, saved_at: r.saved_at, package_sha256: pkg.sha256, video_sha256: r.video_sha256, evidence: proof.path };
}

function taskState(taskId, { request, course_material, platforms, formats, provider = 'hermes' }, provenance) {
  const task = { schema_version:1, workflow, video_flow:'mx-studio-short-preview', save_xhs_draft:false, task_id:taskId, request,
    platforms:[...new Set(platforms)], formats:[...new Set(formats)], provider, stage:1, revision:0,
    run_id:null, status:'idle', candidate:null, candidates:[], decisions:[], feedback:[], events:[], error:null };
  if (course_material !== undefined) task.course_material = course_material;
  if (provenance) task.provenance = provenance;
  return task;
}

function copyForkPreview(source, destination, root, preview) {
  const directory = '.showreel-progress/revisions/' + preview.id + '/project';
  requireThat(/^\d+-[a-f0-9]{8}$/.test(preview.id) && preview.directory === directory,
    '原任务的已确认预览路径无效', 409);
  const entry = safeFile(source, root + '/' + directory + '/index.html');
  fs.cpSync(path.dirname(entry), path.join(destination, root, directory), {
    recursive:true, mode:fs.constants.COPYFILE_FICLONE,
    filter(file) {
      const stat = fs.lstatSync(file);
      requireThat(stat.isFile() || stat.isDirectory(), '预览工程包含不支持的文件', 409);
      return true;
    },
  });
}

function copyForkInputs(source, destination, task) {
  const workspace = path.join(destination, 'workspace');
  fs.mkdirSync(path.join(workspace, 'motion'), { recursive:true, mode:0o700 });
  const previews = new Map();
  for (const candidate of task.candidates) {
    requireThat(/^[a-f0-9-]{36}$/.test(candidate.candidate_id), '原任务的候选编号无效', 409);
    const relative = 'candidates/' + candidate.candidate_id;
    fs.mkdirSync(path.join(destination, relative), { recursive:true });
    for (const file of candidate.artifacts) {
      requireThat(/^[a-f0-9]{64}$/.test(file.sha256), '原任务的附件校验码无效', 409);
      const copy = relative + '/' + file.sha256;
      const bytes = fs.readFileSync(safeFile(source, copy));
      requireThat(digest(bytes) === file.sha256, '原任务的已确认附件已变化，无法分叉', 409);
      fs.writeFileSync(path.join(destination, copy), bytes);
      if ((candidate.stage === 4 && file.path === 'narration.md') ||
          (candidate.stage === 6 && file.path === 'storyboard.md')) {
        fs.writeFileSync(path.join(workspace, file.path), bytes);
      }
    }
    if (candidate.stage === 1 && /^[a-f0-9-]{36}$/.test(candidate.run_id || '')) {
      const run = 'runs/' + candidate.run_id;
      for (const file of courseSubtitleFiles(path.join(source, run))) {
        const relative = run + '/course/' + file;
        const target = path.join(destination, relative);
        fs.mkdirSync(path.dirname(target), { recursive:true });
        fs.copyFileSync(safeFile(source, relative), target);
      }
    }
    if (candidate.stage !== 7 && candidate.stage !== 8 && !(candidate.stage === 6 && candidate.preview_run)) continue;
    requireThat(/^[a-f0-9-]{36}$/.test(candidate.preview_run || ''), '原任务缺少已确认的预览工程', 409);
    const stage = candidate.stage === 6 || candidate.stage === 7 ? 'scenes' : 'review';
    for (const format of task.formats) {
      const revision = candidate.motion_revisions?.[format];
      requireThat(/^\d+-[a-f0-9]{8}$/.test(revision || ''), '原任务缺少已确认的预览版本', 409);
      const root = 'preview/' + candidate.preview_run + '/' + format;
      const status = JSON.parse(fs.readFileSync(safeFile(source, root + '/.showreel-progress/status.json'), 'utf8'));
      const history = status.previews || [];
      const approvedIndex = history.findIndex(item => item.id === revision);
      const preview = history[approvedIndex] || status.preview;
      requireThat(preview?.id === revision && preview.stage === stage &&
        (stage !== 'review' || preview.final), '原任务的已确认预览版本不可用', 409);
      // Preview history is append-only. A later unfinished shot must not replace the approved version.
      const selectedShots = stage === 'scenes' && approvedIndex >= 0 ? new Map(history.slice(0, approvedIndex)
        .filter(item => item.stage === 'scenes' && item.shot).map(item => [item.shot, item])) : new Map();
      const shots = [...selectedShots.values()].map(item => ({
        id:item.shot, name:item.name, preview:item, updatedAt:item.publishedAt,
      }));
      const inherited = [...selectedShots.values(), preview];
      for (const item of inherited) copyForkPreview(source, destination, root, item);
      const versions = [...(previews.get(root) || []), ...inherited];
      previews.set(root, versions);
      updateProgress(path.join(destination, root), { stage, status:'ready', message:'沿用原任务已确认预览' },
        { preview, previews:versions, ...(stage === 'scenes' && { shots }) });
    }
  }
}

// One atomic file contains both state and its ordered event journal.
// A single local server owns this store; no read/modify/write await boundary.
export class TaskStore extends EventEmitter {
  constructor(root) {
    super();
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    this.root = fs.realpathSync(root);
    for (const task of this.list()) {
      if (task.status === 'running') this.change(task.task_id, 'interrupted', current => {
        current.status = 'interrupted';
        current.error = '服务已重启。请检查已有文件后重试当前阶段。';
      });
      if (task.workflow === workflow && task.stage === 5 && task.status !== 'running' &&
          !task.decisions.some(decision => decision.stage === 5)) {
        this.change(task.task_id, 'style_stage_removed', current => {
          current.stage = 6;
          current.video_flow = 'mx-studio-short-preview';
          current.status = 'idle';
          current.candidate = null;
          current.error = null;
          delete current.error_code;
        });
      }
      if (task.workflow === workflow && task.stage === 6 && !task.video_flow &&
          !task.decisions.some(decision => decision.stage === 6)) {
        this.change(task.task_id, 'short_preview_enabled', current => {
          current.video_flow = 'mx-studio-short-preview';
          current.status = 'idle';
          current.candidate = null;
          current.error = null;
          delete current.error_code;
        });
      }
    }
  }
  directory(id) {
    requireThat(/^[a-f0-9-]{36}$/.test(id || ''), '任务不存在', 404);
    return path.join(this.root, id);
  }
  workspace(id) { return path.join(this.directory(id), 'workspace'); }
  has(id) { return fs.existsSync(path.join(this.directory(id), 'task.json')); }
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
    if (!task.provenance?.bootstrap && (type === 'candidate' || type === 'failed'))
      this.emit('attention', event);
    return task;
  }
  create(input, { taskId = randomUUID(), provenance = null } = {}) {
    const {request = '', course_material} = input;
    requireThat(typeof request === 'string' && (course_material === undefined || typeof course_material === 'string'), '制作要求和课程资料须为文本');
    requireThat(request.length + (course_material?.length ?? 0) <= maxTaskRequestLength, taskRequestLimitMessage);
    requireThat(request.trim() || course_material?.trim(), '请填写课程资料或制作要求');
    const platforms = input.platforms || ['xhs'], formats = input.formats || ['portrait_3_4'];
    requireThat(Array.isArray(platforms) && platforms.length && platforms.length <= 4 && platforms.every(p => ['xhs', 'bili', 'douyin', 'channels'].includes(p)), '请选择发布平台');
    requireThat(Array.isArray(formats) && formats.length && formats.length <= 4 && formats.every(p => ['portrait', 'portrait_3_4', 'landscape', 'square'].includes(p)), '请选择画幅');
    requireThat(input.provider === undefined || ['hermes', 'acp'].includes(input.provider), '尚未安装该 Agent 适配器');
    requireThat(input.save_xhs_draft === undefined || typeof input.save_xhs_draft === 'boolean', '草稿设置无效');
    requireThat(!input.save_xhs_draft || platforms.includes('xhs'), '保存小红书草稿需要选择小红书');
    requireThat(!input.save_xhs_draft, '新任务以材料包为终点');
    requireThat(/^[a-f0-9-]{36}$/.test(taskId), '任务编号无效');
    requireThat(!fs.existsSync(this.directory(taskId)), '任务编号已存在', 409);
    const task = taskState(taskId, { request:request.trim(), course_material:course_material?.trim(), platforms, formats, provider:input.provider }, provenance);
    fs.mkdirSync(path.join(this.workspace(task.task_id), 'motion'), { recursive: true, mode: 0o700 });
    this.event(task, 'created');
    this.write(task);
    return task;
  }
  fork(id, input) {
    const parent = this.get(id);
    const target = input.target_stage;
    requireThat(parent.workflow === workflow, '旧版发布流程暂不支持分叉', 409);
    requireThat(typeof input.client_request_id === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(input.client_request_id), '请求编号无效');
    const taskId = input.client_request_id.toLowerCase();
    const targetDirectory = this.directory(taskId);
    const provenance = { kind:'fork', parent_task_id:id, parent_run_id:input.run_id,
      parent_revision:input.revision, fork_stage:target };
    if (fs.existsSync(path.join(targetDirectory, 'task.json'))) {
      const task = this.get(taskId);
      requireThat(Object.entries(provenance).every(([key, value]) => task.provenance?.[key] === value),
        '分叉请求编号已使用', 409);
      return { task, duplicate:true };
    }
    requireThat(parent.run_id === input.run_id && parent.revision === input.revision, '任务版本已更新，请刷新后分叉', 409);
    requireThat(Number.isInteger(target) && target >= 1 && target <= parent.stage, '分叉阶段无效');
    requireThat(!fs.existsSync(targetDirectory), '任务编号已存在', 409);
    const task = taskState(taskId, parent, provenance);
    task.video_flow = parent.video_flow;
    task.playback_rate = parent.playback_rate ?? 1;
    task.topic_count = requestedTopicCount(parent);
    task.stage = target;
    task.revision = parent.revision;
    for (let stage = 1; stage < target; stage++) {
      const decision = parent.decisions.find(item => item.stage === stage);
      if (stage === 5 && !decision) continue;
      const candidate = parent.candidates.find(item => item.stage === stage &&
        item.candidate_id === decision?.candidate_id && item.sha256 === decision?.sha256);
      requireThat(candidate, '原任务缺少第 ' + stage + ' 步的已确认成果', 409);
      task.decisions.push(decision);
      task.candidates.push(candidate);
    }
    this.event(task, 'forked', { provenance });
    const staging = fs.mkdtempSync(path.join(this.root, '.fork-'));
    try {
      copyForkInputs(this.directory(id), staging, task);
      fs.writeFileSync(path.join(staging, 'task.json'), JSON.stringify(task), { mode:0o600 });
      fs.renameSync(staging, targetDirectory);
    } finally { fs.rmSync(staging, { recursive:true, force:true }); }
    return { task, duplicate:false };
  }
  start(id, { example = false, provider = 'hermes' } = {}) {
    return this.change(id, example ? 'example_started' : 'started', task => {
      requireThat(['idle', 'failed', 'interrupted', 'cancelled'].includes(task.status), '当前状态不能启动', 409);
      requireThat(['hermes', 'acp'].includes(provider), 'Agent 执行器无效');
      if (task.workflow === workflow && task.stage === 2) task.topic_count = requestedTopicCount(task);
      task.provider = provider; task.run_id = randomUUID(); task.revision++; task.status = 'running'; task.candidate = null; task.error = null;
      delete task.error_code;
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
  result(id, runId, input, media, {artifactRoot} = {}) {
    const task = this.get(id);
    const submissionHash = digest(JSON.stringify(input));
    if (task.candidate?.run_id === runId && task.candidate.submission_hash === submissionHash) return task;
    this.current(task, runId);
    if (artifactRoot) requireThat(path.resolve(artifactRoot) === path.join(this.directory(id),'runs',runId,'submission','files'), '提交附件来源无效');
    requireThat(['candidate', 'blocked'].includes(input.kind), '结果 kind 无效');
    const summary = textField(input.summary, 2000);
    let content = textField(input.content, 100000);
    if (input.kind === 'blocked') return this.fail(id, runId, summary + '\n' + content);
    const choices = input.choices || [], artifacts = input.artifacts || [];
    const topics = task.workflow === workflow && task.stage === 2 && !task.provenance?.bootstrap;
    requireThat(Array.isArray(choices) && (topics || choices.length <= 12) && choices.every(v => typeof v === 'string' && v.trim() && v.length <= 1000) && new Set(choices).size === choices.length, '候选选项无效');
    let choiceDetails;
    if (topics) {
      const count = requestedTopicCount(task);
      requireThat(choices.length === count && new Set(choices.map(choice => choice.trim())).size === count, `请提供 ${count} 个不同的选题标题`);
      requireThat(Array.isArray(input.choice_details) && input.choice_details.length === choices.length, '每个选题需要一段对应的知识点');
      choiceDetails = input.choice_details.map((detail, index) => {
        const paragraph = typeof detail === 'string' ? detail.trim() : '';
        requireThat(paragraph, '第 ' + (index + 1) + ' 个选题缺少知识点');
        return paragraph.replace(/[ \t]*[\r\n]+[ \t]*/g, ' ');
      });
    }
    requireThat(Array.isArray(artifacts) && artifacts.length <= 30, '文件列表无效');
    const candidateId = randomUUID(), snapshot = path.join(this.directory(id), 'candidates', candidateId);
    let totalBytes = 0;
    const packaging = task.workflow === workflow && task.stage === 9;
    const platformCopies = packaging ? new Set(task.platforms.map(platform => 'copy-' + platform + '.md')) : null;
    const descriptors = artifacts
      .filter(relative => !platformCopies || platformCopies.has(relative))
      .flatMap(relative => [{ path:relative, file:safeFile(artifactRoot || this.workspace(id),relative) },
        ...(media?.outputs.filter(file => file.source === relative) || [])]);
    if (media) descriptors.push(...media.outputs.filter(file => !file.source));
    const files = descriptors.map(({path:relative,file}) => {
      requireThat(fs.statSync(file).size <= 64 * 1024 * 1024, '单个附件不能超过64MB');
      totalBytes += fs.statSync(file).size;
      requireThat(totalBytes <= 256 * 1024 * 1024, '附件总量不能超过256MB');
      const bytes = fs.readFileSync(file), sha256 = digest(bytes);
      return { path: relative, sha256, bytes };
    });
    const draft = task.stage === 8 && task.save_xhs_draft ? readDraft(files) : null;
    const receipt = task.stage === 9 && task.save_xhs_draft ? readReceipt(task, files) : null;
    const motionPath = 'motion/.showreel-progress/status.json';
    const workspace = this.workspace(id);
    let motion;
    if (task.workflow === workflow) {
      if (task.stage === 1) {
        const transcript = files.find(file => file.path === courseTranscriptPath(runId));
        const runDirectory = path.join(this.directory(id), 'runs', runId);
        const hasSubtitles = hasSubtitleCues(task.course_material ?? task.request) || courseSubtitleFiles(runDirectory).length > 0;
        if (hasSubtitles || transcript) requireThat(transcript?.bytes.toString('utf8').trim(), '课程逐字稿尚未提交或内容为空，请重试课程输入。');
      }
      if (task.stage >= 7 || (task.stage === 6 && task.video_flow === 'mx-studio-short-preview')) requireThat(media, '需要本机制作器完成渲染校验');
      if (task.stage === 7 || task.stage === 8 || (task.stage === 6 && task.video_flow === 'mx-studio-short-preview')) {
        for (const format of task.formats) {
          const root = path.join(this.directory(id),'preview',media.previewRun,format);
          const status = JSON.parse(fs.readFileSync(safeFile(root,'.showreel-progress/status.json'),'utf8'));
          requireThat(status.preview?.id === media.revisions[format] && /^\d+-[a-f0-9]{8}$/.test(status.preview.id), '预览版本无效');
          safeFile(root,'.showreel-progress/revisions/'+status.preview.id+'/project/index.html');
          if (format === task.formats[0]) motion = status.preview;
        }
      }
      validateStage(task, choices, files, motion);
      if (task.stage === 4) {
        const narration = files.filter(file => file.path === 'narration.md');
        requireThat(narration.length === 1 && narration[0].bytes.toString('utf8').trim(), '请提交一份可审阅的 narration.md 稿件');
        content = textField(narration[0].bytes.toString('utf8'), 100000);
      }
      if (packaging) {
        const {members, ...bundle} = createMaterials(task, files);
        files.splice(0, files.length, {...bundle, sha256:digest(bundle.bytes)}, ...members);
      }
    }
    if (task.workflow !== workflow && fs.existsSync(path.join(workspace,motionPath))) motion = JSON.parse(fs.readFileSync(safeFile(workspace,motionPath),'utf8')).preview;
    fs.mkdirSync(snapshot, { recursive: true });
    for (const file of files) fs.writeFileSync(path.join(snapshot, file.sha256), file.bytes);
    const candidate = { candidate_id: candidateId, run_id: runId, stage: task.stage, revision: task.revision, summary, content, choices, artifacts: files.map(({ bytes, ...file }) => file), motion_revision: motion?.id || null, submission_hash: submissionHash };
    if (choiceDetails) candidate.choice_details = choiceDetails;
    if (media) { candidate.motion_revisions = media.revisions; candidate.preview_run = media.previewRun; }
    if (draft) candidate.xhs_draft = draft;
    if (receipt) candidate.draft_receipt = receipt;
    candidate.sha256 = digest(JSON.stringify(candidate));
    return this.change(id, 'candidate', current => {
      current.candidate = candidate; current.candidates.push(candidate); current.status = 'waiting';
    }, { candidate_id: candidateId, ...(receipt && { message: '小红书草稿已保存，等待手动发布。' }) });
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
      const decision = { candidate_id: c.candidate_id, sha256: c.sha256, stage: current.stage, revision: c.revision, choice: input.choice || '', note: input.note || '', at: new Date().toISOString(), source: 'workbench' };
      if (current.workflow === workflow && current.stage === 8) decision.playback_rate = current.playback_rate ?? 1;
      current.decisions.push(decision);
      current.candidate = null;
      if (current.stage === 9) current.status = 'complete';
      else {
        if (current.workflow === workflow && current.stage === 4) current.video_flow = 'mx-studio-short-preview';
        current.stage = current.workflow === workflow && current.stage === 4 ? 6 : current.stage + 1;
        current.status = 'idle';
      }
    }, { decision: { candidate_id: c.candidate_id, sha256: c.sha256, choice: input.choice || '', note: input.note || '', approved_stage: task.stage } }) };
  }
  playbackSettings(id, rate) {
    const task = this.get(id);
    const editable = task.workflow === workflow && task.stage >= 6 && task.stage <= 8;
    if (rate === undefined) return { rate: task.playback_rate ?? 1, editable };
    requireThat(editable, '整片确认后，导出倍速已锁定', 409);
    requireThat(playbackRates.includes(rate), '请选择 1、1.2、1.5 或 2 倍速');
    if (rate !== (task.playback_rate ?? 1))
      this.change(id, 'playback_rate_changed', current => { current.playback_rate = rate; }, { playback_rate: rate });
    return { rate, editable };
  }
  feedback(id, input) { return this.rewind(id, input, { withFeedback: true }); }
  rewind(id, input, { withFeedback = false } = {}) {
    const message = withFeedback ? textField(input.message, 10000) : null;
    const target = input.target_stage;
    return this.change(id, withFeedback ? 'feedback' : 'retry', task => {
      requireThat(input.run_id === task.run_id && input.revision === task.revision, '任务版本已更新，请刷新后重试', 409);
      requireThat(Number.isInteger(target) && target >= 1 && target <= task.stage, '返修阶段无效');
      if (withFeedback) {
        requireThat(input.time_seconds == null || (Number.isFinite(input.time_seconds) && input.time_seconds >= 0), '时间点无效');
        for (const key of ['shot', 'motion_revision']) requireThat(input[key] == null || (typeof input[key] === 'string' && input[key].length <= 128), '镜头或版本无效');
        const candidateId = target === task.stage && task.candidate?.candidate_id
          || task.decisions.find(decision => decision.stage === target)?.candidate_id
          || null;
        task.feedback.push({ message, run_id: task.run_id, revision: task.revision, candidate_id: candidateId, target_stage: target, shot: input.shot || null, time_seconds: input.time_seconds ?? null, motion_revision: input.motion_revision || null, at: new Date().toISOString() });
      }
      task.decisions = task.decisions.filter(d => d.stage < target);
      task.stage = target; task.status = 'cancelled'; task.candidate = null;
    }, withFeedback ? { message } : {});
  }
  fail(id, runId, message, errorCode) {
    return this.change(id, 'failed', task => {
      this.current(task, runId);
      task.status = 'failed';
      task.error = String(message).slice(0, 6000);
      if (errorCode) task.error_code = errorCode;
    });
  }
  cancel(id, input) {
    return this.change(id, 'cancelled', task => {
      requireThat(input.run_id === task.run_id && input.revision === task.revision, '任务版本已更新，请刷新后停止', 409);
      requireThat(task.status !== 'complete', '任务已完成', 409);
      task.status = 'cancelled'; task.candidate = null;
    });
  }
}
