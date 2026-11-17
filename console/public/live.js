const $ = selector => document.querySelector(selector);
const stages = ['课程输入','选题','研究与计划','口播稿','视觉风格','视频制作','预览与修改','发布包','发布与沉淀'];
const statuses = { idle:'待启动', running:'Codex 正在执行', waiting:'等待你确认', failed:'需要处理', interrupted:'执行已中断', cancelled:'已停止', complete:'流程已完成' };
const eventNames = { created:'任务已创建', started:'Codex 开始执行', candidate:'结果已返回，等待确认', approved:'当前版本已确认', failed:'执行未完成', interrupted:'执行已中断', cancelled:'执行已停止' };
const tokenFromLink = new URLSearchParams(location.hash.slice(1)).get('token');
if (tokenFromLink) { sessionStorage.setItem('xixi_ui_token', tokenFromLink); history.replaceState(null, '', location.pathname); }
const token = sessionStorage.getItem('xixi_ui_token') || '';
window.addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).has('token')) location.reload();
});
let task = null, currentId = null, stream = null, pending = false, lastEvent = 0, motionTask = null, displayedCandidate = null, refreshTimer, renderedStage = null;
function notice(message = '') { $('#notice').textContent = message; }
async function request(route, data, raw = false) {
  const response = await fetch(route, { method: data === undefined ? 'GET' : 'POST', headers: { 'X-Workbench-Token': token, ...(data === undefined ? {} : { 'Content-Type':'application/json' }) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  if (!response.ok) { const error = await response.json(); throw Error(error.error || '连接失败'); }
  return raw ? response : response.json();
}
async function action(fn) {
  if (pending) return; pending = true;
  document.querySelectorAll('button').forEach(b => b.disabled = true);
  try { notice(); await fn(); } catch (error) { notice(error.message); }
  finally { pending = false; document.querySelectorAll('button').forEach(b => b.disabled = false); }
}
function steps() {
  $('#steps').replaceChildren(...stages.map((name, index) => {
    const button = document.createElement('button'); button.type = 'button';
    const done = task?.decisions.some(d => d.stage === index + 1);
    button.className = `live-step ${done ? 'done' : ''} ${task?.stage === index + 1 ? 'active' : ''}`;
    const number = document.createElement('span'); number.textContent = done ? '✓' : String(index + 1).padStart(2,'0');
    button.append(number, document.createTextNode(name));
    button.addEventListener('click', () => {
      const decision = task?.decisions.find(d => d.stage === index + 1);
      const candidate = decision && task.candidates.find(c => c.candidate_id === decision.candidate_id);
      if (candidate) showCandidate(candidate, false); else if (task?.candidate?.stage === index + 1) showCandidate(task.candidate, true);
    }); return button;
  }));
}
async function taskList() {
  const { tasks } = await request('/api/tasks');
  $('#task-list').replaceChildren(new Option('选择任务', ''), ...tasks.sort((a,b) => b.updated_at.localeCompare(a.updated_at)).map(t => new Option(`${t.request.slice(0,26)} · ${statuses[t.status]}`, t.task_id)));
  $('#task-list').value = currentId || '';
}
function showCandidate(candidate, canApprove) {
  displayedCandidate = candidate?.candidate_id || null;
  $('#candidate-panel').hidden = !candidate;
  if (!candidate) return;
  $('#candidate-summary').textContent = candidate.summary;
  $('#candidate-content').textContent = candidate.content;
  $('#candidate-version').textContent = `v${candidate.revision} · ${candidate.sha256.slice(0,10)}`;
  $('#approve-form').hidden = !canApprove;
  $('#decision-note').value = '';
  $('#choices').replaceChildren(...candidate.choices.map((choice, i) => {
    const label = document.createElement('label'), input = document.createElement('input');
    input.type = 'radio'; input.name = 'choice'; input.value = choice; input.required = true; input.checked = i === 0;
    label.append(input, document.createTextNode(choice)); return label;
  }));
  $('#artifacts').replaceChildren(...candidate.artifacts.map(file => {
    const button = document.createElement('button'); button.className = 'button'; button.textContent = file.path;
    const owner = task.task_id;
    button.addEventListener('click', () => action(async () => {
      const response = await request(`/api/tasks/${owner}/artifacts/${candidate.candidate_id}/${file.sha256}`, undefined, true);
      const url = URL.createObjectURL(await response.blob()), a = document.createElement('a'); a.href = url; a.download = file.path.split('/').at(-1); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    })); return button;
  }));
}
function render() {
  $('#create-form').hidden = !!task; $('#task-panel').hidden = !task; steps();
  if (!task) return;
  const taskOption = [...$('#task-list').options].find(option => option.value === task.task_id);
  if (taskOption) taskOption.textContent = `${task.request.slice(0,26)} · ${statuses[task.status]}`;
  $('#stage-title').textContent = stages[task.stage - 1];
  $('#task-meta').textContent = `${statuses[task.status]} · 第 ${task.stage} / 9 步 · v${task.revision}`;
  $('#retry').hidden = !['failed','interrupted','cancelled','idle'].includes(task.status);
  $('#cancel').hidden = task.status === 'complete' || task.status === 'cancelled';
  if (task.error) notice(task.error);
  if (task.candidate?.candidate_id !== displayedCandidate) showCandidate(task.candidate, task.status === 'waiting');
  if (!task.candidate) $('#approve-form').hidden = true;
  const selected = renderedStage === task.stage ? $('#target-stage').value : '';
  renderedStage = task.stage;
  $('#target-stage').replaceChildren(...stages.slice(0, task.stage).map((name, i) => new Option(`返回 ${i+1} · ${name}`, String(i+1))));
  $('#target-stage').value = selected && Number(selected) <= task.stage ? selected : String(task.stage);
  $('#activity').replaceChildren(...task.events.filter(event => {
    if (event.type !== 'progress') return true;
    try { return !['candidate','blocked'].includes(JSON.parse(event.message).kind); } catch { return true; }
  }).slice(-30).map(event => {
    const row = document.createElement('div'); row.className = 'live-event';
    const time = document.createElement('time'); time.textContent = new Date(event.at).toLocaleTimeString('zh-CN', { hour12: false });
    const message = document.createElement('span'); message.textContent = event.message || eventNames[event.type] || event.type;
    row.append(time, message); return row;
  }));
  $('#activity').scrollTop = $('#activity').scrollHeight;
  $('#motion-panel').hidden = task.stage < 5;
  if (task.stage >= 5 && motionTask !== task.task_id) {
    motionTask = task.task_id;
    const id = task.task_id;
    request(`/api/tasks/${id}/motion`, {}).then(result => {
      if (currentId === id) $('#motion-frame').src = result.url;
    }).catch(error => { if (currentId === id) { $('#motion-error').textContent = error.message; motionTask = null; } });
  }
}
async function refresh(id) {
  const result = await request(`/api/tasks/${id}`);
  if (currentId !== id) return;
  task = result.task; render();
}
async function connectEvents(id, controller) {
  while (!controller.signal.aborted) {
    try {
      const response = await fetch(`/api/tasks/${id}/events?after=${lastEvent}`, { headers: { 'X-Workbench-Token':token }, signal:controller.signal });
      if (!response.ok) throw Error('连接中断');
      $('#connection').textContent = '实时连接';
      const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '';
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream:true });
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0,end); buffer = buffer.slice(end+2);
          const data = block.split('\n').find(line => line.startsWith('data: '));
          if (!data) continue;
          const event = JSON.parse(data.slice(6)); lastEvent = event.event_id;
          clearTimeout(refreshTimer); refreshTimer = setTimeout(() => refresh(id).catch(error => notice(error.message)), 80);
        }
      }
    } catch (error) { if (controller.signal.aborted) return; }
    if (controller.signal.aborted) return;
    $('#connection').textContent = '正在重连';
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
}
async function selectTask(id) {
  stream?.abort(); clearTimeout(refreshTimer); currentId = id; lastEvent = 0; displayedCandidate = null; motionTask = null;
  $('#motion-frame').removeAttribute('src'); $('#motion-error').textContent = ''; $('#target-stage').value = ''; notice();
  localStorage.setItem('xixi_live_task', id || '');
  if (!id) { task = null; render(); return; }
  await refresh(id); lastEvent = task.events.at(-1)?.event_id || 0;
  stream = new AbortController(); void connectEvents(id, stream);
  $('#task-list').value = id;
}
$('#new-task').onclick = () => action(() => selectTask(null));
$('#task-list').onchange = event => action(() => selectTask(event.target.value || null));
$('#create-form').onsubmit = event => { event.preventDefault(); void action(async () => {
  const data = new FormData(event.target);
  const result = await request('/api/tasks', { request:$('#request').value, platforms:data.getAll('platforms'), formats:data.getAll('formats'), provider:'codex' });
  await selectTask(result.task.task_id); await request(`/api/tasks/${currentId}/start`, {}); await refresh(currentId); await taskList();
}); };
$('#approve-form').onsubmit = event => { event.preventDefault(); void action(async () => {
  const c = task.candidate; if (!c || displayedCandidate !== c.candidate_id) throw Error('请先查看当前候选');
  await request(`/api/tasks/${currentId}/approve`, { candidate_id:c.candidate_id, sha256:c.sha256, choice:new FormData(event.target).get('choice') || '', note:$('#decision-note').value });
  notice(); await refresh(currentId); await taskList();
}); };
$('#retry').onclick = () => action(async () => { await request(`/api/tasks/${currentId}/start`, {}); await refresh(currentId); });
$('#cancel').onclick = () => action(async () => { await request(`/api/tasks/${currentId}/cancel`, {}); await refresh(currentId); });
$('#feedback-form').onsubmit = event => { event.preventDefault(); void action(async () => {
  await request(`/api/tasks/${currentId}/feedback`, { message:$('#feedback').value, run_id:task.run_id, revision:task.revision, target_stage:Number($('#target-stage').value), shot:$('#shot').value || null, time_seconds:$('#time').value === '' ? null : Number($('#time').value), motion_revision:$('#motion-revision').value || null });
  $('#feedback').value = ''; notice(); await refresh(currentId); await taskList();
}); };
steps();
try {
  const session = await request('/api/agent/session');
  const provider = session.providers[0]; $('#provider').textContent = provider.available ? `Codex · ${provider.version}` : 'Codex 未安装或不在 PATH 中';
  if (provider.execution) {
    $('#execution-mode').textContent = `${provider.execution.system} · ${provider.execution.label}`;
    $('#execution-mode').title = provider.execution.hint;
  }
  $('#connection').textContent = '本机已连接';
  await taskList();
  const saved = localStorage.getItem('xixi_live_task');
  if (saved && [...$('#task-list').options].some(option => option.value === saved)) await selectTask(saved);
} catch (error) { notice(error.message); $('#connection').textContent = '未连接'; }
