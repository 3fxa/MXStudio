import { courseTranscriptPath, maxTaskRequestLength, stagesFor, taskRequestLimitMessage, workflow } from './production-workflow.mjs';
import { recoverPlanFeedback } from './legacy-feedback.mjs';
import { demoCandidates, demoStyles } from './demo-data.mjs';
import { bindBilibiliLogin } from './bilibili-login.mjs';
import { bindModelSettings } from './agent-model-settings.mjs';
import { marked } from './third-party/marked/marked.esm.js';
import DOMPurify from './third-party/dompurify/purify.es.mjs';
import './motion/scene/core.js';
const $ = selector => document.querySelector(selector);
const statuses = { idle:'待启动', running:'处理中', waiting:'等待你确认', failed:'需要处理', interrupted:'执行已中断', cancelled:'已停止', complete:'流程已完成' };
const courseLinkPattern = /https?:\/\/\S/i;
const agentLogos = { hermes:'third-party/hermes-agent/logo.png', codex:'third-party/openai-codex/logo.png' };
let activeAgent;
function showAgentConnection(state = activeAgent?.available ? 'ready' : 'offline') {
  const { id, name } = activeAgent || {};
  const brand = id === 'hermes' || /\bhermes\b/i.test(name) ? 'hermes'
    : id === 'codex' || /\bcodex\b/i.test(name) ? 'codex' : 'agent';
  const label = { hermes:'Hermes', codex:'Codex', agent:name || 'Agent' }[brand];
  const status = { ready:'可用', offline:'未连接', reconnecting:'正在重连' }[state];
  const indicator = $('#connection');
  indicator.dataset.agent = brand;
  indicator.dataset.state = state;
  indicator.title = `${label} · ${status}`;
  const trigger = $('#agent-settings-trigger');
  trigger.disabled = !activeAgent?.available;
  trigger.setAttribute('aria-label', `${label} 模型设置`);
  $('#agent-executor-trigger').setAttribute('aria-label', `选择执行器，当前 ${label}`);
  const mark = indicator.querySelector('.agent-mark'), agentName = indicator.querySelector('.agent-name');
  const logo = indicator.querySelector('.agent-logo');
  const asset = agentLogos[brand];
  mark.hidden = agentName.hidden = Boolean(asset);
  mark.textContent = 'A';
  agentName.textContent = label;
  logo.hidden = !asset;
  if (asset && logo.getAttribute('src') !== asset) logo.src = asset;
  indicator.querySelector('.agent-status').textContent = `${label} ${status}`;
}
const tokenFromLink = new URLSearchParams(location.hash.slice(1)).get('token');
if (tokenFromLink) { localStorage.setItem('xixi_ui_token', tokenFromLink); sessionStorage.removeItem('xixi_ui_token'); history.replaceState(null, '', location.pathname + location.search); }
const token = localStorage.getItem('xixi_ui_token') || sessionStorage.getItem('xixi_ui_token') || '';
window.addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).has('token')) location.reload();
});
let task = null, currentId = null, stream = null, pending = false, lastEvent = 0, motionTask = null, displayedCandidate = null, displayedCanApprove = false, refreshTimer, refreshError;
const pageParams = new URLSearchParams(location.search);
let activeExecutor = pageParams.get('executor') || (pageParams.has('task') ? '' : localStorage.getItem('xixi_executor')) || '';
let switchedDraft;
try { switchedDraft = JSON.parse(sessionStorage.getItem('xixi_executor_draft') || 'null'); } catch {}
sessionStorage.removeItem('xixi_executor_draft');
const feedbackDrafts = new Map(switchedDraft?.feedback || []);
if (switchedDraft) $('#request').value = switchedDraft.request || '';
let feedbackDraftKey = null;
function loadFeedbackDraft(key) {
  feedbackDraftKey = key;
  $('#feedback').value = feedbackDrafts.get(key) || '';
}
function showFeedbackDraft(taskId, stage) {
  const key = taskId && stage ? taskId + '/' + stage : null;
  if (key !== feedbackDraftKey) loadFeedbackDraft(key);
}
function feedbackStage(stage = viewedStage ?? task.stage) {
  return task.workflow === workflow && stage === 8 ? 7 : stage;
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
  return { 'X-Workbench-Token':token, ...(activeExecutor ? {'X-Workbench-Executor':activeExecutor} : {}) };
}
async function request(route, data, raw = false) {
  const response = await fetch(route, { method: data === undefined ? 'GET' : 'POST', headers: { ...workbenchHeaders(), ...(data === undefined ? {} : { 'Content-Type':'application/json' }) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  if (!response.ok) { const error = await response.json(); throw Error(error.error || '连接失败'); }
  return raw ? response : response.json();
}
function showExecutors(executors) {
  const panel = $('#agent-executors');
  const trigger = $('#agent-executor-trigger');
  trigger.disabled = !executors.length;
  panel.replaceChildren(...executors.map(({id, name}) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.setAttribute('aria-pressed', String(id === activeExecutor));
    button.onclick = () => {
      if (id === activeExecutor) { panel.hidePopover(); return; }
      sessionStorage.setItem('xixi_executor_draft', JSON.stringify({ request:$('#request').value, feedback:[...feedbackDrafts] }));
      const url = new URL(location.href);
      url.searchParams.set('executor', id);
      url.searchParams.delete('task');
      location.assign(url);
    };
    return button;
  }));
  panel.addEventListener('toggle', event => trigger.setAttribute('aria-expanded', String(event.newState === 'open')));
}
function taskPreferenceKey() { return activeExecutor ? `xixi_live_task_${activeExecutor}` : 'xixi_live_task'; }
function savedTask() { return localStorage.getItem(taskPreferenceKey()) ?? localStorage.getItem('xixi_live_task'); }
const modelSettings = bindModelSettings(request);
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
  if (task && task.workflow !== workflow) return [5, 6, 7];
  return task && !demo && (task.stage === 5 || task.decisions.some(decision => decision.stage === 5)) ? [5, 6, 7, 8] : [6, 7, 8];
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
    const name = group[0] === 9 && showsPublishingMaterials() ? '发布材料' : names[group[0] - 1];
    button.append(number, document.createTextNode(group.length > 1 ? '视频制作' : name));
    button.addEventListener('click', () => showStage(target));
    return button;
  }));
}
function renderVideoWorkspace(inVideo, candidate) {
  $('#video-workspace').hidden = !inVideo;
  $('#video-side').hidden = !inVideo || !candidate?.choices.length;
  const candidateParent = inVideo ? $('#video-side') : $('#candidate-home');
  if ($('#candidate-panel').parentElement !== candidateParent) candidateParent.append($('#candidate-panel'));
}
function taskOptionLabel(task) {
  const name = courseNameFor(task) || (courseLinkPattern.test(task.request) ? '课程链接' : task.request.slice(0, 26));
  return `${task.provenance?.kind === 'fork' ? '分叉 · ' : ''}${name} · ${statuses[task.status]}`;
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

function courseReading(markdown) {
  const titleLine = markdown.match(/^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?(?:课程名称|课程标题|课程名|视频标题|标题)(?:\*\*)?[ \t]*[：:][ \t]*(?:\*\*)?[ \t]*(.+)$/m);
  const title = titleLine?.[1].trim().replace(/^\*\*(.+)\*\*$/, '$1') || '';
  const body = (titleLine ? markdown.replace(titleLine[0], '') : markdown).trim();
  const outline = body.match(/^(?:#{1,6}[ \t]+)?(?:\*\*)?课程(?:大纲|结构)(?:\*\*)?[ \t]*[：:]?(?:\*\*)?[ \t]*$/m);
  const excerpt = outline ? body.slice(outline.index + outline[0].length).trimStart() : body.replace(
    /^(?:\*\*)?(?:课程来源|来源|字幕(?:数据)?|总时长)(?:\*\*)?[ \t]*[：:][^\r\n]*(?:\r?\n|$)/gm, '',
  );
  const notes = excerpt.search(/^(?:#{1,6}[ \t]+|(?:\*\*)?)(?:课程来源(?:与制作要求)?|资料缺口|待确认规格|制作要求|来源|备注)(?:\*\*)?[ \t]*(?:[：:]|$)/m);
  return {title, outline:(notes < 0 ? excerpt : excerpt.slice(0, notes)).trim()};
}

function courseNameFor(task) {
  const approvedCourse = task.decisions?.find(decision => decision.stage === 1)?.candidate_id;
  const course = task.candidates?.find(candidate => candidate.candidate_id === approvedCourse)
    ?? (task.candidate?.stage === 1 ? task.candidate : task.candidates?.findLast(candidate => candidate.stage === 1));
  const name = course ? courseReading(course.content).title : '';
  return courseLinkPattern.test(name) ? '' : name;
}

function showCourseTranscript(isCourse, loadTranscript) {
  const section = $('#course-transcript');
  const body = $('#course-transcript-body');
  section.hidden = !isCourse;
  body.replaceChildren();
  if (!isCourse) return;

  const article = document.createElement('article');
  article.className = 'candidate-markdown transcript-text';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = loadTranscript ? '正在载入逐字稿…' : '暂无逐字稿';
  article.append(status);
  body.append(article);
  if (!loadTranscript) return;
  loadTranscript().then(async response => {
    const markdown = (await response.text()).replace(
      /^\uFEFF?(?:#[ \t]+[^\r\n]+\r?\n(?:[ \t]*\r?\n)*)?(?:\*\*(?:课程来源|来源|字幕(?:数据)?|(?:总)?时长|讲者)\*\*[：:][^\r\n]*\r?\n)+(?:[ \t]*\r?\n)*---[ \t]*(?:\r?\n)+/,
      '',
    );
    if (article.isConnected) renderMarkdown(article, markdown);
  }).catch(() => {
    if (article.isConnected) status.textContent = '逐字稿暂时无法显示，请刷新页面重试。';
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

function publicationRow(label, value, actionLabel) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'publication-row';
  row.setAttribute('aria-label', `${actionLabel}${label}`);
  const title = document.createElement('strong');
  title.textContent = label;
  const text = document.createElement('span');
  text.className = 'publication-value';
  text.textContent = value;
  const labelAction = document.createElement('span');
  labelAction.className = 'publication-action';
  labelAction.textContent = actionLabel;
  row.append(title, text, labelAction);
  return {row, text, labelAction};
}

function copyPublicationRow(label, value, status, scroll = false) {
  const {row, text, labelAction} = publicationRow(label, value, '复制');
  text.id = `publication-value-${label}`;
  text.classList.toggle('publication-text', scroll);
  row.setAttribute('aria-describedby', text.id);
  let resetLabel;
  row.onclick = async () => {
    try {
      await navigator.clipboard.writeText(value);
      if (!row.isConnected) return;
      labelAction.textContent = '已复制';
      status.textContent = `已复制${label}`;
      clearTimeout(resetLabel);
      resetLabel = setTimeout(() => { labelAction.textContent = '复制'; }, 1800);
    } catch {
      if (!row.isConnected) return;
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(text);
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = `已选中${label}，请按复制快捷键。`;
    }
  };
  return row;
}

function renderPublishingMaterials(candidate) {
  const panel = $('#publishing-materials');
  const {task_id:id} = task;
  const {candidate_id:candidateId} = candidate;
  const status = document.createElement('p');
  status.className = 'publication-status';
  status.setAttribute('role', 'status');
  status.textContent = '正在载入发布材料…';
  panel.replaceChildren(status);

  request(`/api/tasks/${id}/publishing-materials/${candidateId}`).then(materials => {
    if (status.parentElement !== panel) return;
    const {title, content, raw_copy:rawCopy, cover, video} = materials;
    const copyCard = document.createElement('div');
    copyCard.className = 'publication-copy';
    if (title) copyCard.append(copyPublicationRow('标题', title, status));
    if (content) copyCard.append(copyPublicationRow('正文', content, status, true));
    if ((!title || !content) && rawCopy) copyCard.append(copyPublicationRow('文案原文', rawCopy, status, true));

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

function showCandidate(candidate, canApprove) {
  previewUrls.forEach(url => URL.revokeObjectURL(url));
  previewUrls = [];
  $('#keyframes').replaceChildren();
  $('#artifacts').replaceChildren();
  $('#publishing-materials').replaceChildren();
  displayedCandidate = candidate?.candidate_id || null;
  displayedCanApprove = canApprove;
  $('#candidate-panel').hidden = !candidate;
  const isCourse = candidate?.stage === 1;
  const reading = isCourse ? courseReading(candidate.content) : null;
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
  const isTopic = candidate.stage === 2;
  const manualPublication = candidate.stage === 9 && showsPublishingMaterials();
  $('#publishing-materials').hidden = !manualPublication;
  if (manualPublication) renderPublishingMaterials(candidate);
  const researchPlan = candidate.stage === 3 && candidate.artifacts.find(file => file.path === 'research-plan.md');
  const summary = $('#candidate-summary');
  summary.hidden = isTopic;
  summary.textContent = isCourse ? '课程大纲' : isTopic ? '选题' : researchPlan ? '研究计划' : candidate.summary;
  const topicDetails = isTopic && Array.isArray(candidate.choice_details)
    && candidate.choice_details.length === candidate.choices.length ? candidate.choice_details : null;
  $('#candidate-reading').hidden = Boolean(topicDetails) || manualPublication;
  const content = $('#candidate-content');
  if (topicDetails || manualPublication) {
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
    renderMarkdown(content, reading ? reading.outline || '暂无课程大纲' : candidate.content);
  }
  const selectedChoice = demo ? demoChoices.get(candidate.stage) : task.decisions.find(d => d.candidate_id === candidate.candidate_id)?.choice;
  $('#approve-form').hidden = !canApprove && !candidate.choices.length;
  $('#approve-controls').hidden = !canApprove;
  $('#approve-button').textContent = candidate.stage <= 4 ? '下一步' : task.workflow === workflow ? ({
    5:'确认风格，生成关键帧', 6:task.video_flow === 'mx-studio-short-preview' ? '确认短段，制作视频' : '确认关键帧，制作视频', 7:'进入整片预览', 8:showsPublishingMaterials() ? '确认预览，生成发布材料' : '确认预览，生成材料包', 9:'确认收件，完成任务'
  })[candidate.stage] : candidate.draft_receipt ? '完成草稿交接' : '确认并继续';
  $('#choices').classList.toggle('topic-choices', Boolean(topicDetails));
  $('#choices').replaceChildren(...candidate.choices.map((choice, i) => {
    const label = document.createElement('label'), input = document.createElement('input');
    input.type = 'radio'; input.name = 'choice'; input.value = choice; input.required = canApprove;
    input.disabled = !canApprove;
    input.checked = selectedChoice ? selectedChoice === choice : i === 0;
    if (topicDetails) {
      const row = document.createElement('div');
      row.className = 'topic-card';
      const title = document.createElement('strong');
      title.id = `topic-title-${i}`;
      title.className = 'topic-card-title';
      title.textContent = choice;
      const detail = document.createElement('span');
      detail.id = `topic-detail-${i}`;
      detail.className = 'topic-card-detail';
      const fullText = topicDetails[i].trim().replace(/^(?:知识点(?:说明)?|说明)\s*[：:]\s*/, '');
      const preview = topicPreview(fullText);
      detail.textContent = preview;
      input.setAttribute('aria-labelledby', title.id);
      input.setAttribute('aria-describedby', detail.id);
      label.append(input, title, detail);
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
  const packageStage = task.workflow === workflow ? 9 : 8;
  const downloads = candidate.stage === packageStage && (!manualPublication || task.platforms.length > 1)
    ? candidate.artifacts.filter(file => /\.zip$/i.test(file.path) || (!manualPublication && /\.mp4$/i.test(file.path)))
    : [];
  $('#artifacts').replaceChildren(...downloads.map(file => {
    const button = document.createElement('button'); button.className = 'button';
    button.textContent = file.path === 'MXStudio.zip' ? '下载完整材料包 ZIP' : file.path;
    button.addEventListener('click', () => action(() => downloadArtifact(file, loadArtifact)));
    return button;
  }));
  previewSelectedStyle();
}
function runOperation(task) {
  if (task.stage === 1 || task.stage === 2) {
    const progress = task.events.filter(event => event.run_id === task.run_id && event.type === 'progress');
    if (task.stage === 1) {
      const acquired = /^已取得 (?:B 站 AI 字幕|B 站字幕|课程字幕|公开字幕)/;
      const subtitle = progress.findLast(event => acquired.test(event.message))?.message.match(acquired)?.[0];
      if (subtitle) return subtitle + '，正在整理课程大纲和逐字稿';
      const preparing = progress.findLast(event => /^(?:正在获取课程字幕|正在准备(?:模型输入|课程资料|已提供的课程资料)|正在请求模型|正在接收模型输出|模型正在输出)/.test(event.message));
      if (preparing?.message === '正在获取课程字幕') return preparing.message;
      return '正在整理课程大纲和逐字稿';
    }
    const review = progress.findLast(event => /^(?:正在盲审|\d+ 个标题需要修改)/.test(event.message));
    return review ? '正在检查和完善选题' : '正在生成选题';
  }
  if (task.stage === 3) return '正在整理研究计划';
  if (task.stage === 4) return '正在撰写口播稿';
  if (task.stage === 9 && showsPublishingMaterials()) return '正在准备发布材料';
  return '正在处理' + stagesFor(task)[task.stage - 1];
}

function renderRunProgress(stage, reviewing) {
  const panel = $('#run-progress');
  const running = !demo && task?.status === 'running';
  const needsLogin = !demo && task?.stage === 1 && task?.error_code === 'bilibili_login_required' && task.status === 'failed';
  const interrupted = !demo && stage === task?.stage && ['interrupted', 'cancelled'].includes(task.status);
  panel.classList.toggle('review-progress', reviewing);
  panel.hidden = !running && !needsLogin && !interrupted;
  if (panel.hidden) return;
  const status = $('#run-operation');
  status.hidden = needsLogin;
  const message = running ? runOperation(task) : interrupted ? statuses[task.status] + '。提交修改意见后继续。' : '';
  if (status.textContent !== message) status.textContent = message;
}

function renderStageReview(stage, reviewing) {
  const courseView = stage === 1;
  const showCourseSource = courseView && reviewing;
  const source = $('#course-source');
  $('#create-form').hidden = !courseView || Boolean(task);
  source.hidden = !showCourseSource;
  $('#start-course').disabled = pending || Boolean(task);
  if (showCourseSource) {
    const hasLink = courseLinkPattern.test(task.request);
    const name = courseNameFor(task);
    source.hidden = hasLink && !name;
    $('#course-text').hidden = hasLink;
    const sourceText = $('#course-text-body');
    if (sourceText.textContent !== (hasLink ? '' : task.request)) {
      $('#course-text').open = false;
      sourceText.textContent = hasLink ? '' : task.request;
    }
    $('#course-name').textContent = name;
    $('#course-name').hidden = !name;
  }
  $('#review-footer').hidden = !task;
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
  renderRunProgress(stage, reviewing);
  const progressPanel = $('#run-progress');
  if (reviewing) {
    const noticeAnchor = progressPanel.hidden ? $('#course-source') : progressPanel;
    if (noticeAnchor.nextElementSibling !== message) noticeAnchor.after(message);
  } else if ($('#stage-view').firstElementChild !== message) $('#stage-view').prepend(message);
  const stageError = $('#stage-error');
  const error = stage === task?.stage && task.error_code !== 'bilibili_login_required' ? task.error : '';
  stageError.hidden = !error;
  stageError.textContent = /^三轮独立盲审后仍有标题未通过/.test(error || '')
    ? '选题暂未通过检查。可以在下方补充要求后重新生成。'
    : error || '';
  $('#stage-workspace').hidden = !task;
  renderStageReview(stage, reviewing);
  steps();
  renderVideoWorkspace(inVideo, visible);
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
  $('#candidate-empty').hidden = Boolean(visible) || inVideo || courseView || !progressPanel.hidden || Boolean(error);
  $('#candidate-empty').textContent = '这个步骤还没有结果。';
  if ((visible?.candidate_id || null) !== displayedCandidate || canApprove !== displayedCanApprove || (!visible && !displayedCandidate)) showCandidate(visible, canApprove);
  showFeedbackDraft(task.task_id, feedbackStage(stage));
  if (inVideo) {
    const format = task.formats[0];
    if (demo) {
      showDemoMotion(stage, format);
      return;
    }
    const early = task.workflow === workflow && [5, 6].includes(stage);
    const approvedProduction = task.candidates.find(candidate => candidate.candidate_id === task.decisions.find(decision => decision.stage === 7)?.candidate_id);
    const sampleRun = stage === 6 && task.video_flow === 'mx-studio-short-preview'
      ? (task.stage === 6 ? task.run_id : visible?.preview_run) : null;
    const run = sampleRun || (early ? `draft-${stage}` : task.workflow !== workflow ? 'legacy' : task.stage === 7 ? task.run_id : approvedProduction?.preview_run);
    const key = [task.task_id,run,format].join('/');
    if (motionTask !== key) {
      motionTask = key;
      $('#motion-frame').removeAttribute('src');
      $('#motion-error').textContent = '';
      request(`/api/tasks/${task.task_id}/motion`, {format, ...(early ? {view_stage:stage} : {})}).then(result=>{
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
  task = result.task;
  const option = [...$('#task-list').options].find(option => option.value === id);
  if (option) option.textContent = taskOptionLabel(task);
  render();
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
      showAgentConnection();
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
    showAgentConnection('reconnecting');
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
  localStorage.setItem(taskPreferenceKey(), id || '');
  const url = new URL(location.href);
  if (url.searchParams.has('task')) {
    if (id) url.searchParams.set('task', id);
    else url.searchParams.delete('task');
    history.replaceState(null, '', url);
  }
  if (!id) { task = null; render(); resetStageScroll(); return; }
  await refresh(id);
  resetStageScroll();
  stream = new AbortController(); void connectEvents(id, stream);
  $('#task-list').value = id;
}
$('#choices').onchange = () => previewSelectedStyle();
$('#motion-frame').onload = () => { motionRateSaving = false; previewSelectedStyle(); };
window.addEventListener('message', event => {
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
  const session = await request(requestedTask ? `/api/agent/session?task=${encodeURIComponent(requestedTask)}` : '/api/agent/session');
  activeExecutor = session.executor || '';
  if (activeExecutor) localStorage.setItem('xixi_executor', activeExecutor);
  bilibili.setConnected(session.bilibili_connected === true);
  activeAgent = session.providers[0];
  showAgentConnection();
  showExecutors(session.executors || []);
  if (activeAgent?.available) void modelSettings.load();
  await taskList();
  const saved = requestedTask || savedTask();
  if (!demo && saved && [...$('#task-list').options].some(option => option.value === saved)) await selectTask(saved);
  else if (!demo && !activeAgent?.available) notice(activeAgent?.error || '无法开始创作，请检查 Agent 是否已启动。');
  window.addEventListener('focus', () => { if (!demo && !pending) void taskList().catch(() => {}); });
} catch (error) { notice(error.message); showAgentConnection('offline'); }
