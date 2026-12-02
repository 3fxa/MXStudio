import { courseTranscriptPath, maxTaskRequestLength, stagesFor, taskRequestLimitMessage, workflow } from './production-workflow.mjs';
import { recoverPlanFeedback } from './legacy-feedback.mjs';
import { demoCandidates, demoStyles } from './demo-data.mjs';
import { bindBilibiliLogin } from './bilibili-login.mjs';
import { marked } from './third-party/marked/marked.esm.js';
import DOMPurify from './third-party/dompurify/purify.es.mjs';
import './motion/scene/core.js';
const $ = selector => document.querySelector(selector);
const statuses = { idle:'待启动', running:'处理中', waiting:'等待你确认', failed:'需要处理', interrupted:'执行已中断', cancelled:'已停止', complete:'流程已完成' };
const tokenFromLink = new URLSearchParams(location.hash.slice(1)).get('token');
if (tokenFromLink) { localStorage.setItem('xixi_ui_token', tokenFromLink); sessionStorage.removeItem('xixi_ui_token'); history.replaceState(null, '', location.pathname + location.search); }
const token = localStorage.getItem('xixi_ui_token') || sessionStorage.getItem('xixi_ui_token') || '';
window.addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).has('token')) location.reload();
});
let task = null, currentId = null, stream = null, pending = false, lastEvent = 0, motionTask = null, displayedCandidate = null, displayedCanApprove = false, refreshTimer, refreshError;
const feedbackViews = new Map(), feedbackTargets = new Map(), feedbackDrafts = new Map();
const feedbackFields = ['#feedback', '#shot', '#time', '#motion-revision'];
let feedbackDraftKey = null;
function loadFeedbackDraft(key) {
  feedbackDraftKey = key;
  const draft = feedbackDrafts.get(key);
  feedbackFields.forEach((field, i) => { $(field).value = draft?.[i] || ''; });
}
function showFeedbackDraft(taskId, stage) {
  const key = taskId && stage ? taskId + '/' + stage : null;
  if (key !== feedbackDraftKey) loadFeedbackDraft(key);
}
let demo = false;
const demoChoices = new Map();
const demoTask = {
  task_id: 'demo', workflow, stage: 1, status: 'waiting',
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
async function request(route, data, raw = false) {
  const response = await fetch(route, { method: data === undefined ? 'GET' : 'POST', headers: { 'X-Workbench-Token': token, ...(data === undefined ? {} : { 'Content-Type':'application/json' }) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  if (!response.ok) { const error = await response.json(); throw Error(error.error || '连接失败'); }
  return raw ? response : response.json();
}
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
  return task && task.workflow !== workflow ? [5, 6, 7] : [5, 6, 7, 8];
}
function canViewStage(stage) {
  return demo || !!task && (stage === task.stage || task.decisions.some(decision => decision.stage === stage));
}
function showStage(stage) {
  if (!canViewStage(stage)) return;
  if (demo) {
    const choice = $('#choices input:checked')?.value;
    if (choice) demoChoices.set(task.stage, choice);
    task.stage = stage;
    task.candidate = demoCandidates[stage - 1];
    task.status = 'waiting';
    notice();
    render();
    return;
  }
  viewedStage = stage === task.stage ? null : stage;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function steps() {
  const names = stagesFor(task);
  const video = videoStages();
  const groups = [[1], [2], [3], [4], video, ...names.slice(video.at(-1)).map((_, index) => [video.at(-1) + index + 1])];
  const active = viewedStage ?? task?.stage ?? 1;
  $('#steps').replaceChildren(...groups.map((group, index) => {
    const button = document.createElement('button'); button.type = 'button';
    const done = !!task && group.every(stage => task.decisions.some(decision => decision.stage === stage));
    const target = group.includes(active) ? active : demo ? group[0] : group.find(stage => stage === task?.stage) ?? group.findLast(canViewStage);
    button.className = `live-step ${done ? 'done' : ''} ${group.includes(active) ? 'active' : ''}`;
    button.disabled = !task || target == null;
    if (group.includes(active)) button.setAttribute('aria-current', 'step');
    const number = document.createElement('span'); number.textContent = done ? '✓' : String(index + 1).padStart(2,'0');
    button.append(number, document.createTextNode(group.length > 1 ? '视频制作' : names[group[0] - 1]));
    button.addEventListener('click', () => showStage(target));
    return button;
  }));
}
function renderVideoSteps(stage) {
  const video = videoStages();
  const names = stagesFor(task);
  const labels = task && task.workflow !== workflow ? ['选择风格', '制作视频', '预览与修改'] : ['选择风格', '确认关键帧', '制作视频', '预览与修改'];
  $('#video-workspace').hidden = !video.includes(stage);
  const candidateParent = video.includes(stage) ? $('#video-side') : $('#candidate-home');
  const feedbackParent = video.includes(stage) ? $('#video-side') : $('#feedback-home');
  if ($('#candidate-panel').parentElement !== candidateParent) candidateParent.append($('#candidate-panel'));
  if ($('#feedback-form').parentElement !== feedbackParent) feedbackParent.append($('#feedback-form'));
  if (!video.includes(stage)) return;
  $('#video-steps').replaceChildren(...video.map((step, index) => {
    const button = document.createElement('button');
    const done = !!task && task.decisions.some(decision => decision.stage === step);
    button.type = 'button';
    button.className = `video-step ${done ? 'done' : ''} ${stage === step ? 'active' : ''}`;
    button.disabled = !canViewStage(step);
    button.setAttribute('aria-current', stage === step ? 'step' : 'false');
    button.setAttribute('aria-label', names[step - 1] + (done ? '，已确认' : step === task?.stage ? '，当前阶段' : '，待开始'));
    button.textContent = labels[index];
    button.addEventListener('click', () => showStage(step));
    return button;
  }));
}
async function taskList() {
  const { tasks } = await request('/api/tasks');
  $('#task-list').replaceChildren(new Option('选择任务', ''), ...tasks.sort((a,b) => b.updated_at.localeCompare(a.updated_at)).map(t => new Option(`${t.provenance?.kind === 'fork' ? '分叉 · ' : ''}${t.request.slice(0,26)} · ${statuses[t.status]}`, t.task_id)));
  $('#task-list').value = currentId || '';
}
let previewUrls = [];
let viewedStage = null;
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
      showDemoMotion(5, $('#motion-format').value, style);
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
      notice('已恢复原意见。');
    });
    container.append(button);
  }
}

function showDemoMotion(stage, format, style = demoStyles.find(item => item.title === demoChoices.get(5))?.id || 'technical') {
  const editorStage = stage <= 6 ? 5 : stage === 7 ? 6 : 7;
  const key = `demo/${editorStage}/${format}/${style}`;
  if (motionTask === key) return;
  motionTask = key;
  const query = new URLSearchParams({style, topic:'0', stage:String(editorStage), revision:'1', task:'demo', aspect:format});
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

function courseReading(markdown) {
  const titleLine = markdown.match(/^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?(?:课程名称|课程标题|课程名|视频标题|标题)(?:\*\*)?[ \t]*[：:][ \t]*(?:\*\*)?[ \t]*(.+)$/m);
  const title = titleLine?.[1].trim().replace(/^\*\*(.+)\*\*$/, '$1') || '';
  const body = (titleLine ? markdown.replace(titleLine[0], '') : markdown).trim();
  const outline = body.match(/^(?:#{1,6}[ \t]+)?(?:\*\*)?课程(?:大纲|结构)(?:\*\*)?[ \t]*[：:]?(?:\*\*)?[ \t]*$/m);
  if (!outline) return {title, outline:body, context:''};
  const afterHeading = body.slice(outline.index + outline[0].length).trimStart();
  const nextSection = afterHeading.search(/^(?:#{1,6}[ \t]+|\*\*)(?:课程来源|资料缺口|待确认规格|制作要求|来源|备注)/m);
  const notes = nextSection < 0 ? '' : afterHeading.slice(nextSection);
  return {
    title,
    outline:(nextSection < 0 ? afterHeading : afterHeading.slice(0, nextSection)).trim(),
    context:[body.slice(0, outline.index).trim(), notes.trim()].filter(Boolean).join('\n\n'),
  };
}

function showCourseTranscript(isCourse, loadTranscript) {
  const section = $('#course-transcript');
  const body = $('#course-transcript-body');
  section.hidden = !isCourse;
  body.replaceChildren();
  if (!isCourse) return;

  const article = document.createElement('article');
  article.className = 'candidate-markdown transcript-text';
  article.tabIndex = 0;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = loadTranscript ? '正在载入逐字稿…' : '暂无逐字稿';
  article.append(status);
  body.append(article);
  if (!loadTranscript) return;
  loadTranscript().then(async response => {
    const markdown = await response.text();
    if (article.isConnected) renderMarkdown(article, markdown);
  }).catch(() => {
    if (article.isConnected) status.textContent = '逐字稿暂时无法显示，请刷新页面重试。';
  });
}

function showCandidate(candidate, canApprove) {
  previewUrls.forEach(url => URL.revokeObjectURL(url));
  previewUrls = [];
  $('#keyframes').replaceChildren();
  $('#artifacts').replaceChildren();
  displayedCandidate = candidate?.candidate_id || null;
  displayedCanApprove = canApprove;
  $('#candidate-panel').hidden = !candidate;
  const isCourse = candidate?.stage === 1;
  const reading = isCourse ? courseReading(candidate.content) : null;
  const context = $('#course-context');
  context.hidden = !reading?.context;
  context.open = false;
  if (reading?.context) renderMarkdown($('#course-context-body'), reading.context);
  const transcript = isCourse
    ? candidate.artifacts.find(file => file.path === courseTranscriptPath(candidate.run_id))
    : null;
  const artifactRoute = file => `/api/tasks/${task.task_id}/artifacts/${candidate.candidate_id}/${file.sha256}`;
  const loadArtifact = async file => {
    if (!demo) return request(artifactRoute(file), undefined, true);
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
  showCourseTranscript(isCourse, transcript ? () => loadArtifact(transcript) : null);
  if (!candidate) {
    $('#approve-form').hidden = true;
    $('#approve-controls').hidden = true;
    return;
  }
  $('#candidate-summary').hidden = false;
  $('#candidate-summary').textContent = isCourse ? '课程大纲' : candidate.summary;
  const topicDetails = candidate.stage === 2 && Array.isArray(candidate.choice_details)
    && candidate.choice_details.length === candidate.choices.length ? candidate.choice_details : null;
  if (topicDetails) {
    $('#candidate-content').replaceChildren();
    $('#candidate-content').hidden = true;
  } else {
    renderMarkdown($('#candidate-content'), reading ? reading.outline || '暂无课程大纲' : candidate.content);
  }
  $('#draft-preview').hidden = !candidate.xhs_draft;
  if (candidate.xhs_draft) {
    const draft = candidate.xhs_draft;
    $('#draft-preview-text').textContent = `${draft.title}\n\n${draft.content}\n\n视频 · ${draft.video}`;
  }
  const selectedChoice = demo ? demoChoices.get(candidate.stage) : task.decisions.find(d => d.candidate_id === candidate.candidate_id)?.choice;
  $('#approve-form').hidden = !canApprove && !candidate.choices.length;
  $('#decision-note').hidden = !canApprove || isCourse;
  $('#approve-controls').hidden = !canApprove;
  $('#approve-button').textContent = candidate.stage <= 4 ? '下一步' : task.workflow === workflow ? ({
    5:'确认风格，生成关键帧', 6:'确认关键帧，制作视频', 7:'进入整片预览', 8:'确认预览，生成材料包', 9:'确认收件，完成任务'
  })[candidate.stage] : candidate.xhs_draft ? '确认并让 Agent 保存草稿' : candidate.draft_receipt ? '完成草稿交接' : '确认并继续';
  $('#decision-note').value = '';
  $('#choices').classList.toggle('topic-choices', Boolean(topicDetails));
  $('#choices').replaceChildren(...candidate.choices.map((choice, i) => {
    const label = document.createElement('label'), input = document.createElement('input');
    input.type = 'radio'; input.name = 'choice'; input.value = choice; input.required = canApprove;
    input.disabled = !canApprove;
    input.checked = selectedChoice ? selectedChoice === choice : i === 0;
    label.append(input, document.createTextNode(choice)); return label;
  }));
  if (topicDetails) {
    for (const [i, label] of Array.from($('#choices').children).entries()) {
      const input = label.querySelector('input');
      const title = document.createElement('strong');
      title.id = `topic-title-${i}`;
      title.textContent = candidate.choices[i];
      const detail = document.createElement('span');
      detail.id = `topic-detail-${i}`;
      detail.className = 'topic-knowledge';
      detail.textContent = topicDetails[i];
      input.setAttribute('aria-labelledby', title.id);
      input.setAttribute('aria-describedby', detail.id);
      label.classList.add('topic-card');
      const top = document.createElement('div');
      top.className = 'topic-card-top';
      const meta = document.createElement('div');
      meta.className = 'topic-card-meta';
      const number = document.createElement('span');
      number.className = 'topic-num';
      number.textContent = String(i + 1).padStart(2, '0');
      const badge = document.createElement('span');
      badge.className = `topic-badge${i === 0 ? ' primary' : ''}`;
      badge.textContent = candidate.choice_tags?.[i] || (i === 0 ? '推荐首选' : '备选');
      meta.append(number, badge);
      top.append(meta, input);
      title.className = 'topic-card-title';
      detail.classList.add('topic-card-reason');
      const source = document.createElement('span');
      source.className = 'topic-card-source';
      source.textContent = candidate.choice_sources?.[i] || '原片时间待定位';
      label.replaceChildren(top, source, title, detail);
    }
  }
  const pictures = transcript ? [] : candidate.artifacts.filter(file => /\.(png|jpe?g)$/i.test(file.path) || (demo && file.time !== undefined));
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
  const packageStage = task.workflow === workflow ? 9 : 8;
  const downloads = candidate.stage === packageStage
    ? candidate.artifacts.filter(file => /\.(zip|mp4)$/i.test(file.path))
    : [];
  $('#artifacts').replaceChildren(...downloads.map(file => {
    const button = document.createElement('button'); button.className = 'button';
    button.textContent = file.path === 'MXStudio.zip' ? '下载完整材料包 ZIP' : file.path;
    button.addEventListener('click', () => action(async () => {
      const response = await loadArtifact(file);
      const url = URL.createObjectURL(await response.blob()), a = document.createElement('a'); a.href = url; a.download = file.path.split('/').at(-1); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    })); return button;
  }));
  previewSelectedStyle();
}
const activityClock = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});

function updateRunClock() {
  if ($('#run-progress').hidden || task?.status !== 'running') return;
  const started = task.events.find(event => event.run_id === task.run_id && ['started','example_started'].includes(event.type));
  const latest = task.events.findLast(event => event.run_id === task.run_id && event.type === 'progress') || started;
  if (!started || !latest) return;
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(started.at)) / 1000));
  const minutes = Math.floor(seconds / 60);
  const elapsed = minutes ? `${minutes} 分 ${seconds % 60} 秒` : `${seconds} 秒`;
  $('#run-timing').textContent = `本步用时 ${elapsed} · 最近活动 ${activityClock.format(new Date(latest.at))}`;
}
setInterval(updateRunClock,1000);

function renderRunProgress(stage, reviewing, courseReady) {
  const panel = $('#run-progress');
  const running = !demo && task?.status === 'running';
  const courseView = stage === 1;
  panel.hidden = !running && !(courseView && task && !demo && !courseReady);
  if (panel.hidden) return;
  const details = $('#run-details');
  if (panel.classList.contains('review-progress') !== reviewing) details.open = !reviewing;
  panel.classList.toggle('review-progress', reviewing);
  const courseRun = !demo && task?.stage === 1;
  const events = [];
  for (const event of (running || courseRun ? task.events : [])) {
    if (event.run_id !== task.run_id || event.type !== 'progress') continue;
    const message = task.stage === 1 && /^(?:正在接收模型输出|模型正在输出|正在生成工具(?:调用)?参数)/.test(event.message)
      ? '正在整理课程逐字稿和大纲' : event.message;
    if (events.at(-1)?.message === message) events.pop();
    events.push({...event, message});
  }
  const recent = events.slice(-5);
  $('#run-stage').classList.toggle('sr-only', reviewing && (!running || task.stage === stage));
  $('#run-stage').textContent = running ? `正在执行 · ${stagesFor(task)[task.stage - 1]}` : '执行进度';
  const topic = running && (!reviewing || courseView) ? task.decisions.find(decision => decision.stage === 2)?.choice : '';
  $('#run-topic').hidden = !topic;
  $('#run-topic').textContent = topic ? `选题 · ${topic}` : '';
  const operation = running ? recent.at(-1)?.message || '正在初始化本轮执行'
    : courseRun && task.status === 'waiting' ? '课程资料已整理，等待确认'
      : courseRun && task.error_code === 'bilibili_login_required' ? '等待登录 B 站'
        : courseRun ? statuses[task.status] : '课程输入已整理';
  if ($('#run-operation').textContent !== operation) $('#run-operation').textContent = operation;
  $('#run-timing').hidden = !running;
  $('#run-timing').textContent = '';
  updateRunClock();
  const history = $('#run-history');
  const entries = running ? recent.slice(0,-1) : recent.slice(-2);
  details.hidden = !running && !entries.length;
  history.hidden = !entries.length;
  history.replaceChildren(...entries.reverse().map(event => {
    const item = document.createElement('li');
    const time = document.createElement('time');
    time.dateTime = event.at;
    time.textContent = activityClock.format(new Date(event.at));
    item.append(time, document.createTextNode(event.message));
    return item;
  }));
}

function renderStageReview(stage, reviewing) {
  $('#create-form').hidden = stage !== 1 || Boolean(task);
  $('#course-source').hidden = !reviewing;
  $('#review-feedback-title').hidden = !reviewing;
  $('#start-course').disabled = pending || Boolean(task);
  if (reviewing) {
    const url = task.request.match(/https?:\/\/[^\s<>()"'，。；、）】]+/i)?.[0];
    const address = $('#course-address'), sourceText = $('#course-text-body');
    address.hidden = !url;
    $('#course-text').hidden = Boolean(url);
    if (url) {
      address.href = url;
      address.textContent = url;
    } else if (sourceText.textContent !== task.request) {
      $('#course-text').open = false;
      sourceText.textContent = task.request;
    }
    const approvedCourse = task.decisions.find(decision => decision.stage === 1)?.candidate_id;
    const course = task.candidates.find(candidate => candidate.candidate_id === approvedCourse)
      ?? (task.candidate?.stage === 1 ? task.candidate : task.candidates.findLast(candidate => candidate.stage === 1));
    const name = course ? courseReading(course.content).title : '';
    $('#course-name').textContent = name;
    $('#course-name').hidden = !name;
    const topic = stage > 2 && task.decisions.find(decision => decision.stage === 2)?.choice;
    $('#course-topic').hidden = !topic;
    $('#course-topic-name').textContent = topic || '';
  }
  const footer = $('#review-footer'), more = $('#review-more'), actions = $('.task-actions');
  footer.hidden = !reviewing;
  more.hidden = demo;
  if (reviewing && actions.parentElement !== more) more.append(actions);
  if (!reviewing && actions.parentElement === more) footer.before(actions);
  const approval = $('#approve-controls');
  const approvalParent = reviewing ? footer : $('#approve-form');
  if (approval.parentElement !== approvalParent) approvalParent.append(approval);
}

function render() {
  bilibili.sync(demo ? null : task);
  $('#demo-feedback-history').hidden = !demo || task?.stage !== 3;
  if (viewedStage && !task?.decisions.some(d=>d.stage===viewedStage)) viewedStage = null;
  $('#demo-toggle').textContent = demo ? '返回工作台' : '查看演示';
  const stage = viewedStage ?? task?.stage ?? 1;
  const courseView = stage === 1;
  const inVideo = videoStages().includes(stage);
  const reviewing = Boolean(task) && !inVideo;
  const taskPanel = $('#task-panel'), message = $('#notice');
  taskPanel.classList.toggle('review-workbench', !inVideo);
  taskPanel.classList.toggle('stage-review', reviewing);
  taskPanel.classList.toggle('course-review', courseView && Boolean(task));
  const lastDecision = task?.decisions.find(d => d.stage === 9);
  const historical = viewedStage && task.decisions.find(d => d.stage === viewedStage);
  const visible = historical ? task.candidates.find(c => c.candidate_id === historical.candidate_id)
    : task?.candidate || (task?.status === 'complete' ? task.candidates.find(c => c.candidate_id === lastDecision?.candidate_id) : null);
  renderRunProgress(stage, reviewing, visible?.stage === 1 && (historical || task.status === 'waiting'));
  const progressPanel = $('#run-progress');
  if (reviewing) {
    const noticeAnchor = progressPanel.hidden ? $('#course-source') : $('#run-details');
    if (noticeAnchor.nextElementSibling !== message) noticeAnchor.after(message);
  } else if (message.parentElement !== taskPanel.parentElement) taskPanel.before(message);
  $('#stage-workspace').hidden = !task;
  $('.task-actions').hidden = !task;
  $('#feedback-form').hidden = !task;
  renderStageReview(stage, reviewing);
  steps();
  if (!task) {
    renderVideoSteps(stage);
    showCandidate(null, false);
    $('#draft-receipt').hidden = true;
    showFeedbackDraft(null);
    return;
  }
  const receipt = (task.candidate || task.candidates.find(c => c.candidate_id === lastDecision?.candidate_id))?.draft_receipt;
  $('#draft-receipt').hidden = !receipt;
  if (receipt) $('#draft-detail').textContent = `${receipt.account} · 《${receipt.title}》 · ${new Date(receipt.saved_at).toLocaleString('zh-CN')}。请在同一 Chrome 浏览器的草稿箱中打开并手动发布。`;
  renderVideoSteps(stage);
  $('#retry').hidden = demo;
  $('#fork').hidden = demo || task.workflow !== workflow;
  $('#cancel').hidden = demo || task.status === 'complete' || task.status === 'cancelled';
  if (task.error) notice(task.error);
  const canApprove = !historical && task.status === 'waiting';
  $('#candidate-empty').hidden = !!visible || inVideo || courseView || task.status === 'running';
  $('#candidate-empty').textContent = task.status === 'failed' ? '当前步骤未完成，请查看提示后重试。'
    : '当前步骤暂无结果。';
  if ((visible?.candidate_id || null) !== displayedCandidate || canApprove !== displayedCanApprove || (!visible && !displayedCandidate)) showCandidate(visible, canApprove);
  if (feedbackViews.get(task.task_id) !== stage) {
    feedbackTargets.delete(task.task_id);
    feedbackViews.set(task.task_id, stage);
  }
  const selected = feedbackTargets.get(task.task_id);
  $('#target-stage').replaceChildren(...stagesFor(task).slice(0, task.stage).map((name, i) => new Option(`返回 ${name}`, String(i+1))));
  const defaultTarget = task.workflow === workflow && stage === 8 ? 7 : stage;
  $('#target-stage').value = selected && Number(selected) <= task.stage ? selected : String(defaultTarget);
  showFeedbackDraft(demo ? 'demo' : task.task_id, $('#target-stage').value);
  $('.feedback-options').hidden = demo || task.stage === 1;
  if (inVideo) {
    const formatSelect = $('#motion-format'), selectedFormat = formatSelect.value;
    formatSelect.replaceChildren(...task.formats.map(f=>new Option(({portrait:'竖屏 9:16',portrait_3_4:'竖屏 3:4',landscape:'横屏',square:'方形'})[f],f)));
    if (task.formats.includes(selectedFormat)) formatSelect.value = selectedFormat;
    if (demo) {
      showDemoMotion(stage, formatSelect.value);
      return;
    }
    const early = task.workflow === workflow && [5, 6].includes(stage);
    const approvedProduction = task.candidates.find(candidate => candidate.candidate_id === task.decisions.find(decision => decision.stage === 7)?.candidate_id);
    const run = early ? `draft-${stage}` : task.workflow !== workflow ? 'legacy' : task.stage === 7 ? task.run_id : approvedProduction?.preview_run;
    const key = [task.task_id,run,formatSelect.value].join('/');
    if (motionTask !== key) {
      motionTask = key;
      $('#motion-frame').removeAttribute('src');
      $('#motion-error').textContent = '';
      request(`/api/tasks/${task.task_id}/motion`, {format:formatSelect.value, ...(early ? {view_stage:stage} : {})}).then(result=>{
        if (motionTask === key) $('#motion-frame').src = result.url;
      }).catch(error=>{if (motionTask === key) { $('#motion-error').textContent=error.message; motionTask=null; }});
    }
  } else if (demo && motionTask) {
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
  task = result.task; render();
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
      const response = await fetch(`/api/tasks/${id}/events?after=${lastEvent}`, { headers: { 'X-Workbench-Token':token }, signal:controller.signal });
      if (!response.ok) throw Error('连接中断');
      if (controller.signal.aborted) return;
      $('#connection').textContent = '';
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
    $('#connection').textContent = '正在重连';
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
  $('#motion-frame').removeAttribute('src'); $('#motion-error').textContent = ''; $('#target-stage').value = ''; notice();
  localStorage.setItem('xixi_live_task', id || '');
  const url = new URL(location.href);
  if (url.searchParams.has('task')) {
    if (id) url.searchParams.set('task', id);
    else url.searchParams.delete('task');
    history.replaceState(null, '', url);
  }
  if (!id) { task = null; render(); return; }
  await refresh(id);
  stream = new AbortController(); void connectEvents(id, stream);
  $('#task-list').value = id;
}
$('#motion-format').onchange = () => render();
$('#choices').onchange = () => previewSelectedStyle();
$('#motion-frame').onload = () => previewSelectedStyle();
$('#target-stage').onchange = event => {
  if (!task || demo) return;
  feedbackTargets.set(task.task_id, event.target.value);
  showFeedbackDraft(task.task_id, event.target.value);
};
$('#feedback-form').addEventListener('input', event => {
  if (!feedbackDraftKey || !feedbackFields.includes('#' + event.target.id)) return;
  const values = feedbackFields.map(field => $(field).value);
  if (values.some(Boolean)) feedbackDrafts.set(feedbackDraftKey, values);
  else feedbackDrafts.delete(feedbackDraftKey);
});
$('#demo-toggle').onclick = () => action(async () => {
  if (!demo) { enterDemo(); return; }
  const saved = localStorage.getItem('xixi_live_task');
  await selectTask(saved && [...$('#task-list').options].some(option => option.value === saved) ? saved : null);
});
$('#new-task').onclick = () => action(() => selectTask(null));
$('#task-list').onchange = event => action(() => selectTask(event.target.value || null));
$('#course-file').onchange = async event => {
  const file = event.target.files[0]; if (!file) return;
  try {
    if (file.size > maxTaskRequestLength * 3 + 3) throw Error(taskRequestLimitMessage);
    const source = (await file.text()).replace(/\r\n?/g, '\n').trim();
    if (!source) throw Error('文件为空，请选择有内容的课程原文');
    const field = $('#request');
    const value = [field.value.trim(), file.name+'\n'+source].filter(Boolean).join('\n\n');
    if (value.length > maxTaskRequestLength) throw Error(taskRequestLimitMessage);
    field.value = value; notice();
  } catch (error) { notice(error.message); }
  event.target.value = '';
};
$('#create-form').onsubmit = event => { event.preventDefault(); void action(async () => {
  if (task) return;
  const data = new FormData(event.target);
  const taskRequest = $('#request').value;
  if (taskRequest.length > maxTaskRequestLength) throw Error(taskRequestLimitMessage);
  const result = await request('/api/tasks', { request:taskRequest, platforms:data.getAll('platforms'), formats:data.getAll('formats') });
  await selectTask(result.task.task_id); await request(`/api/tasks/${currentId}/start`, {}); await refresh(currentId); await taskList();
}); };
$('#approve-form').onsubmit = event => { event.preventDefault(); void action(async () => {
  const c = task.candidate; if (!c || displayedCandidate !== c.candidate_id) throw Error('请先查看当前候选');
  if (demo) {
    const choice = new FormData(event.target).get('choice') || '';
    task.decisions = task.decisions.filter(decision => decision.stage !== task.stage);
    task.decisions.push({stage:task.stage, candidate_id:c.candidate_id, choice});
    if (task.stage < demoCandidates.length) {
      showStage(task.stage + 1);
      if (c.stage <= 4) window.scrollTo({top:0});
    }
    else {
      task.status = 'complete';
      render();
    }
    return;
  }
  await request(`/api/tasks/${currentId}/approve`, { candidate_id:c.candidate_id, sha256:c.sha256, choice:new FormData(event.target).get('choice') || '', note:$('#decision-note').value });
  notice(); await refresh(currentId); await taskList();
  if (c.stage <= 4 && task?.stage !== c.stage) window.scrollTo({top:0});
}); };
$('#retry').onclick = () => action(async () => {
  const { task_id:id, run_id, revision, status } = task;
  const target = viewedStage ?? task.stage;
  if (target < task.stage || ['running','waiting','complete'].includes(status)) {
    const name = stagesFor(task)[target - 1];
    const effect = target < task.stage ? '从这一步起需要重新确认。' : '本步骤将重新生成。';
    const stop = status === 'running' ? '当前运行会停止。' : '';
    if (!window.confirm(`重试「${name}」？${stop}${effect}`)) return;
  }
  await request(`/api/tasks/${id}/retry`, { run_id, revision, target_stage:target });
  await refresh(id); await taskList();
});
$('#fork').onclick = () => action(async () => {
  const { task_id:id, run_id, revision } = task;
  const target_stage = viewedStage ?? task.stage;
  const name = stagesFor(task)[target_stage - 1];
  if (!window.confirm(`从「${name}」分叉？工作台会创建新任务，从这一步开始生成。原任务及其成果继续保留。`)) return;
  const key = 'mxstudio-fork-pending/' + [id, run_id, revision, target_stage].join('/');
  const client_request_id = sessionStorage.getItem(key) || crypto.randomUUID();
  sessionStorage.setItem(key, client_request_id);
  const { task:forked } = await request(`/api/tasks/${id}/fork`, { run_id, revision, target_stage, client_request_id });
  sessionStorage.removeItem(key);
  await selectTask(forked.task_id);
  await taskList();
});
$('#cancel').onclick = () => action(async () => {
  const { task_id:id, run_id, revision } = task;
  await request(`/api/tasks/${id}/cancel`, { run_id, revision });
  await refresh(id); await taskList();
});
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
  const [message, shot, time, motion] = feedbackFields.map(field => $(field).value);
  if (!message.trim()) throw Error('请填写修改意见。');
  await request(`/api/tasks/${id}/feedback`, { message, run_id, revision, target_stage:Number($('#target-stage').value),
    shot:shot || null, time_seconds:time === '' ? null : Number(time), motion_revision:motion || null });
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
  const session = await request('/api/agent/session');
  bilibili.setConnected(session.bilibili_connected === true);
  const provider = $('#provider');
  const activeProvider = session.providers[0];
  const providerId = activeProvider?.id || 'hermes';
  provider.hidden = false;
  provider.textContent = activeProvider?.available
    ? (activeProvider.name || (providerId === 'hermes' ? 'Hermes' : providerId))
    : (activeProvider?.error || '执行器不可用，请检查启动配置。');
  provider.title = activeProvider?.execution?.hint || '';
  $('#connection').textContent = '';
  await taskList();
  const saved = new URLSearchParams(location.search).get('task') || localStorage.getItem('xixi_live_task');
  if (!demo && saved && [...$('#task-list').options].some(option => option.value === saved)) await selectTask(saved);
} catch (error) { notice(error.message); $('#connection').textContent = '未连接'; }
