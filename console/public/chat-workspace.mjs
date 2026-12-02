// A task-scoped draft and Hermes conversation. The server keeps the thread and
// revision history; the browser only holds the current view and unsaved input.
export function createChatWorkspace({ token, onError }) {
  const $ = selector => document.querySelector(selector);
  const editor = $('#workspace-text'), messages = $('#chat-messages');
  let id = null, version = 0, saved = '', running = false, loading = false;
  let generation = 0, timer, stream, savePromise;

  function controls() {
    editor.disabled = loading || running;
    $('#workspace-save').disabled = loading || running || editor.value === saved;
    $('#workspace-undo').disabled = loading || running;
    $('#workspace-insert').disabled = loading || running;
    $('#workspace-use').disabled = loading || running;
    $('#chat-send').disabled = loading || running;
    $('#chat-input').disabled = loading || running;
    $('#chat-status').textContent = loading ? '正在连接' : running ? 'Hermes 正在处理…' : '可继续对话';
  }
  async function api(path, data) {
    const response = await fetch(`/api/tasks/${encodeURIComponent(id)}${path}`, {
      method:data === undefined ? 'GET' : 'POST',
      headers:{ 'X-Workbench-Token':token, ...(data === undefined ? {} : {'Content-Type':'application/json'}) },
      ...(data === undefined ? {} : {body:JSON.stringify(data)}),
    });
    if (!response.ok) {
      let detail; try { detail = await response.json(); } catch {}
      throw Error(detail?.error || `操作失败（${response.status}）`);
    }
    return response.json();
  }
  function workspace(value) {
    version = value.version;
    saved = value.content || '';
    editor.value = saved;
    $('#workspace-status').textContent = '已保存';
    controls();
  }
  function showMessages(items) {
    messages.replaceChildren();
    for (const item of items || []) {
      if (!['user', 'assistant'].includes(item.role)) continue;
      const row = document.createElement('div');
      row.className = `chat-message ${item.role}`;
      const who = document.createElement('b'); who.textContent = item.role === 'user' ? '你' : 'Hermes';
      const body = document.createElement('div'); body.textContent = item.content || '';
      row.append(who, body); messages.append(row);
    }
    messages.scrollTop = messages.scrollHeight;
  }
  async function save() {
    clearTimeout(timer);
    if (!id || running || loading || editor.value === saved) return;
    if (savePromise) { await savePromise; return save(); }
    const oldId = id, content = editor.value;
    $('#workspace-status').textContent = '正在保存…';
    savePromise = api('/workspace', {content, version}).then(result => {
      if (id !== oldId) return;
      version = result.workspace.version;
      saved = result.workspace.content || '';
      $('#workspace-status').textContent = editor.value === saved ? '已保存' : '有未保存的修改';
      controls();
    });
    try { await savePromise; } finally { savePromise = null; }
    if (id === oldId && editor.value !== saved) await save();
  }
  async function poll(myGeneration) {
    while (generation === myGeneration && id && running) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      if (generation !== myGeneration || !id) return;
      try {
        const state = await api('/chat');
        if (generation !== myGeneration) return;
        showMessages(state.messages);
        running = state.running;
        if (!running) workspace(state.workspace);
        controls();
      } catch (error) { $('#chat-status').textContent = `正在重连：${error.message}`; }
    }
  }
  async function open(taskId) {
    generation++; stream?.abort(); clearTimeout(timer);
    id = taskId; version = 0; saved = ''; running = false; loading = !!id;
    editor.value = ''; $('#chat-input').value = ''; messages.replaceChildren();
    $('#codex-workspace').hidden = !id;
    if (!id) return;
    const myGeneration = generation;
    controls(); $('#workspace-status').textContent = '正在加载…';
    try {
      const state = await api('/chat');
      if (myGeneration !== generation) return;
      workspace(state.workspace); showMessages(state.messages); running = state.running;
      loading = false; controls();
      if (running) void poll(myGeneration);
    } catch (error) {
      if (myGeneration !== generation) return;
      loading = true; controls(); $('#workspace-status').textContent = '加载失败'; onError(error.message);
    }
  }
  editor.addEventListener('input', () => {
    $('#workspace-status').textContent = editor.value === saved ? '已保存' : '有未保存的修改';
    controls(); clearTimeout(timer);
    timer = setTimeout(() => save().catch(error => { $('#workspace-status').textContent = '保存失败'; onError(error.message); }), 700);
  });
  $('#workspace-save').addEventListener('click', () => save().catch(error => onError(error.message)));
  $('#workspace-undo').addEventListener('click', async () => {
    try {
      await save();
      const result = await api('/workspace/undo', {version});
      workspace(result.workspace);
    } catch (error) { onError(error.message); }
  });
  $('#chat-form').addEventListener('submit', async event => {
    event.preventDefault();
    const input = $('#chat-input'), message = input.value.trim();
    if (!message || !id || running || loading) return;
    const myGeneration = generation, taskId = id;
    try {
      // Freeze editing before the final save, so the model sees exactly what is shown.
      editor.disabled = true; input.disabled = true; $('#chat-send').disabled = true;
      await save();
      if (generation !== myGeneration) return;
      running = true; controls();
      const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/chat`, {
        method:'POST', headers:{'X-Workbench-Token':token, 'Content-Type':'application/json'},
        body:JSON.stringify({message, version}), signal:(stream = new AbortController()).signal,
      });
      if (!response.ok) {
        let detail; try { detail = await response.json(); } catch {}
        running = false; controls(); throw Error(detail?.error || `发送失败（${response.status}）`);
      }
      input.value = '';
      const userRow = document.createElement('div'); userRow.className = 'chat-message user';
      const userLabel = document.createElement('b'); userLabel.textContent = '你';
      const userText = document.createElement('div'); userText.textContent = message; userRow.append(userLabel,userText); messages.append(userRow);
      const row = document.createElement('div'); row.className = 'chat-message assistant';
      const label = document.createElement('b'); label.textContent = 'Hermes';
      const output = document.createElement('div'); row.append(label,output); messages.append(row);
      const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '', finished = false;
      while (generation === myGeneration) {
        const {value, done} = await reader.read(); if (done) break;
        buffer += decoder.decode(value,{stream:true}).replace(/\r\n/g,'\n');
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0,end); buffer = buffer.slice(end+2);
          const line = block.split('\n').find(part => part.startsWith('data:'));
          if (!line) continue;
          const data = JSON.parse(line.slice(5).trim());
          if (data.type === 'delta') { output.textContent += data.text; messages.scrollTop = messages.scrollHeight; }
          if (data.type === 'done') { finished = true; running = false; workspace(data.workspace); showMessages(data.messages); controls(); }
          if (data.type === 'error') { finished = true; running = false; output.textContent = `处理失败：${data.message}`; controls(); onError(data.message); }
        }
      }
      if (generation === myGeneration && !finished) void poll(myGeneration);
    } catch (error) {
      if (generation !== myGeneration || error.name === 'AbortError') return;
      // A lost connection need not mean the server stopped the turn.
      if (running) { $('#chat-status').textContent = '正在重新连接'; void poll(myGeneration); }
      else { controls(); onError(error.message); }
    }
  });
  return {
    open,
    update:controls,
    async leave() {
      if (!running) await save();
      await open(null);
    },
  };
}
