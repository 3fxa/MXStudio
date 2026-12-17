import { courseReading, outlineEntries, courseTranscriptPath, stagesFor, workflow } from './production-workflow.mjs';
import { recoverPlanFeedback } from './legacy-feedback.mjs';
import { demoCandidates, demoStyles, demoPublication } from './demo-data.mjs';
import { publicationCopyCard, publicationRow, publicationStatus } from './publication-copy.mjs';
import { bindBilibiliLogin } from './bilibili-login.mjs';
import { bindOutputSettings, bindTaskCreation, taskEntries } from './task-creation.mjs';
import { marked } from './third-party/marked/marked.esm.js';
import DOMPurify from './third-party/dompurify/purify.es.mjs';
import './motion/scene/core.js';
const $ = selector => document.querySelector(selector);
const statuses = { idle:'待启动', running:'处理中', waiting:'等待你确认', failed:'需要处理', interrupted:'执行已中断', cancelled:'已停止', complete:'流程已完成' };
const courseLinkPattern = /https?:\/\/\S/i;
const connectionLabels = { ready:'工作台已连接', offline:'工作台未连接', reconnecting:'工作台正在重连' };
function showConnection(state = 'ready') {
  const indicator = $('#connection');
  indicator.dataset.state = state;
  indicator.textContent = connectionLabels[state];
}
const tokenFromLink = new URLSearchParams(location.hash.slice(1)).get('token');
if (tokenFromLink) { localStorage.setItem('xixi_ui_token', tokenFromLink); sessionStorage.removeItem('xixi_ui_token'); history.replaceState(null, '', location.pathname + location.search); }
const token = localStorage.getItem('xixi_ui_token') || sessionStorage.getItem('xixi_ui_token') || '';
window.addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).has('token')) location.reload();
});
let task = null, currentId = null, stream = null, pending = false, lastEvent = 0, motionTask = null, displayedCandidate = null, displayedCanApprove = false, refreshTimer, refreshError;
const pageParams = new URLSearchParams(location.search);
const feedbackDrafts = new Map();
let feedbackDraftKey = null;
let entryStage = 1;
let displayedChoiceMode = false;
function loadFeedbackDraft(key) {
  feedbackDraftKey = key;
  $('#feedback').value = feedbackDrafts.get(key) || '';
}
function showFeedbackDraft(taskId, stage) {
  const key = taskId && stage ? taskId + '/' + stage : null;
  if (key !== feedbackDraftKey) loadFeedbackDraft(key);
}
function feedbackStage(stage = viewedStage ?? task.stage) {
  const exportedVideo = isVideoDelivery(stage) && Boolean(resultCandidate(stage));
  return task.workflow === workflow && (stage === 8 || exportedVideo) ? 7 : stage;
}
let demo = false;
const demoChoices = new Map();
const demoTask = {
  task_id: 'demo', workflow, video_flow:'mx-studio-short-preview', stage: 1, status: 'waiting',
  request: 'https://example.com/courses/kv-cache',
  formats: ['portrait', 'landscape', 'square'], platforms:['xhs'],
  candidates: demoCandidates, candidate: demoCandidates[0], decisions: [], events: [],
};
function renderMarkdown(target, markdown) {
  target.hidden = false;
  const content = DOMPurify.sanitize(marked.parse(markdown, { breaks:true }), {
    ALLOWED_TAGS: ['h1','h2','h3','h4','h5','h6','p','br','hr','ul','ol','li','strong','em','del','code','pre','blockquote','table','thead','tbody','tr','th','td','a'],
    ALLOWED_ATTR: ['href','title','start'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_URI_REGEXP: /^https?:\/\//i,
    RETURN_DOM_FRAGMENT: true,
  });
  for (const link of content.querySelectorAll('a[href]')) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  target.replaceChildren(content);
}
function notice(message = '') { $('#notice').textContent = message; }
function workbenchHeaders() {
  return { 'X-Workbench-Token':token };
}
async function request(route, data, raw = false, signal) {
  const response = await fetch(route, { method: data === undefined ? 'GET' : 'POST', signal, headers: { ...workbenchHeaders(), ...(data === undefined ? {} : { 'Content-Type':'application/json' }) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  if (!response.ok) { const error = await response.json(); throw Error(error.error || '连接失败'); }
  return raw ? response : response.json();
}
let automaticLuna = false;
function showLunaAction() {
  $('#take-with-luna').hidden = !(automaticLuna && !demo && !viewedStage && task?.status === 'running' &&
    task.events?.findLast(event => event.run_id === task.run_id && event.type === 'progress')?.client_event_id === 'host-ready');
}
function bindHostModels() {
  const select = $('#host-model'), help = $('#host-model-help'), error = $('#host-model-error');
  const modelRequest = data => request('/api/host/models', data, false, AbortSignal.timeout(8000));
  let state, reading = false, saving = false, revision = 0;
  function render(next) {
    const automatic = model => next.automatic_luna && model === 'gpt-6-luna';
    automaticLuna = automatic(next.selected_model);
    showLunaAction();
    if (!state || next.automatic_hermes !== state.automatic_hermes || next.automatic_luna !== state.automatic_luna || next.current_model !== state.current_model ||
        JSON.stringify(next.models) !== JSON.stringify(state.models)) {
      const inherit = next.automatic_hermes ? 'Hermes 自动执行 · ' + (next.current_model || '默认模型')
        : next.current_model ? '跟随会话 · ' + next.current_model : '跟随当前会话';
      select.replaceChildren(new Option(inherit, ''), ...next.models.map(model =>
        new Option(automatic(model) ? model + ' · 自动执行' : model, model)));
      error.textContent = '';
    }
    if (state && state.selected_model !== next.selected_model) error.textContent = '';
    help.textContent = automatic(next.selected_model) ? '下个阶段启动时自动调用 Luna，确认节点仍由你决定。'
      : next.automatic_hermes && !next.selected_model ? 'Hermes 自动执行各阶段，按流程等待用户确认。'
      : next.models.length ? '下次由宿主 Agent 领取阶段时生效。' : '当前会话尚未提供可切换的模型。';
    state = next;
    if (select.value !== (next.selected_model ?? '')) select.value = next.selected_model ?? '';
    select.disabled = false;
  }
  async function refresh() {
    if (document.hidden || saving || reading) return;
    reading = true;
    const at = revision;
    try {
      const next = await modelRequest();
      if (at === revision) render(next);
    } catch {
      if (at === revision) help.textContent = '暂时无法读取制作模型，工作台将自动重试。';
    } finally { reading = false; }
  }
  select.addEventListener('change', async () => {
    saving = true;
    revision++;
    const focused = document.activeElement === select;
    select.disabled = true;
    error.textContent = '';
    try {
      render(await modelRequest({selected_model:select.value || null}));
    } catch (failure) {
      select.value = state.selected_model ?? '';
      error.textContent = '未能确认模型选择。' + (failure.name === 'TimeoutError' ? '请求超时，请重试。' : failure.message);
    } finally {
      select.disabled = false;
      saving = false;
      if (focused && document.activeElement === document.body) select.focus({preventScroll:true});
      if (error.textContent) void refresh();
    }
  });
  select.addEventListener('focus', refresh);
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 5000);
  void refresh();
}
const taskPreferenceKey = 'xixi_live_task_host';
function savedTask() { return localStorage.getItem(taskPreferenceKey) ?? localStorage.getItem('xixi_live_task'); }
const bilibili = bindBilibiliLogin(request, async ({ taskId, runId }, skip) => {
  if (currentId !== taskId || demo) return;
  await request(`/api/tasks/${taskId}/start`, { run_id: runId, skip_bilibili_login: skip });
  if (currentId === taskId) notice();
  await refresh(taskId);
  await taskList();
}, notice);
async function action(fn) {
  if (pending) return; pending = true;
  const buttons = [...document.querySelectorAll('button')].map(button => ({ button, disabled:button.disabled }));
  buttons.forEach(({ button }) => { button.disabled = true; });
  try { notice(); await fn(); } catch (error) { notice(error.message); }
  finally {
    pending = false;
    buttons.forEach(({ button, disabled }) => { button.disabled = disabled; });
    $('#start-course').disabled = Boolean(task);
  }
}
function videoStages() {
  if (task?.plan) return task.plan.steps.filter(stage => [6, 7, 8].includes(stage));
  if (task && task.workflow !== workflow) return [5, 6, 7];
  return task && !demo && (task.stage === 5 || task.decisions.some(decision => decision.stage === 5)) ? [5, 6, 7, 8] : [6, 7, 8];
}
function manualTask() { return task?.plan?.progression === 'manual'; }
function keyShotFlow() { return task?.video_flow === 'mx-studio-key-shots'; }
function isVideoDelivery(stage) { return stage === 9 && (manualTask() || task?.plan?.goal === 'video'); }
function isPublishingStage(stage) { return manualTask() ? stage === 10 : stage === 9 && !isVideoDelivery(stage); }
function providedStage(stage) {
  const type = {2:'topic', 4:'narration'}[stage];
  return Boolean(type && task?.plan?.start_from === type && task.artifacts?.some(artifact => artifact.type === type && artifact.source === 'user'));
}
function readableSourceStage(stage) {
  return (manualTask() || stage === 4) && providedStage(stage);
}
function stageResult(stage) {
  return task?.decisions.find(decision => decision.stage === stage)
    ?? task?.accepted?.find(result => result.stage === stage);
}
function resultCandidate(stage) {
  const result = stageResult(stage);
  return result && task.candidates.find(candidate => candidate.candidate_id === result.candidate_id);
}
function canViewStage(stage) {
  if (!task) return Object.hasOwn(taskEntries, stage);
  return demo || stage === task.stage || Boolean(stageResult(stage)) || readableSourceStage(stage);
}
function nextStep(stage) {
  return manualTask() && stage === task.stage && task.status === 'complete' ? task.next : null;
}
function showStage(stage) {
  if (!canViewStage(stage)) return;
  if (!task) {
    entryStage = stage;
    notice();
    render();
    resetStageScroll();
    $('#entry-heading').focus({preventScroll:true});
    return;
  }
  if (demo) {
    const choice = $('#choices input:checked')?.value;
    if (choice) demoChoices.set(task.stage, choice);
    task.stage = stage;
    task.candidate = demoCandidates[stage - 1];
    task.status = 'waiting';
    notice();
    render();
    resetStageScroll();
    return;
  }
  viewedStage = stage === task.stage ? null : stage;
  render();
  resetStageScroll();
}
function resetStageScroll() {
  for (const selector of ['#stage-view', '#candidate-content', '#course-transcript-body', '#video-side']) $(selector).scrollTop = 0;
}
function showsPublishingMaterials() {
  return !demo && task?.workflow === workflow && task.platforms?.includes('xhs');
}
function steps() {
  const sidebar = $('#steps');
  const names = stagesFor(task);
  const video = videoStages();
  const manual = !task || manualTask();
  const plannedSteps = task?.plan?.steps;
  const readableSteps = readableSourceStage(4) && plannedSteps && !plannedSteps.includes(4) ? [4, ...plannedSteps] : plannedSteps;
  const plannedVideo = readableSteps?.filter(stage => video.includes(stage) || isVideoDelivery(stage));
  const groups = manual ? [[1], [2], [3], [4], [6, 7, 8, 9], [10]]
    : keyShotFlow() && plannedVideo?.length ? [
      ...readableSteps.filter(stage => stage < 6).map(stage => [stage]),
      plannedVideo,
      ...readableSteps.filter(isPublishingStage).map(stage => [stage]),
    ]
    : readableSteps ? readableSteps.map(stage => [stage])
      : [[1], [2], [3], [4], video, ...names.slice(video.at(-1)).map((_, index) => [video.at(-1) + index + 1])];
  sidebar.hidden = groups.length === 0;
  const active = viewedStage ?? task?.stage ?? entryStage;
  sidebar.replaceChildren(...groups.map((group, index) => {
    const button = document.createElement('button'); button.type = 'button';
    const checked = manual && group.length > 1 ? [9] : group;
    const done = checked.every(stage => stageResult(stage) || (readableSourceStage(stage) && !plannedSteps?.includes(stage)));
    const target = !manual && group.includes(active) ? active : demo ? group[0]
      : group.find(stage => stage === task?.stage) ?? group.findLast(canViewStage);
    button.className = `live-step ${done ? 'done' : ''} ${group.includes(active) ? 'active' : ''}`;
    button.disabled = target == null;
    if (group.includes(active)) button.setAttribute('aria-current', 'step');
    const number = document.createElement('span'); number.textContent = done ? '✓' : String(index + 1).padStart(2,'0');
    const stage = group[0];
    const videoName = task?.plan && {8:'整片预览', 9:isVideoDelivery(stage) ? '导出视频' : '发布材料'}[stage];
    const name = stage === 10 ? '发布材料' : videoName || (stage === 9 && showsPublishingMaterials() ? '发布材料' : names[stage - 1]);
    button.append(number, document.createTextNode(group.length > 1 ? '视频制作' : name));
    button.addEventListener('click', () => { if (!pending) showStage(target); });
    return button;
  }));
}
function renderVideoWorkspace(inVideo, candidate, terminalDelivery) {
  $('#video-workspace').hidden = !inVideo;
  if (!inVideo || demo) clearKeyShots();
  const side = $('#video-side');
  const downloads = terminalDelivery && candidate?.artifacts.some(file => /\.(mp4|zip)$/i.test(file.path));
  side.hidden = !inVideo || !(candidate?.choices.length || downloads);
  side.setAttribute('aria-label', downloads ? '视频交付' : '视频审核内容');
  const candidateParent = inVideo ? side : $('#candidate-home');
  if ($('#candidate-panel').parentElement !== candidateParent) candidateParent.append($('#candidate-panel'));
}
const formatNames = {portrait:'竖屏 9:16', portrait_3_4:'竖屏 3:4', landscape:'横屏 16:9', square:'方形 1:1'};
function renderProductionReview(stage, candidate) {
  const heading = $('#production-heading'), notes = $('#production-notes'), picker = $('#preview-format');
  const active = keyShotFlow() && (videoStages().includes(stage) || isVideoDelivery(stage));
  heading.hidden = !active;
  notes.hidden = !active;
  $('#feedback').placeholder = !active ? '说说哪里需要调整…' : stage === 6
    ? '告诉我想调整哪个镜头，也可以修改口播…' : '说说哪里需要调整，可指定镜头或时间段…';
  if (!active) return;
  const project = stage <= 7 ? candidate : resultCandidate(7);
  const preview = isVideoDelivery(stage) ? resultCandidate(8) : candidate;
  $('#production-title').textContent = stage === 6 ? '关键镜头预览' : stage === 7 ? '制作成片'
    : stage === 8 ? '成片审核' : candidate ? '已导出成片' : '导出成片';
  const version = preview && task.candidates.filter(item => item.stage === preview.stage)
    .findIndex(item => item.candidate_id === preview.candidate_id) + 1;
  const model = preview?.model || project?.model || (stage === task.stage && task.execution_model);
  $('#production-meta').textContent = [model, version && 'V' + version, task.plan?.audio_mode === 'silent' && '无声',
    task.auto_repair && stage === task.stage && `自动返修 ${task.auto_repair.attempt}/2`]
    .filter(Boolean).join(' · ');
  picker.hidden = task.formats.length < 2;
  const formatsKey = [task.task_id, ...task.formats].join('/');
  if (picker.dataset.task !== formatsKey) {
    picker.dataset.task = formatsKey;
    picker.replaceChildren(...task.formats.map(format => new Option(formatNames[format] || format, format)));
  }
  const source = project || preview;
  const key = [task.task_id, stage, preview?.candidate_id, source?.candidate_id].join('/');
  if (notes.dataset.key === key) {
    notes.hidden = !notes.childElementCount;
    return;
  }
  notes.dataset.key = key;
  notes.replaceChildren();
  function addNote(label, text) {
    const details = document.createElement('details'), summary = document.createElement('summary');
    summary.textContent = label;
    const body = document.createElement('div');
    body.className = 'candidate-markdown';
    body.textContent = text;
    details.append(summary, body);
    notes.append(details);
    return body;
  }
  const plan = [source, resultCandidate(6)].find(item => item?.artifacts.some(file => file.path.endsWith('/storyboard.md')));
  const storyboard = plan?.artifacts.find(file => file.path.endsWith('/storyboard.md'));
  if (storyboard) {
    const body = addNote('查看完整分镜', '正在载入分镜…');
    request(`/api/tasks/${task.task_id}/artifacts/${plan.candidate_id}/${storyboard.sha256}`, undefined, true)
      .then(result => result.text()).then(text => renderMarkdown(body, text))
      .catch(() => { body.textContent = '分镜载入失败，请刷新重试。'; });
  }
  const narration = preview?.narration_revision || source?.narration_revision || resultCandidate(6)?.narration_revision;
  if (narration) addNote('查看口播修订版 V' + narration.version, narration.content);
  const report = preview?.review_report || source?.review_report;
  if (report) {
    const lines = (report.formats ?? []).map(f =>
      [`${formatNames[f.format] || f.format} · ${f.shots} 个镜头 · ${Math.round(f.duration_seconds * 100) / 100} 秒 · ${f.captions} 条字幕 · ${f.audio ? '有声' : '无声'}`,
        '已检查' + f.checks.join('、'), ...(f.warnings ?? []).map(warning => '请复核 ' + warning)].join('\n'));
    if (report.editorial) {
      const {model, samples, repairs, summary} = report.editorial;
      lines.push([model, samples && `抽查 ${samples} 帧`, repairs && `自动返修 ${repairs} 轮`, summary].filter(Boolean).join(' · '));
    }
    const warnings = report.formats?.some(f => f.warnings?.length);
    const label = stage === 6 ? '查看镜头检查结果' : '查看审片报告';
    addNote(warnings ? label + ' · 有待复核项' : label, lines.join('\n\n'));
  }
  notes.hidden = !notes.childElementCount;
}
function clearKeyShots() {
  $('#key-shot-grid').hidden = true;
  $('#key-shot-grid').replaceChildren();
  $('#motion-frame').hidden = false;
}
function showKeyShots(url, shots, format) {
  const grid = $('#key-shot-grid');
  grid.dataset.format = format;
  grid.replaceChildren(...shots.map((shot, index) => {
    const figure = document.createElement('figure'), caption = document.createElement('figcaption');
    const frame = document.createElement('iframe');
    const src = new URL(url, location.href);
    src.searchParams.set('key_shot', shot.preview.id);
    frame.title = `镜头 ${index + 1} · ${shot.name}`;
    frame.sandbox = 'allow-scripts allow-same-origin';
    frame.src = src.href;
    caption.textContent = frame.title;
    figure.append(frame, caption);
    return figure;
  }));
  grid.hidden = false;
  $('#motion-frame').hidden = true;
}
function taskOptionLabel(task) {
  const start = task.plan?.start_from;
  const waiting = task.status === 'running' && (task.awaiting_host ||
    task.events?.findLast(e => e.run_id === task.run_id && e.type === 'progress')?.client_event_id === 'host-ready');
  const status = waiting ? '待领取' : task.plan?.progression === 'manual' && task.status === 'complete' && task.next ? '当前步骤已完成' : statuses[task.status];
  if (start === 'topic' || start === 'narration') {
    const source = task.artifacts?.find(artifact => artifact.type === start && artifact.source === 'user');
    const label = source?.content?.trim().split('\n')[0].slice(0, 26) || task.request?.slice(0, 26) || (start === 'topic' ? '已有选题' : '导入口播稿');
    return `${task.provenance?.kind === 'fork' ? '分叉 · ' : ''}${label} · ${status}`;
  }
  const material = task.course_material ?? task.request;
  const file = task.artifacts?.find(item => item.type === 'course_source' && item.filename);
  const name = courseInfoFor(task).name || (courseLinkPattern.test(material) ? '资料链接' : (file?.filename || task.request || material).slice(0, 26));
  return `${task.provenance?.kind === 'fork' ? '分叉 · ' : ''}${name} · ${status}`;
}
async function taskList() {
  const { tasks } = await request('/api/tasks');
  $('#task-list').replaceChildren(new Option('选择任务', ''), ...tasks.sort((a,b) => b.updated_at.localeCompare(a.updated_at)).map(t => new Option(taskOptionLabel(t), t.task_id)));
  $('#task-list').value = currentId || '';
}
let previewUrls = [];
let viewedStage = null;
let motionRateSaving = false;
function previewSelectedStyle() {
  if (!task || (viewedStage ?? task.stage) !== 5) return;
  const candidate = task.candidates.find(item => item.candidate_id === displayedCandidate);
  if (!candidate || candidate.stage !== 5) return;
  const selected = $('#choices input[name="choice"]:checked');
  const index = candidate.choices.indexOf(selected?.value);
  const picture = candidate.artifacts.filter(file => /\.(png|jpe?g)$/i.test(file.path))[index];
  $('#keyframes').querySelectorAll('.style-option').forEach((option, optionIndex) => {
    option.classList.toggle('selected', optionIndex === index);
    option.setAttribute('aria-pressed', String(optionIndex === index));
  });
  const frame = $('#motion-frame');
  if (demo) {
    const style = demoStyles[index]?.id;
    if (style) {
      demoChoices.set(5, selected.value);
      showDemoMotion(5, task.formats[0], style);
    }
    return;
  }
  if (!picture || !frame.hasAttribute('src') || !frame.contentWindow) return;
  const origin = new URL(frame.getAttribute('src'), location.href).origin;
  frame.contentWindow.postMessage({ type:'mxstudio-preview-style', sha256:picture.sha256 }, origin);
}
function restoreDemoFeedbackOptions() {
  const container = $('#demo-feedback-history');
  container.replaceChildren();
  for (const entry of recoverPlanFeedback(localStorage)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button';
    button.textContent = `恢复之前的意见 · ${entry.at}`;
    button.addEventListener('click', () => {
      if ($('#feedback').value.trim()) {
        notice('输入框已有内容，请先处理后再恢复历史意见。');
        return;
      }
      $('#feedback').value = entry.message;
      if (feedbackDraftKey) feedbackDrafts.set(feedbackDraftKey, entry.message);
      notice('已恢复原意见。');
    });
    container.append(button);
  }
}

function showDemoMotion(stage, format, style = demoStyles.find(item => item.title === demoChoices.get(5))?.id || 'technical') {
  const editorStage = stage === 5 ? 5 : stage <= 7 ? 6 : 7;
  const key = `demo/${editorStage}/${format}/${style}`;
  if (motionTask === key) return;
  motionTask = key;
  const query = new URLSearchParams({style, topic:'0', stage:String(editorStage), revision:'1', task:'demo', aspect:format, workbench:'1'});
  $('#motion-frame').src = `motion/editor/index.html?${query}`;
  $('#motion-error').textContent = '';
}

function enterDemo() {
  bilibili.stop();
  stream?.abort();
  clearTimeout(refreshTimer);
  restoreDemoFeedbackOptions();
  showFeedbackDraft(null);
  currentId = null;
  $('#feedback').value = '';
  demo = true;
  task = demoTask;
  viewedStage = null;
  displayedCandidate = null;
  motionTask = null;
  previewUrls.forEach(url => URL.revokeObjectURL(url));
  previewUrls = [];
  notice();
  render();
}

function courseInfoFor(task) {
  const selectedCourse = task.decisions?.find(decision => decision.stage === 1)
    ?? task.accepted?.find(result => result.stage === 1);
  const course = task.candidates?.find(candidate => candidate.candidate_id === selectedCourse?.candidate_id)
    ?? (task.candidate?.stage === 1 ? task.candidate : task.candidates?.findLast(candidate => candidate.stage === 1));
  const {title, intro} = course ? courseReading(course.content) : {};
  return {name:!title || courseLinkPattern.test(title) ? '' : title, intro:intro || ''};
}

function renderOutline(target, outline) {
  const entries = outlineEntries(outline);
  if (!entries.length) return renderMarkdown(target, outline || '暂无内容大纲');
  const list = document.createElement('ol');
  for (const {heading, point} of entries) {
    const item = document.createElement('li');
    const title = document.createElement('strong');
    title.className = 'chapter-title';
    title.textContent = heading;
    const description = document.createElement('p');
    description.className = 'chapter-point';
    description.textContent = point;
    item.append(title, description);
    list.append(item);
  }
  target.hidden = false;
  target.replaceChildren(list);
}

function connectChapters(article) {
  const items = [...document.querySelectorAll('#candidate-content > :is(ol,ul) > li')];
  const headings = [...article.querySelectorAll('h2')];
  if (!items.length || items.length !== headings.length) return;
  const normalize = element => element.textContent.trim().replace(/^\d+[.、．]\s*/, '');
  for (const [index,item] of items.entries()) {
    const heading = headings[index];
    const label = item.querySelector('.chapter-title, :scope > strong:first-child, :scope > p:first-child > strong:first-child');
    if (!label || label.children.length) continue;
    if (normalize(label) !== normalize(heading) || item.querySelector('a,button,ul,ol')) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chapter-link';
    button.textContent = label.textContent;
    button.addEventListener('click', () => {
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
      heading.scrollIntoView({block:'start'});
    });
    label.replaceChildren(button);
    // Preserve rendered inline Markdown and make plain chapter descriptions addressable.
    for (const node of [...label.parentElement.childNodes]) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
      const point = document.createElement('span');
      point.className = 'chapter-point';
      point.textContent = node.textContent;
      node.replaceWith(point);
    }
  }
}

function showCourseTranscript(isCourse, loadTranscript, isSummary) {
  const section = $('#course-transcript');
  const body = $('#course-transcript-body');
  const label = isSummary === null ? '资料正文' : isSummary ? '内容总结' : '内容逐字稿';
  $('#course-transcript-title').textContent = label;
  body.setAttribute('aria-label', isSummary === null ? label : isSummary ? '总结正文' : '逐字稿正文');
  section.hidden = !isCourse;
  body.replaceChildren();
  if (!isCourse) return;

  const article = document.createElement('article');
  article.className = 'candidate-markdown transcript-text';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = loadTranscript ? '正在载入' + label + '…' : '此历史版本未保存正文';
  article.append(status);
  body.append(article);
  if (!loadTranscript) return;
  loadTranscript().then(async response => {
    const markdown = await response.text();
    if (article.isConnected) {
      renderMarkdown(article, markdown);
      connectChapters(article);
    }
  }).catch(() => {
    if (article.isConnected) status.textContent = label + '暂时无法显示，请刷新页面重试。';
  });
}

const topicSentences = new Intl.Segmenter('zh-CN', { granularity: 'sentence' });
function topicPreview(text) {
  const limit = 60;
  if ([...text].length <= limit) return text;
  const [first, second] = [...topicSentences.segment(text)].map(({ segment }) => segment);
  const twoSentences = (first + (second ?? '')).trim();
  if ([...twoSentences].length <= limit) return twoSentences;
  const oneSentence = first.trim();
  if ([...oneSentence].length <= limit) return oneSentence;
  const start = [...oneSentence].slice(0, limit).join('');
  const phraseEnd = start.search(/[，、；,;][^，、；,;]*$/u);
  return (phraseEnd >= 30 ? start.slice(0, phraseEnd) : start).trimEnd() + '…';
}

async function downloadArtifact(file, loadArtifact) {
  const response = await loadArtifact(file);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = file.path.split('/').at(-1);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderNarrationSource(imported) {
  const panel = $('#narration-reading');
  const key = imported ? `${task.task_id}/${imported.artifact_id}/${imported.version}` : '';
  panel.hidden = !imported;
  if (panel.dataset.artifact === key) return;
  panel.dataset.artifact = key;
  const body = $('#narration-reading-body');
  body.replaceChildren();
  if (!imported) return;
  if (!imported.path && typeof imported.content === 'string') {
    body.textContent = imported.content;
    return;
  }

  const route = `/api/tasks/${task.task_id}/inputs/${imported.artifact_id}`;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = '正在载入口播稿…';
  body.append(status);
  request(route, undefined, true).then(async response => {
    const text = await response.text();
    if (status.parentElement === body) body.textContent = text;
  }).catch(() => {
    if (status.parentElement === body) status.textContent = '口播稿暂时无法显示，请刷新页面重试。';
  });
}

function renderImportedSource(stage, candidate) {
  const panel = $('#imported-source');
  const source = task?.plan?.start_from;
  const imported = task?.artifacts?.find(artifact => artifact.source === 'user' && artifact.type === source);
  const narration = source === 'narration';
  const revisedNarration = narration && (candidate?.stage === 4 || Boolean(resultCandidate(4)));
  const productionEdit = stage >= 6 && (candidate?.narration_revision || resultCandidate(7)?.narration_revision || resultCandidate(6)?.narration_revision);
  const inlineNarration = narration && stage === 4 && !revisedNarration;
  renderNarrationSource(inlineNarration ? imported : null);
  panel.hidden = inlineNarration || !imported || !['topic', 'narration'].includes(source);
  const key = !panel.hidden ? `${task.task_id}/${imported.artifact_id}/${imported.version}` : '';
  const currentSource = manualTask() && providedStage(stage) && !revisedNarration;
  if (key) $('#imported-source-label').textContent = narration
    ? (revisedNarration || productionEdit ? '原始口播稿' : '本次使用的口播稿') : '本次使用的选题';
  if (panel.dataset.artifact === key) {
    if (panel.dataset.active !== String(currentSource)) panel.open = currentSource;
    panel.dataset.active = String(currentSource);
    return;
  }
  panel.dataset.artifact = key;
  panel.dataset.active = String(currentSource);
  panel.open = Boolean(key && (currentSource || task.plan.steps.length === 0));
  panel.ontoggle = null;
  const body = $('#imported-source-body');
  if (!key) {
    body.replaceChildren();
    return;
  }

  const route = `/api/tasks/${task.task_id}/inputs/${imported.artifact_id}`;
  body.textContent = imported.content ?? '';
  let loading = false, loaded = Boolean(imported.content);
  panel.ontoggle = async () => {
    if (!panel.open || loading || loaded) return;
    loading = true;
    body.textContent = '正在载入原稿…';
    try {
      const content = await (await request(route, undefined, true)).text();
      if (panel.dataset.artifact !== key) return;
      body.textContent = content;
      loaded = true;
    } catch {
      if (panel.dataset.artifact === key) body.textContent = '原稿暂时无法显示，请重新打开查看。';
    } finally {
      loading = false;
    }
  };
}

function renderPublishingMaterials(candidate) {
  const panel = $('#publishing-materials');
  const status = publicationStatus();
  if (demo) {
    panel.replaceChildren(publicationCopyCard(demoPublication, status), status);
    return;
  }
  const {task_id:id} = task;
  const {candidate_id:candidateId} = candidate;
  status.textContent = '正在载入发布材料…';
  panel.replaceChildren(status);

  request(`/api/tasks/${id}/publishing-materials/${candidateId}`).then(materials => {
    if (status.parentElement !== panel) return;
    const {cover, video} = materials;
    const copyCard = publicationCopyCard(materials, status);

    const media = document.createElement('div');
    media.className = 'publication-media';
    for (const [label, file] of [['封面', cover], ['视频', video]]) {
      const item = document.createElement('div');
      item.className = 'publication-file';
      if (!file) {
        item.textContent = `暂无${label}文件`;
        media.append(item);
        continue;
      }
      const {row, text, labelAction} = publicationRow(label, file.path, '打开文件夹');
      row.setAttribute('aria-label', `打开${label}所在文件夹`);
      text.id = `publication-file-${label}`;
      row.setAttribute('aria-describedby', text.id);
      row.onclick = async () => {
        row.disabled = true;
        try {
          const {opened} = await request(`/api/tasks/${id}/reveal-artifact`, {candidate_id:candidateId, sha256:file.sha256});
          if (!opened) throw Error('文件夹未打开');
          status.textContent = `已打开${label}所在文件夹`;
        } catch {
          status.textContent = `暂时无法打开${label}所在文件夹，请重试。`;
        } finally {
          row.disabled = false;
        }
      };
      labelAction.setAttribute('aria-hidden', 'true');
      item.append(row);
      media.append(item);
    }
    status.textContent = copyCard.childElementCount ? '' : '暂无可复制的文案。';
    panel.replaceChildren(copyCard, media, status);
  }).catch(() => {
    if (status.parentElement === panel) status.textContent = '暂时无法读取发布材料，请刷新页面重试。';
  });
}

function showCandidate(candidate, canApprove, needsChoice = false) {
  previewUrls.forEach(url => URL.revokeObjectURL(url));
  previewUrls = [];
  $('#keyframes').replaceChildren();
  $('#artifacts').replaceChildren();
  $('#publishing-materials').replaceChildren();
  displayedCandidate = candidate?.candidate_id || null;
  displayedCanApprove = canApprove;
  displayedChoiceMode = needsChoice;
  $('#candidate-panel').hidden = !candidate;
  const isCourse = candidate?.stage === 1;
  const reading = isCourse ? courseReading(candidate.content, candidate.artifacts.length > 0) : null;
  const readings = isCourse ? candidate.artifacts.filter(file => /\.(?:md|markdown|txt)$/i.test(file.path)) : [];
  const transcript = readings[0];
  const taskId = task?.task_id;
  const loadArtifact = async (file, source = candidate) => {
    if (!demo) return request(`/api/tasks/${taskId}/artifacts/${source.candidate_id}/${file.sha256}`, undefined, true);
    if (file.text !== undefined) return new Response(file.text);
    if (file.time !== undefined) {
      const style = demoStyles.find(item => item.title === demoChoices.get(5))?.id || 'technical';
      const svg = window.XixiMotion.sceneSvg({style, topic:0, time:file.time, aspect:'portrait', showCaption:false});
      return new Response(svg, {headers:{'Content-Type':'image/svg+xml'}});
    }
    const response = await fetch(file.url);
    if (!response.ok) throw Error('示例文件暂时无法读取。');
    return response;
  };
  const loadReadings = async () => {
    if (readings.length === 1) return loadArtifact(transcript);
    const parts = [];
    for (const file of readings) {
      const text = await (await loadArtifact(file)).text();
      parts.push('# ' + file.path.split('/').pop() + '\n\n' + text);
    }
    return new Response(parts.join('\n\n---\n\n'));
  };
  showCourseTranscript(isCourse, transcript ? loadReadings : null,
    readings.length > 1 ? null : transcript?.path !== courseTranscriptPath(candidate?.run_id));
  if (!candidate) {
    $('#approve-form').hidden = true;
    $('#approve-button').hidden = true;
    return;
  }
  const isTopic = candidate.stage === 2;
  const manualPublication = isPublishingStage(candidate.stage) && showsPublishingMaterials();
  const showPublication = manualPublication || (demo && candidate.stage === 9);
  $('#publishing-materials').hidden = !showPublication;
  if (showPublication) renderPublishingMaterials(candidate);
  const researchPlan = candidate.stage === 3 && candidate.artifacts.find(file => file.path === 'research-plan.md');
  const narration = candidate.stage === 4 && candidate.artifacts.find(file => file.path === 'narration.md');
  const summary = $('#candidate-summary');
  summary.hidden = isTopic;
  summary.textContent = isCourse ? '内容大纲' : isTopic ? '选题' : candidate.stage === 4 ? '口播稿' : researchPlan ? '研究计划' : candidate.summary;
  const topicDetails = isTopic && Array.isArray(candidate.choice_details)
    && candidate.choice_details.length === candidate.choices.length ? candidate.choice_details : null;
  $('#candidate-reading').hidden = Boolean(topicDetails) || showPublication;
  const content = $('#candidate-content');
  if (topicDetails || showPublication) {
    content.replaceChildren();
    content.hidden = true;
  } else if (researchPlan) {
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = '正在载入研究计划…';
    content.replaceChildren(status);
    content.hidden = false;
    loadArtifact(researchPlan).then(async response => {
      const markdown = (await response.text()).trim();
      if (!markdown) throw Error('研究计划为空');
      if (status.parentElement === content) renderMarkdown(content, markdown);
    }).catch(() => {
      if (status.parentElement === content) status.textContent = '研究计划暂时无法显示，请刷新页面重试。';
    });
  } else {
    if (reading && (demo || !readings.length)) renderOutline(content, reading.outline);
    else renderMarkdown(content, candidate.content);
    if (narration) loadArtifact(narration).then(async response => {
      const markdown = await response.text();
      if (markdown.trim() && displayedCandidate === candidate.candidate_id && task?.task_id === taskId) {
        renderMarkdown(content, markdown);
      }
    }).catch(() => { /* The saved candidate body stays readable. */ });
  }
  const selection = stageResult(candidate.stage);
  const selectedChoice = demo ? demoChoices.get(candidate.stage)
    : selection?.candidate_id === candidate.candidate_id ? selection.choice : undefined;
  $('#approve-form').hidden = !canApprove && !candidate.choices.length;
  const approve = $('#approve-button');
  approve.hidden = !canApprove;
  if (task.plan) {
    approve.lang = 'zh-CN';
    approve.textContent = keyShotFlow() && candidate.stage === 6 ? '确认并制作成片'
      : candidate.stage === task.plan.steps.at(-1) ? '确认并完成'
      : candidate.stage === 8 && task.plan.goal === 'video' ? '确认并导出' : '确认并继续';
  } else {
    approve.lang = 'en';
    approve.textContent = 'Next';
  }
  const topicList = isTopic && (manualTask() || task.plan?.goal === 'topics') && !canApprove && !needsChoice && !selectedChoice;
  $('#choices').classList.toggle('topic-choices', isTopic);
  if (needsChoice) $('#choices').setAttribute('aria-label', '为下一步选择一个选题');
  else $('#choices').removeAttribute('aria-label');
  $('#choices').replaceChildren(...candidate.choices.map((choice, i) => {
    const label = document.createElement(topicList ? 'div' : 'label'), input = document.createElement('input');
    input.type = 'radio'; input.name = 'choice'; input.value = choice; input.required = canApprove || needsChoice;
    input.disabled = !canApprove && !needsChoice;
    input.checked = selectedChoice ? selectedChoice === choice : !needsChoice && i === 0;
    if (needsChoice) input.setAttribute('form', 'continue-form');
    if (isTopic) {
      const row = document.createElement('div');
      row.className = topicList ? 'topic-card topic-result' : 'topic-card';
      if (topicList) label.className = 'topic-result-content';
      const title = document.createElement('strong');
      title.id = `topic-title-${i}`;
      title.className = 'topic-card-title';
      title.textContent = choice;
      const detail = document.createElement('span');
      detail.id = `topic-detail-${i}`;
      detail.className = 'topic-card-detail';
      const description = topicDetails?.[i];
      const fullText = typeof description === 'string'
        ? description.trim().replace(/^(?:知识点(?:说明)?|说明)\s*[：:]\s*/, '') : '';
      const preview = topicPreview(fullText);
      detail.textContent = preview;
      input.setAttribute('aria-labelledby', title.id);
      if (!topicList) label.append(input);
      label.append(title);
      if (fullText) {
        input.setAttribute('aria-describedby', detail.id);
        label.append(detail);
      }
      row.append(label);
      if (fullText !== preview) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'topic-card-expand';
        button.setAttribute('aria-controls', detail.id);
        const setExpanded = expanded => {
          detail.textContent = expanded ? fullText : preview;
          button.textContent = expanded ? '收起' : '全文';
          button.setAttribute('aria-expanded', String(expanded));
          button.setAttribute('aria-label', `${expanded ? '收起说明' : '查看说明全文'}：${choice}`);
        };
        setExpanded(false);
        button.addEventListener('click', () => setExpanded(button.getAttribute('aria-expanded') === 'false'));
        row.append(button);
      }
      return row;
    }
    label.append(input, document.createTextNode(choice));
    return label;
  }));
  const pictures = transcript || manualPublication ? [] : candidate.artifacts.filter(file => /\.(png|jpe?g)$/i.test(file.path) || (demo && file.time !== undefined));
  for (const [index, file] of pictures.entries()) {
    const figure = document.createElement('figure'), caption = document.createElement('figcaption');
    caption.textContent = candidate.stage === 5 ? candidate.choices[index] || file.path : file.path;
    figure.append(caption); $('#keyframes').append(figure);
    if (candidate.stage === 5 && canApprove && candidate.choices[index]) {
      figure.classList.add('style-option');
      figure.tabIndex = 0;
      figure.setAttribute('role', 'button');
      figure.setAttribute('aria-label', `预览${candidate.choices[index]}风格`);
      const select = () => {
        const input = $('#choices').querySelectorAll('input[name="choice"]')[index];
        if (input) { input.checked = true; previewSelectedStyle(); }
      };
      figure.addEventListener('click', select);
      figure.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(); }
      });
    }
    const demoFrame = demo && file.time !== undefined;
    loadArtifact(file)
      .then(async response => {
        const bytes = await response.arrayBuffer();
        if (!figure.isConnected) return;
        const url = URL.createObjectURL(new Blob([bytes], {type:demoFrame ? 'image/svg+xml' : /\.png$/i.test(file.path) ? 'image/png' : 'image/jpeg'}));
        const img = new Image(); img.alt = caption.textContent; img.src = url;
        previewUrls.push(url); figure.prepend(img);
      }).catch(() => { if (figure.isConnected) caption.textContent += ' · 图片加载失败'; });
  }
  const packageStage = manualTask() ? 10 : task.workflow === workflow ? 9 : 8;
  const downloads = new Map();
  if (candidate.stage === packageStage || (!manualTask() && isVideoDelivery(candidate.stage))) {
    for (const file of candidate.artifacts) {
      if (/\.(mp4|zip)$/i.test(file.path)) downloads.set(file.path, {file, source:candidate});
    }
  }
  const exported = manualTask() && candidate.stage === packageStage ? resultCandidate(9) : null;
  for (const file of exported?.artifacts ?? []) {
    if (/\.mp4$/i.test(file.path) || file.path === 'MXStudio-project.zip') downloads.set(file.path, {file, source:exported});
  }
  $('#artifacts').replaceChildren(...Array.from(downloads.values(), ({file, source}) => {
    const button = document.createElement('button'); button.className = 'button'; button.type = 'button';
    const format = /^video-(.+)\.mp4$/i.exec(file.path)?.[1];
    const formatLabel = formatNames[format];
    button.textContent = {'MXStudio.zip':'下载完整材料包 ZIP', 'MXStudio-project.zip':'下载可编辑工程 ZIP'}[file.path]
      ?? (formatLabel ? `下载${formatLabel} MP4` : `下载 ${file.path.split('/').at(-1)}`);
    button.addEventListener('click', () => action(() => downloadArtifact(file, artifact => loadArtifact(artifact, source))));
    return button;
  }));
  previewSelectedStyle();
}
function runOperation(task) {
  const lastStart = task.events.findLast(event => event.run_id === task.run_id && event.type === 'started')?.event_id || 0;
  const latest = task.events.findLast(event => event.run_id === task.run_id && event.event_id > lastStart && event.type === 'progress' && !event.message.startsWith('实时草稿：'));
  if (latest?.client_event_id === 'host-ready' && !task.execution_model)
    return '任务已保存，等待宿主 Agent 领取。请在启动工作台的会话中发送「继续 MXStudio 任务 ' + task.task_id + '」。无需重复提交。';
  if (latest?.client_event_id?.startsWith('hermes-') && !task.events.some(e =>
    e.run_id === task.run_id && e.client_event_id === 'subtitle-ready')) return latest.message;
  if (task.stage !== 1 && latest?.message && !/数据块|生成工具参数/.test(latest.message)) return latest.message;
  if (task.stage === 1 || task.stage === 2) {
    const progress = task.events.filter(event => event.run_id === task.run_id && event.type === 'progress');
    if (task.stage === 1) {
      const acquired = /^已取得 (?:B 站 AI 字幕|B 站字幕|课程字幕|公开字幕)/;
      const subtitle = progress.findLast(event => acquired.test(event.message))?.message.match(acquired)?.[0];
      if (subtitle) return subtitle + '，正在整理内容大纲和逐字稿';
      const preparing = progress.findLast(event => /^(?:正在获取课程字幕|正在准备(?:模型输入|课程资料|已提供的课程资料)|正在请求模型|正在接收模型输出|模型正在输出)/.test(event.message));
      if (preparing?.message === '正在获取课程字幕') return preparing.message;
      if (latest?.client_event_id === 'bilibili_subtitles') return latest.message;
      return '正在阅读资料并整理内容大纲';
    }
    const review = progress.findLast(event => /^(?:正在盲审|\d+ 个标题需要修改)/.test(event.message));
    return review ? '正在检查和完善选题' : '正在生成选题';
  }
  if (task.stage === 3) return '正在整理研究计划';
  if (task.stage === 4) return '正在撰写口播稿';
  if (isVideoDelivery(task.stage)) return '正在导出视频和可编辑工程';
  if (isPublishingStage(task.stage) && (task.plan || showsPublishingMaterials())) return '正在准备发布材料';
  return '正在处理' + stagesFor(task)[task.stage - 1];
}

function renderRunProgress(stage, reviewing) {
  const panel = $('#run-progress');
  const running = stage === task?.stage && !demo && task?.status === 'running';
  const needsLogin = stage === 1 && !demo && task?.stage === 1 && task?.error_code === 'bilibili_login_required' && task.status === 'failed';
  const interrupted = !demo && stage === task?.stage && ['interrupted', 'cancelled'].includes(task.status);
  panel.classList.toggle('review-progress', reviewing);
  panel.hidden = !running && !needsLogin && !interrupted;
  if (panel.hidden) return;
  const status = $('#run-operation');
  status.hidden = needsLogin;
  let message = running ? runOperation(task) : interrupted ? statuses[task.status] + '。提交修改意见后继续。' : '';
  const progress = $('#shot-progress');
  const shots = keyShotFlow() && running && message.match(/^(\w+) · (正在渲染)?镜头 (\d+)\/(\d+)/);
  progress.hidden = !shots;
  if (shots) {
    progress.max = Number(shots[4]);
    progress.value = Number(shots[3]) - (shots[2] ? 1 : 0);
    message = message.replace(shots[1], formatNames[shots[1]] || shots[1]);
  }
  if (status.textContent !== message) status.textContent = message;
  const draft = running
    ? task.events.findLast(event => event.run_id === task.run_id && event.type === 'progress' && event.message.startsWith('实时草稿：'))
    : null;
  $('#run-draft').hidden = !draft;
  $('#run-draft-text').textContent = draft ? draft.message.slice('实时草稿：'.length) : '';
}

function renderStageReview(stage, reviewing) {
  const courseView = stage === 1;
  const showCourseSource = courseView && reviewing;
  const source = $('#course-source');
  $('#create-form').hidden = Boolean(task);
  if (!task) creation.select(stage);
  source.hidden = !showCourseSource;
  $('#start-course').disabled = pending || Boolean(task);
  if (showCourseSource) {
    const material = task.course_material ?? task.request;
    const requirements = task.course_material === undefined ? '' : task.request;
    const hasLink = courseLinkPattern.test(material);
    const {name, intro} = courseInfoFor(task);
    const files = (task.artifacts || []).filter(item => item.type === 'course_source' && item.filename).map(item => item.filename);
    const sourceText = [hasLink ? '' : material, ...files].filter(Boolean).join('\n');
    source.hidden = !sourceText && !name && !intro && !requirements;
    $('#course-intro').textContent = intro;
    $('#course-intro').hidden = !intro;
    for (const [id, text] of [['course-text', sourceText], ['course-requirements', requirements]]) {
      const details = $('#' + id);
      const body = $('#' + id + '-body');
      details.hidden = !text;
      if (body.textContent !== text) {
        details.open = false;
        body.textContent = text;
      }
    }
    $('#course-name').textContent = name;
    $('#course-name').hidden = !name;
  }
  const importedView = readableSourceStage(stage);
  const narrationFeedback = importedView && stage === 4;
  const sourceOnly = importedView && !narrationFeedback;
  $('#feedback-form').hidden = sourceOnly;
  $('#review-footer').hidden = !task || (sourceOnly && !nextStep(stage))
    || (!narrationFeedback && !manualTask() && task.plan?.steps.length === 0);
}

function render() {
  bilibili.sync(demo ? null : task);
  $('#demo-feedback-history').hidden = !demo || task?.stage !== 3;
  if (viewedStage && (viewedStage === task?.stage || !canViewStage(viewedStage))) viewedStage = null;
  $('#demo-toggle').textContent = demo ? '返回工作台' : '查看演示';
  const stage = viewedStage ?? task?.stage ?? entryStage;
  const courseView = stage === 1;
  const inlineDelivery = isVideoDelivery(stage) && Boolean(resultCandidate(8));
  const inVideo = inlineDelivery || (Boolean(task) && videoStages().includes(stage));
  const reviewing = Boolean(task) && !inVideo;
  const taskPanel = $('#task-panel'), message = $('#notice');
  taskPanel.classList.toggle('review-workbench', !inVideo);
  taskPanel.classList.toggle('stage-review', reviewing);
  taskPanel.classList.toggle('course-review', courseView && Boolean(task));
  const historical = viewedStage !== null;
  const visible = historical ? resultCandidate(viewedStage)
    : task?.candidate || (task?.status === 'complete' ? resultCandidate(task.stage) : null);
  const next = nextStep(stage);
  const continueForm = $('#continue-form'), continueButton = $('#continue-button');
  continueButton.hidden = !next;
  continueButton.title = next ? `进入${next.stage === 10 ? '发布材料' : taskEntries[next.stage]?.title || stagesFor(task)[next.stage - 1]}` : '';
  renderRunProgress(stage, reviewing);
  const progressPanel = $('#run-progress');
  if (reviewing) {
    const noticeAnchor = progressPanel.hidden ? $('#course-source') : progressPanel;
    if (noticeAnchor.nextElementSibling !== message) noticeAnchor.after(message);
  } else if ($('#stage-view').firstElementChild !== message) $('#stage-view').prepend(message);
  const stageError = $('#stage-error');
  showLunaAction();
  const error = stage === task?.stage && task.error_code !== 'bilibili_login_required' ? task.error : '';
  $('#retry-production').hidden = !(inVideo && keyShotFlow() && stage === task?.stage &&
    ['failed', 'interrupted', 'cancelled'].includes(task.status));
  stageError.hidden = !error;
  stageError.textContent = /^三轮独立盲审后仍有标题未通过/.test(error || '')
    ? '选题暂未通过检查。可以在下方补充要求后重新生成。'
    : error || '';
  $('#stage-workspace').hidden = !task || (!visible && readableSourceStage(stage)) || task.plan?.steps.length === 0;
  renderStageReview(stage, reviewing);
  continueForm.hidden = !(task && settings.show(continueForm, next?.goal, task));
  renderImportedSource(stage, visible);
  renderProductionReview(stage, visible);
  steps();
  renderVideoWorkspace(inVideo, visible, inlineDelivery && !manualTask());
  if (!task) {
    showCandidate(null, false);
    $('#draft-receipt').hidden = true;
    showFeedbackDraft(null);
    return;
  }
  const receipt = visible?.draft_receipt;
  $('#draft-receipt').hidden = !receipt;
  if (receipt) $('#draft-detail').textContent = `${receipt.account} · 《${receipt.title}》 · ${new Date(receipt.saved_at).toLocaleString('zh-CN')}。请在同一 Chrome 浏览器的草稿箱中打开并手动发布。`;
  const canApprove = !historical && task.status === 'waiting' && !visible?.xhs_draft;
  const needsChoice = Boolean(next?.choices?.length);
  $('#candidate-empty').hidden = Boolean(visible) || inVideo || courseView || !progressPanel.hidden || Boolean(error);
  $('#candidate-empty').textContent = '这个步骤还没有结果。';
  if ((visible?.candidate_id || null) !== displayedCandidate || canApprove !== displayedCanApprove || needsChoice !== displayedChoiceMode || (!visible && !displayedCandidate)) {
    showCandidate(visible, canApprove, needsChoice);
  }
  showFeedbackDraft(task.task_id, feedbackStage(stage));
  if (inVideo) {
    const format = (keyShotFlow() && $('#preview-format').value) || task.formats[0];
    if (demo) {
      showDemoMotion(stage, format);
      return;
    }
    const early = task.workflow === workflow && [5, 6].includes(stage);
    const production = resultCandidate(7);
    const sampleRun = stage === 6 && (task.video_flow === 'mx-studio-short-preview' || keyShotFlow())
      ? (task.stage === 6 ? task.run_id : visible?.preview_run) : null;
    const run = sampleRun || (early ? `draft-${stage}` : task.workflow !== workflow ? 'legacy' : task.stage === 7 ? task.run_id : production?.preview_run);
    const shotRevision = stage === 6 && keyShotFlow() && visible?.motion_revisions?.[format];
    const reviewRevision = keyShotFlow() && stage >= 8 && resultCandidate(8)?.motion_revisions?.[format];
    const key = [task.task_id,run,format,shotRevision,reviewRevision].join('/');
    if (motionTask !== key) {
      motionTask = key;
      clearKeyShots();
      $('#motion-frame').removeAttribute('src');
      $('#motion-error').textContent = '';
      const base = `/api/tasks/${task.task_id}`;
      request(base + '/motion', {format, ...(early ? {view_stage:stage} : {})}).then(async result=>{
        if (motionTask !== key) return;
        if (shotRevision) {
          const {progress} = await request(base + '/motion-state?view_stage=6&format=' + encodeURIComponent(format)).catch(() => ({}));
          if (motionTask !== key) return;
          if (progress?.preview?.id === shotRevision && progress.shots?.length === 3) {
            showKeyShots(result.url, progress.shots, format);
            return;
          }
        }
        $('#motion-frame').src = result.url;
      }).catch(error=>{if (motionTask === key) { $('#motion-error').textContent=error.message; motionTask=null; }});
    }
  } else if (motionTask) {
    motionTask = null;
    $('#motion-frame').removeAttribute('src');
  }
}
async function refresh(id) {
  const result = await request(`/api/tasks/${id}`);
  if (currentId !== id || demo) return;
  const eventId = result.task.events.at(-1)?.event_id || 0;
  if (eventId < lastEvent) return;
  lastEvent = eventId;
  if (refreshError && $('#notice').textContent === refreshError) notice();
  refreshError = null;
  const statusChanged = task?.task_id === id && task.status !== result.task.status;
  task = result.task;
  const option = [...$('#task-list').options].find(option => option.value === id);
  if (option) option.textContent = taskOptionLabel(task);
  render();
  if (statusChanged && !viewedStage && keyShotFlow() && task.stage >= 6 && ['waiting','failed'].includes(task.status))
    resetStageScroll();
}
function scheduleRefresh(id, delay = 80) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    if (currentId !== id || demo) return;
    try { await refresh(id); }
    catch (error) {
      if (currentId !== id || demo) return;
      refreshError = error.message;
      notice(refreshError);
      scheduleRefresh(id, 1500);
    }
  }, delay);
}
async function connectEvents(id, controller) {
  while (!controller.signal.aborted) {
    try {
      const response = await fetch(`/api/tasks/${id}/events?after=${lastEvent}`, { headers:workbenchHeaders(), signal:controller.signal });
      if (!response.ok) throw Error('连接中断');
      if (controller.signal.aborted) return;
      showConnection();
      scheduleRefresh(id, 0);
      const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '';
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read(); if (done || controller.signal.aborted) break;
        buffer += decoder.decode(value, { stream:true });
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0,end); buffer = buffer.slice(end+2);
          const data = block.split('\n').find(line => line.startsWith('data: '));
          if (!data) continue;
          JSON.parse(data.slice(6));
          scheduleRefresh(id);
        }
      }
    } catch (error) { if (controller.signal.aborted) return; }
    if (controller.signal.aborted) return;
    showConnection('reconnecting');
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
}
async function selectTask(id) {
  if (currentId !== id) { bilibili.stop(); showFeedbackDraft(null); }
  if (demo) {
    const url = new URL(location.href);
    url.searchParams.delete('example');
    if (url.pathname.endsWith('/demo.html')) url.pathname = '/index.html';
    history.replaceState(null, '', url.pathname + url.search);
  }
  demo = false;
  stream?.abort(); clearTimeout(refreshTimer); currentId = id; viewedStage = null; lastEvent = 0; refreshError = null; displayedCandidate = null; motionTask = null;
  $('#motion-frame').removeAttribute('src'); $('#motion-error').textContent = ''; notice();
  localStorage.setItem(taskPreferenceKey, id || '');
  const url = new URL(location.href);
  if (url.searchParams.has('task')) {
    if (id) url.searchParams.set('task', id);
    else url.searchParams.delete('task');
    history.replaceState(null, '', url);
  }
  if (!id) { task = null; entryStage = 1; render(); resetStageScroll(); return; }
  await refresh(id);
  resetStageScroll();
  stream = new AbortController(); void connectEvents(id, stream);
  $('#task-list').value = id;
}
$('#choices').onchange = () => previewSelectedStyle();
$('#preview-format').onchange = () => render();
$('#take-with-luna').onclick = () => action(async () => {
  const {task_id:id, run_id} = task;
  await request(`/api/tasks/${id}/take-with-luna`, {run_id});
  await refresh(id);
});
$('#retry-production').onclick = () => action(async () => {
  const {task_id:id, run_id, revision, stage} = task;
  await request(`/api/tasks/${id}/retry`, {run_id, revision, target_stage:stage});
  await refresh(id);
  await taskList();
  resetStageScroll();
});
$('#motion-frame').onload = () => { motionRateSaving = false; previewSelectedStyle(); };
window.addEventListener('message', event => {
  if (event.data?.type === 'mxstudio-shot-playing') {
    const frames = [...document.querySelectorAll('#key-shot-grid iframe')];
    if (frames.some(frame => frame.contentWindow === event.source)) {
      for (const frame of frames) if (frame.contentWindow !== event.source)
        frame.contentWindow.postMessage({type:'mxstudio-shot-pause'}, '*');
    }
    return;
  }
  if (event.source !== $('#motion-frame').contentWindow || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(event.origin) ||
      event.data?.type !== 'mxstudio-playback-rate-saving') return;
  motionRateSaving = event.data.saving === true;
});
$('#feedback').addEventListener('input', event => {
  if (!feedbackDraftKey) return;
  if (event.target.value) feedbackDrafts.set(feedbackDraftKey, event.target.value);
  else feedbackDrafts.delete(feedbackDraftKey);
});
$('#demo-toggle').onclick = () => action(async () => {
  if (!demo) { enterDemo(); return; }
  const saved = savedTask();
  await selectTask(saved && [...$('#task-list').options].some(option => option.value === saved) ? saved : null);
});
$('#new-task').onclick = () => action(() => selectTask(null));
$('#task-list').onchange = event => action(() => selectTask(event.target.value || null));
const settings = bindOutputSettings($('#output-options'));
const creation = bindTaskCreation({
  form: $('#create-form'), settings, action, notice,
  createTask: async payload => task ? null : (await request('/api/tasks', {...payload, auto_start:true})).task,
  onCreated: async created => {
    await selectTask(created.task_id);
    await taskList();
  },
});
$('#continue-form').onsubmit = event => { event.preventDefault(); void action(async () => {
  const next = nextStep(viewedStage ?? task.stage);
  if (!next) throw Error('当前步骤完成后可继续制作。');
  const data = new FormData(event.target);
  const choice = data.get('choice');
  if (next.choices?.length && !choice) throw Error('请选择下一步使用的选题。');
  const {task_id:id, run_id, revision} = task;
  await request(`/api/tasks/${id}/continue`, {run_id, revision, ...(choice && {choice}), ...settings.read(event.target, next.goal)});
  await refresh(id);
  await taskList();
  resetStageScroll();
}); };
$('#approve-form').onsubmit = event => { event.preventDefault(); void action(async () => {
  const c = task.candidate; if (!c || displayedCandidate !== c.candidate_id) throw Error('请先查看当前候选');
  if (demo) {
    const choice = new FormData(event.target).get('choice') || '';
    task.decisions = task.decisions.filter(decision => decision.stage !== task.stage);
    task.decisions.push({stage:task.stage, candidate_id:c.candidate_id, choice});
    if (task.stage < demoCandidates.length) {
      showStage(task.stage === 4 ? 6 : task.stage + 1);
    }
    else {
      task.status = 'complete';
      render();
    }
    return;
  }
  if (c.stage === 8 && motionRateSaving) throw Error('正在保存倍速，请稍候再确认。');
  await request(`/api/tasks/${currentId}/approve`, { candidate_id:c.candidate_id, sha256:c.sha256, choice:new FormData(event.target).get('choice') || '' });
  notice(); await refresh(currentId); await taskList();
  if (task?.stage !== c.stage) resetStageScroll();
}); };
$('#feedback-form').onsubmit = event => { event.preventDefault(); void action(async () => {
  if (demo) {
    if (!$('#feedback').value.trim()) throw Error('请填写修改意见。');
    feedbackDrafts.delete(feedbackDraftKey);
    loadFeedbackDraft(feedbackDraftKey);
    notice('已收到示例修改意见。');
    return;
  }
  if (task?.task_id !== currentId || !feedbackDraftKey) throw Error('请先打开任务后再提交修改。');
  const { task_id:id, run_id, revision } = task;
  const key = feedbackDraftKey, draft = feedbackDrafts.get(key);
  const message = $('#feedback').value.trim();
  if (!message) throw Error('请填写修改意见。');
  await request(`/api/tasks/${id}/feedback`, { message, run_id, revision, target_stage:feedbackStage() });
  if (feedbackDrafts.get(key) === draft) {
    feedbackDrafts.delete(key);
    if (feedbackDraftKey === key) loadFeedbackDraft(key);
  }
  notice(); await refresh(id); await taskList();
}); };
render();
const demoEntry = location.pathname.endsWith('/demo.html') || new URLSearchParams(location.search).has('example');
if (demoEntry) enterDemo();
try {
  const requestedTask = pageParams.get('task');
  const session = await request('/api/agent/session');
  bindHostModels();
  bilibili.setConnected(session.bilibili_connected === true);
  showConnection();
  await taskList();
  const saved = requestedTask || savedTask();
  if (!demo && saved && [...$('#task-list').options].some(option => option.value === saved)) await selectTask(saved);
  window.addEventListener('focus', () => { if (!demo && !pending) void taskList().catch(() => {}); });
} catch (error) { notice(error.message); showConnection('offline'); }
