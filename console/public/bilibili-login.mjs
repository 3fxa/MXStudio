export function bindBilibiliLogin(request, retryCourse, notice) {
  const panel = document.getElementById('bilibili-login');
  const qr = document.getElementById('bilibili-qr');
  const state = document.getElementById('bilibili-state');
  const refresh = document.getElementById('bilibili-refresh');
  const skip = document.getElementById('bilibili-skip');
  const logout = document.getElementById('bilibili-logout');
  let active;

  function send(owner, action) {
    return request('/api/tasks/' + owner.taskId + '/bilibili/' + action, { run_id: owner.runId });
  }

  function setConnected(value) { logout.hidden = !value; }

  function stop() {
    if (!active) return;
    clearTimeout(active.timer);
    void send(active, 'cancel').catch(() => {});
    active = undefined;
    panel.hidden = true;
    qr.hidden = true;
    qr.removeAttribute('src');
  }

  async function update(owner, action) {
    try {
      refresh.hidden = true;
      const result = await send(owner, action);
      if (active !== owner) return;
      if (result.state === 'connected') {
        setConnected(true);
        qr.hidden = true;
        state.textContent = '已登录，正在重新获取字幕…';
        await retryCourse(owner, false);
        return;
      }
      if (result.state === 'expired') {
        qr.hidden = true;
        state.textContent = '二维码已过期，请刷新。';
        refresh.hidden = false;
        return;
      }
      if (result.image) { qr.src = result.image; qr.hidden = false; }
      state.textContent = result.state === 'scanned' ? '已扫码，请在手机上确认。' : '等待扫码';
      owner.timer = setTimeout(() => void update(owner, 'poll'), 3000);
    } catch (error) {
      if (active !== owner) return;
      qr.hidden = true;
      state.textContent = error.message;
      refresh.hidden = false;
    }
  }

  function sync(task) {
    if (task?.stage !== 1 || task.status !== 'failed' || task.error_code !== 'bilibili_login_required') {
      stop();
      return;
    }
    if (active?.taskId === task.task_id && active.runId === task.run_id) return;
    stop();
    active = { taskId: task.task_id, runId: task.run_id };
    skip.disabled = false;
    setConnected(false);
    panel.hidden = false;
    state.textContent = '正在获取二维码…';
    void update(active, 'qr');
  }

  refresh.onclick = () => {
    if (!active) return;
    state.textContent = '正在获取二维码…';
    void update(active, 'qr');
  };
  skip.onclick = async () => {
    const owner = active;
    if (!owner) return;
    clearTimeout(owner.timer);
    skip.disabled = true;
    try { await retryCourse(owner, true); }
    catch (error) {
      if (active !== owner) return;
      state.textContent = error.message;
      skip.disabled = false;
      refresh.hidden = false;
    }
  };
  logout.onclick = async () => {
    logout.disabled = true;
    try { await request('/api/bilibili/logout', {}); setConnected(false); notice('已断开 B 站登录。'); }
    catch (error) { notice(error.message); }
    finally { logout.disabled = false; }
  };
  return { sync, stop, setConnected };
}
