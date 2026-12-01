import { courseTranscriptPath, maxTaskRequestLength, stagesFor, taskRequestLimitMessage, workflow } from './production-workflow.mjs';
import { recoverPlanFeedback } from './legacy-feedback.mjs';
import { demoPlan } from './demo-data.mjs';
import { bindBilibiliLogin } from './bilibili-login.mjs';
import { marked } from './third-party/marked/marked.esm.js';
import DOMPurify from './third-party/dompurify/purify.es.mjs';
import './motion/scene/core.js';
const $ = selector => document.querySelector(selector);
const statuses = { idle:'待启动', running:'Hermes 正在执行', waiting:'等待你确认', failed:'需要处理', interrupted:'执行已中断', cancelled:'已停止', complete:'流程已完成' };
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
let demo = false, demoStage = 1, demoStyle = 'technical', demoTopic = 0;
const demoStyles = [
  { id:'technical', title:'工程蓝图', image:'a' },
  { id:'paper', title:'扁平插画', image:'b' },
  { id:'editorial', title:'编辑拼贴', image:'c' },
];
const demoTopics = ['KV Cache：大模型如何记住上下文？', 'Prefill 和 Decode：为什么等第一个字最久？', '连续批处理：GPU 如何减少等待？'];
const demoCopy = [
  ['课程资料', '示例课程：大模型推理与 KV Cache。\n\n从课程中提炼缓存、推理阶段和调度三个方向。'],
  ['选择选题', '从课程内容中选择一个知识点。'],
  ['研究与计划', demoPlan],
  ['口播稿', '大模型每次生成新 token，都要把前面的内容从头再算一遍吗？\n\nKV Cache 会保留历史 token 的 Key 和 Value。下一步可以读取已有结果，再追加新的内容，以减少重复计算。\n\n使用缓存也需要额外的显存空间。'],
  ['选择视觉风格', '先选风格，再确认关键帧。'],
  ['关键帧', '六个画面对应视频的六个讲解段落。'],
  ['视频制作', '原 Motion Showreel 视频工程，支持播放与查看时间线。\n\n这是演示内容。要提交修改，请返回工作台并选择真实任务。'],
  ['预览与修改', '播放整片，检查字幕与画面。\n\n这是演示内容。要提交修改，请返回工作台并选择真实任务。'],
  ['材料包', '竖屏成片、封面、口播稿与小红书文案。'],
];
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
  finally { pending = false; buttons.forEach(({ button, disabled }) => { button.disabled = disabled; }); }
}
function videoStages() {
  return task && task.workflow !== workflow ? [5, 6, 7] : [5, 6, 7, 8];
}
function canViewStage(stage) {
  return demo || !!task && (stage === task.stage || task.decisions.some(decision => decision.stage === stage));
}
function showStage(stage) {
  if (!canViewStage(stage)) return;
  if (demo) { demoStage = stage; renderDemo(); return; }
  viewedStage = stage === task.stage ? null : stage;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function steps() {
  const names = stagesFor(demo ? null : task);
  const video = videoStages();
  const groups = [[1], [2], [3], [4], video, ...names.slice(video.at(-1)).map((_, index) => [video.at(-1) + index + 1])];
  const active = demo ? demoStage : viewedStage ?? task?.stage;
  $('#steps').replaceChildren(...groups.map((group, index) => {
    const button = document.createElement('button'); button.type = 'button';
    const done = demo || !!task && group.every(stage => task.decisions.some(decision => decision.stage === stage));
    const target = group.includes(active) ? active : demo ? group[0] : group.find(stage => stage === task?.stage) ?? group.findLast(canViewStage);
    button.className = `live-step ${done ? 'done' : ''} ${group.includes(active) ? 'active' : ''}`;
    const number = document.createElement('span'); number.textContent = done ? '✓' : String(index + 1).padStart(2,'0');
    button.append(number, document.createTextNode(group.length > 1 ? '视频制作' : names[group[0] - 1]));
    button.addEventListener('click', () => { if (target) showStage(target); });
    return button;
  }));
}
function renderVideoSteps(stage) {
  const video = videoStages();
  const names = stagesFor(demo ? null : task);
  const labels = task && task.workflow !== workflow ? ['选择风格', '制作视频', '预览与修改'] : ['选择风格', '确认关键帧', '制作视频', '预览与修改'];
  $('#video-workspace').hidden = !video.includes(stage);
  const candidateParent = video.includes(stage) ? $('#video-side') : $('#candidate-home');
  const feedbackParent = video.includes(stage) ? $('#video-side') : $('#feedback-home');
  if ($('#candidate-panel').parentElement !== candidateParent) candidateParent.append($('#candidate-panel'));
  if ($('#feedback-form').parentElement !== feedbackParent) feedbackParent.append($('#feedback-form'));
  if (!video.includes(stage)) return;
  $('#video-steps').replaceChildren(...video.map((step, index) => {
    const button = document.createElement('button');
    const done = demo || !!task && task.decisions.some(decision => decision.stage === step);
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
  if (demo || !task || (viewedStage ?? task.stage) !== 5) return;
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
  if (!picture || !frame.hasAttribute('src') || !frame.contentWindow) return;
  const origin = new URL(frame.getAttribute('src'), location.href).origin;
  frame.contentWindow.postMessage({ type:'mxstudio-preview-style', sha256:picture.sha256 }, origin);
}
const demoPendingKey = 'mxstudio-demo-plan-pending';

function restoreDemoFeedbackOptions() {
  const unique = recoverPlanFeedback(localStorage);
  const container = $('#demo-feedback-history');
  container.replaceChildren();
  for (const entry of unique) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button';
    button.textContent = `恢复之前的意见 · ${entry.at}`;
    button.addEventListener('click', () => {
      if ($('#demo-feedback').value.trim()) {
        notice('输入框已有内容，请先处理后再恢复历史意见。');
        return;
      }
      $('#demo-feedback').value = entry.message;
      notice('已恢复原意见，请核对后发送。');
    });
    container.append(button);
  }
}

function pendingDemoRequest() {
  try {
    const pending = JSON.parse(sessionStorage.getItem(demoPendingKey));
    return pending && typeof pending.message === 'string' && pending.topic === 0 &&
      typeof pending.client_request_id === 'string' ? pending : null;
  } catch { return null; }
}

const pendingDemo = pendingDemoRequest();
if (pendingDemo) $('#demo-feedback').value = pendingDemo.message;
restoreDemoFeedbackOptions();

function demoChoices(items, current, select) {
  const group = document.createElement('div');
  group.className = 'demo-choices';
  items.forEach((item, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'demo-choice' + (index === current ? ' selected' : '');
    button.setAttribute('aria-pressed', String(index === current));
    if (item.image) {
      const image = new Image();
      image.src = `motion/style-examples/${item.image}_t4.00.png`;
      image.alt = item.title;
      button.append(image);
    }
    const label = document.createElement('span');
    label.textContent = item.title;
    button.append(label);
    button.onclick = () => { select(index); renderDemo(); };
    group.append(button);
  });
  return group;
}

function renderDemo() {
  demo = true;
  showFeedbackDraft(null);
  steps();
  $('#create-form').hidden = true;
  $('#task-panel').hidden = false;
  $('#task-list').value = '';
  $('#demo-toggle').textContent = '返回工作台';
  const inVideo = videoStages().includes(demoStage);
  $('#task-meta').textContent = inVideo ? '演示 · 视频制作' : `演示 · 第 ${demoStage > 8 ? demoStage - 3 : demoStage} / 6 步`;
  $('#stage-title').textContent = inVideo ? '视频制作' : stagesFor(null)[demoStage - 1];
  renderVideoSteps(demoStage);
  $('#retry').hidden = true;
  $('#fork').hidden = true;
  $('#cancel').hidden = true;
  $('#run-progress').hidden = true;
  $('#draft-receipt').hidden = true;
  $('#feedback-form').hidden = true;
  $('#demo-feedback-form').hidden = demoStage !== 3;
  $('#candidate-empty').hidden = true;
  $('#candidate-panel').hidden = false;
  $('#candidate-summary').hidden = false;
  $('#candidate-summary').textContent = demoCopy[demoStage - 1][0];
  let content = demoCopy[demoStage - 1][1];
  if (demoTopic !== 0 && demoStage >= 3) {
    content += '\n\n后续展示 KV Cache 示例内容。';
  }
  $('#draft-preview').hidden = true;
  $('#course-transcript').hidden = true;
  $('#course-transcript-body').replaceChildren();
  $('#keyframes').replaceChildren();
  $('#artifacts').replaceChildren();
  $('#approve-form').hidden = true;

  if (demoStage === 2) {
    $('#keyframes').append(demoChoices(
      demoTopics.map(title => ({title})), demoTopic,
      index => { demoTopic = index; },
    ));
  }
  if (demoStage === 5) {
    $('#keyframes').append(demoChoices(
      demoStyles, demoStyles.findIndex(style => style.id === demoStyle),
      index => { demoStyle = demoStyles[index].id; },
    ));
    content += '\n\n以下是风格参考，视频预览保留原有示例工程。';
  }
  if (demoStage === 6) {
    const names = ['一个重复的问题', 'Query、Key 与 Value', '把历史留下来', '新 token 读取缓存', '时间与空间的取舍', '一句话回顾'];
    names.forEach((name, index) => {
      const figure = document.createElement('figure');
      const picture = document.createElement('div');
      picture.className = 'demo-frame';
      picture.innerHTML = window.XixiMotion.sceneSvg({
        style:'technical', topic:0, time:index * 12 + 5, aspect:'portrait', showCaption:false,
      });
      const caption = document.createElement('figcaption');
      caption.textContent = `${String(index + 1).padStart(2, '0')} · ${name}`;
      figure.append(picture, caption);
      $('#keyframes').append(figure);
    });
    content += '\n\n关键帧来自原有视频工程。';
  }
  renderMarkdown($('#candidate-content'), content);

  const showMotion = videoStages().includes(demoStage);
  if (showMotion) {
    const stage = demoStage <= 6 ? 5 : demoStage === 7 ? 6 : 7;
    const formatSelect = $('#motion-format');
    const format = ['portrait', 'landscape', 'square'].includes(formatSelect.value) ? formatSelect.value : 'portrait';
    formatSelect.replaceChildren(...[['portrait','竖屏'],['landscape','横屏'],['square','方形']].map(([value,label]) => new Option(label,value)));
    formatSelect.value = format;
    const key = `demo/${stage}/${format}`;
    if (motionTask !== key) {
      motionTask = key;
      const query = new URLSearchParams({style:'technical', topic:'0', stage:String(stage), revision:'1', task:'demo', aspect:format});
      $('#motion-frame').src = `motion/editor/index.html?${query}`;
    }
    $('#motion-error').textContent = '演示视频 · 提交修改请返回工作台';
  } else {
    motionTask = null;
    $('#motion-frame').removeAttribute('src');
  }
  if (demoStage < 9) {
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'button primary';
    next.textContent = '查看下一步';
    next.onclick = () => { demoStage += 1; renderDemo(); };
    $('#artifacts').append(next);
  }
}

function enterDemo() {
  bilibili.stop();
  stream?.abort();
  clearTimeout(refreshTimer);
  restoreDemoFeedbackOptions();
  currentId = null;
  task = null;
  displayedCandidate = null;
  motionTask = null;
  previewUrls.forEach(url => URL.revokeObjectURL(url));
  previewUrls = [];
  notice();
  renderDemo();
}

function showCourseTranscript(artifactRoute) {
  const section = $('#course-transcript');
  const body = $('#course-transcript-body');
  section.hidden = !artifactRoute;
  body.replaceChildren();
  if (!artifactRoute) return;

  const article = document.createElement('article');
  article.className = 'candidate-markdown transcript-text';
  article.tabIndex = 0;
  article.setAttribute('aria-labelledby', 'course-transcript-title');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = '正在载入逐字稿…';
  article.append(status);
  body.append(article);
  request(artifactRoute, undefined, true).then(async response => {
    const markdown = await response.text();
    if (article.isConnected) renderMarkdown(article, markdown);
  }).catch(() => {
    if (article.isConnected) status.textContent = '逐字稿暂时无法显示，可刷新页面重试或下载文件。';
  });
}

function showCandidate(candidate, canApprove) {
  previewUrls.forEach(url => URL.revokeObjectURL(url));
  previewUrls = [];
  $('#keyframes').replaceChildren();
  displayedCandidate = candidate?.candidate_id || null;
  displayedCanApprove = canApprove;
  $('#candidate-panel').hidden = !candidate;
  const transcript = candidate?.stage === 1
    ? candidate.artifacts.find(file => file.path === courseTranscriptPath(candidate.run_id))
    : null;
  const artifactRoute = file => `/api/tasks/${task.task_id}/artifacts/${candidate.candidate_id}/${file.sha256}`;
  showCourseTranscript(transcript ? artifactRoute(transcript) : null);
  if (!candidate) return;
  $('#candidate-summary').hidden = Boolean(transcript);
  $('#candidate-summary').textContent = candidate.summary;
  const topicDetails = candidate.stage === 2 && Array.isArray(candidate.choice_details)
    && candidate.choice_details.length === candidate.choices.length ? candidate.choice_details : null;
  if (transcript || topicDetails) {
    $('#candidate-content').replaceChildren();
    $('#candidate-content').hidden = true;
  } else {
    renderMarkdown($('#candidate-content'), candidate.content);
  }
  $('#draft-preview').hidden = !candidate.xhs_draft;
  if (candidate.xhs_draft) {
    const draft = candidate.xhs_draft;
    $('#draft-preview-text').textContent = `${draft.title}\n\n${draft.content}\n\n视频 · ${draft.video}`;
  }
  const decision = task.decisions.find(d => d.candidate_id === candidate.candidate_id);
  $('#approve-form').hidden = !canApprove && !candidate.choices.length;
  $('#decision-note').hidden = !canApprove;
  $('#approve-form .live-actions').hidden = !canApprove;
  $('#approve-form button').textContent = transcript ? '确认逐字稿，开始选题' : task.workflow === workflow && candidate.stage >= 5 ? ({
    5:'确认风格，生成关键帧', 6:'确认关键帧，制作视频', 7:'进入整片预览', 8:'确认预览，生成材料包', 9:'确认收件，完成任务'
  })[candidate.stage] : candidate.xhs_draft ? '确认并让 Agent 保存草稿' : candidate.draft_receipt ? '完成草稿交接' : '确认并继续';
  $('#decision-note').value = '';
  $('#choices').classList.toggle('topic-choices', Boolean(topicDetails));
  $('#choices').replaceChildren(...candidate.choices.map((choice, i) => {
    const label = document.createElement('label'), input = document.createElement('input');
    input.type = 'radio'; input.name = 'choice'; input.value = choice; input.required = canApprove;
    input.disabled = !canApprove;
    input.checked = decision?.choice ? decision.choice === choice : i === 0;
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
  const visibleArtifacts = transcript ? [transcript] : candidate.artifacts;
  const pictures = visibleArtifacts.filter(f => /\.(png|jpe?g)$/i.test(f.path));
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
    request(artifactRoute(file), undefined, true)
      .then(async response => {
        const bytes = await response.arrayBuffer();
        if (!figure.isConnected) return;
        const url = URL.createObjectURL(new Blob([bytes], {type:/\.png$/i.test(file.path) ? 'image/png' : 'image/jpeg'}));
        const img = new Image(); img.alt = caption.textContent; img.src = url;
        previewUrls.push(url); figure.prepend(img);
      }).catch(() => { if (figure.isConnected) caption.textContent += ' · 图片加载失败'; });
  }
  $('#artifacts').replaceChildren(...visibleArtifacts.map(file => {
    const button = document.createElement('button'); button.className = 'button';
    button.textContent = file === transcript ? '下载逐字稿 Markdown' : file.path === 'MXStudio.zip' ? '下载完整材料包 ZIP' : file.path;
    const route = artifactRoute(file);
    button.addEventListener('click', () => action(async () => {
      const response = await request(route, undefined, true);
      const url = URL.createObjectURL(await response.blob()), a = document.createElement('a'); a.href = url; a.download = file === transcript ? '课程逐字稿.md' : file.path.split('/').at(-1); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    })); return button;
  }));
  previewSelectedStyle();
}
const activityClock = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});

function updateRunClock() {
  if ($('#run-progress').hidden || !task) return;
  const started = task.events.find(event => event.run_id === task.run_id && ['started','example_started'].includes(event.type));
  const latest = task.events.findLast(event => event.run_id === task.run_id && event.type === 'progress') || started;
  if (!started || !latest) return;
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(started.at)) / 1000));
  const minutes = Math.floor(seconds / 60);
  const elapsed = minutes ? `${minutes} 分 ${seconds % 60} 秒` : `${seconds} 秒`;
  $('#run-timing').textContent = `本步用时 ${elapsed} · 最近活动 ${activityClock.format(new Date(latest.at))}`;
}
setInterval(updateRunClock,1000);

function renderRunProgress() {
  const panel = $('#run-progress');
  panel.hidden = task.status !== 'running';
  if (panel.hidden) return;
  const events = task.events.filter(event => event.run_id === task.run_id && event.type === 'progress').slice(-5);
  $('#run-stage').textContent = `正在执行 · ${stagesFor(task)[task.stage - 1]}`;
  const topic = task.decisions.find(decision => decision.stage === 2)?.choice;
  $('#run-topic').hidden = !topic;
  $('#run-topic').textContent = topic ? `选题 · ${topic}` : '';
  const operation = events.at(-1)?.message || '正在初始化本轮执行';
  if ($('#run-operation').textContent !== operation) $('#run-operation').textContent = operation;
  $('#run-timing').textContent = '';
  updateRunClock();
  const history = $('#run-history');
  history.hidden = events.length <= 1;
  history.replaceChildren(...events.slice(0,-1).reverse().map(event => {
    const item = document.createElement('li');
    const time = document.createElement('time');
    time.dateTime = event.at;
    time.textContent = activityClock.format(new Date(event.at));
    item.append(time, document.createTextNode(event.message));
    return item;
  }));
}

function render() {
  bilibili.sync(demo ? null : task);
  if (demo) { renderDemo(); return; }
  $('#demo-feedback-form').hidden = true;
  $('#demo-toggle').textContent = '查看演示';
  $('#feedback-form').hidden = false;
  if (viewedStage && !task?.decisions.some(d=>d.stage===viewedStage)) viewedStage = null;
  $('#create-form').hidden = !!task; $('#task-panel').hidden = !task; steps();
  if (!task) { showFeedbackDraft(null); return; }
  const stage = viewedStage ?? task.stage;
  const lastDecision = task.decisions.find(d => d.stage === 9);
  const receipt = (task.candidate || task.candidates.find(c => c.candidate_id === lastDecision?.candidate_id))?.draft_receipt;
  $('#draft-receipt').hidden = !receipt;
  if (receipt) $('#draft-detail').textContent = `${receipt.account} · 《${receipt.title}》 · ${new Date(receipt.saved_at).toLocaleString('zh-CN')}。请在同一 Chrome 浏览器的草稿箱中打开并手动发布。`;
  const video = videoStages(), inVideo = video.includes(stage);
  const total = stagesFor(task).length - video.length + 1;
  const mainStage = task.stage > video.at(-1) ? task.stage - video.length + 1 : Math.min(task.stage, 5);
  $('#stage-title').textContent = inVideo ? '视频制作' : stagesFor(task)[stage - 1];
  $('#task-meta').textContent = `${statuses[task.status]} · 第 ${mainStage} / ${total} 步`;
  if (viewedStage) $('#task-meta').textContent = `当前进度 ${mainStage} / ${total}`;
  renderVideoSteps(stage);
  renderRunProgress();
  $('#retry').hidden = false;
  $('#fork').hidden = task.workflow !== workflow;
  $('#cancel').hidden = task.status === 'complete' || task.status === 'cancelled';
  if (task.error) notice(task.error);
  const historical = viewedStage && task.decisions.find(d=>d.stage===viewedStage);
  const visible = historical ? task.candidates.find(c=>c.candidate_id===historical.candidate_id) : task.candidate || (task.status === 'complete' ? task.candidates.find(c => c.candidate_id === lastDecision?.candidate_id) : null);
  const canApprove = !historical && task.status === 'waiting';
  $('#candidate-empty').hidden = !!visible || inVideo || task.status === 'running';
  $('#candidate-empty').textContent = task.status === 'failed' ? '当前步骤未完成，请查看提示后重试。' : '当前步骤暂无结果。';
  if ((visible?.candidate_id || null) !== displayedCandidate || canApprove !== displayedCanApprove || (!visible && !displayedCandidate)) showCandidate(visible, canApprove);
  if (feedbackViews.get(task.task_id) !== stage) {
    feedbackTargets.delete(task.task_id);
    feedbackViews.set(task.task_id, stage);
  }
  const selected = feedbackTargets.get(task.task_id);
  $('#target-stage').replaceChildren(...stagesFor(task).slice(0, task.stage).map((name, i) => new Option(`返回 ${name}`, String(i+1))));
  const defaultTarget = task.workflow === workflow && stage === 8 ? 7 : stage;
  $('#target-stage').value = selected && Number(selected) <= task.stage ? selected : String(defaultTarget);
  showFeedbackDraft(task.task_id, $('#target-stage').value);
  if (inVideo) {
    const formatSelect = $('#motion-format'), selectedFormat = formatSelect.value;
    formatSelect.replaceChildren(...task.formats.map(f=>new Option(({portrait:'竖屏 9:16',portrait_3_4:'竖屏 3:4',landscape:'横屏',square:'方形'})[f],f)));
    if (task.formats.includes(selectedFormat)) formatSelect.value = selectedFormat;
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
      $('#connection').textContent = '实时连接';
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
$('#demo-feedback-form').onsubmit = event => { event.preventDefault(); void action(async () => {
  const message = $('#demo-feedback').value;
  if (!message.trim()) throw Error('请填写修改意见。');
  const previous = pendingDemoRequest();
  const data = previous?.message === message ? previous : {
    message, topic:0, client_request_id:crypto.randomUUID(),
  };
  sessionStorage.setItem(demoPendingKey, JSON.stringify(data));
  const { task: created } = await request('/api/tasks/demo-feedback', data);
  await taskList();
  await selectTask(created.task_id);
  sessionStorage.removeItem(demoPendingKey);
  $('#demo-feedback').value = '';
  if (!task.error) notice('修改意见已发送。');
}); };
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
  const data = new FormData(event.target);
  const taskRequest = $('#request').value;
  if (taskRequest.length > maxTaskRequestLength) throw Error(taskRequestLimitMessage);
  const result = await request('/api/tasks', { request:taskRequest, platforms:data.getAll('platforms'), formats:data.getAll('formats'), provider:'hermes' });
  await selectTask(result.task.task_id); await request(`/api/tasks/${currentId}/start`, {}); await refresh(currentId); await taskList();
}); };
$('#approve-form').onsubmit = event => { event.preventDefault(); void action(async () => {
  const c = task.candidate; if (!c || displayedCandidate !== c.candidate_id) throw Error('请先查看当前候选');
  await request(`/api/tasks/${currentId}/approve`, { candidate_id:c.candidate_id, sha256:c.sha256, choice:new FormData(event.target).get('choice') || '', note:$('#decision-note').value });
  notice(); await refresh(currentId); await taskList();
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
  if (task?.task_id !== currentId || !feedbackDraftKey) throw Error('请先打开任务后再提交修改。');
  const { task_id:id, run_id, revision } = task;
  const key = feedbackDraftKey, draft = feedbackDrafts.get(key);
  const [message, shot, time, motion] = feedbackFields.map(field => $(field).value);
  await request(`/api/tasks/${id}/feedback`, { message, run_id, revision, target_stage:Number($('#target-stage').value),
    shot:shot || null, time_seconds:time === '' ? null : Number(time), motion_revision:motion || null });
  if (feedbackDrafts.get(key) === draft) {
    feedbackDrafts.delete(key);
    if (feedbackDraftKey === key) loadFeedbackDraft(key);
  }
  notice(); await refresh(id); await taskList();
}); };
steps();
const demoEntry = location.pathname.endsWith('/demo.html') || new URLSearchParams(location.search).has('example');
if (demoEntry) enterDemo();
try {
  const session = await request('/api/agent/session');
  bilibili.setConnected(session.bilibili_connected === true);
  const provider = session.providers[0]; $('#provider').textContent = provider.available ? `Hermes · ${provider.version} · ${provider.execution?.transport === 'plugin-runs' ? 'Runs 原生插件' : 'SDK worker'}` : 'Hermes 未安装或不在 PATH 中';
  if (provider.execution) {
    $('#execution-mode').textContent = `${provider.execution.system} · ${provider.execution.label}${provider.execution.transport === 'plugin-runs' ? ' · Runs 原生插件' : ''}`;
    $('#execution-mode').title = provider.execution.hint;
  }
  $('#connection').textContent = '本机已连接';
  await taskList();
  const saved = new URLSearchParams(location.search).get('task') || localStorage.getItem('xixi_live_task');
  if (!demo && saved && [...$('#task-list').options].some(option => option.value === saved)) await selectTask(saved);
} catch (error) { notice(error.message); $('#connection').textContent = '未连接'; }
