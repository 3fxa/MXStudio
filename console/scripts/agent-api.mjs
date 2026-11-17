import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { TaskStore, requireThat, safeFile } from './agent-store.mjs';
import { CodexRunner } from './codex-runner.mjs';

function matches(value, expected) {
  return typeof value === 'string' && typeof expected === 'string' && value.length === expected.length && timingSafeEqual(Buffer.from(value), Buffer.from(expected));
}
const json = (res, status, value) => {
  res.writeHead(status, { 'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify({ schema_version: 1, ...value }));
};
async function body(req) {
  requireThat(req.headers['content-type']?.split(';')[0] === 'application/json', '需要 application/json', 415);
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; requireThat(size <= 256000, '请求过大', 413); chunks.push(chunk); }
  try { const data = JSON.parse(Buffer.concat(chunks)); requireThat(data && typeof data === 'object' && !Array.isArray(data), '需要 JSON 对象'); return data; }
  catch { throw Object.assign(Error('无效 JSON'), { status: 400 }); }
}

export function createAgentApi({ root, repositoryRoot, runnerFactory, uiToken = randomBytes(32).toString('hex') }) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const lockFile = path.join(root, 'server.lock');
  if (fs.existsSync(lockFile)) {
    const pid = Number(fs.readFileSync(lockFile, 'utf8'));
    let alive = false;
    try { process.kill(pid, 0); alive = true; } catch (error) { if (error.code !== 'ESRCH') alive = true; }
    requireThat(!alive, '此数据目录已有工作台服务运行。请使用原链接或设置独立 XIXI_DATA_DIR。', 409);
    fs.unlinkSync(lockFile);
  }
  fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx', mode: 0o600 });
  const store = new TaskStore(path.join(root, 'tasks'));
  const runner = runnerFactory ? runnerFactory(store) : new CodexRunner({ store, repositoryRoot });
  const motion = new Map(), locks = new Set(), streams = new Set();
  const skill = path.join(repositoryRoot, 'vendor/skills/motion-showreel');
  const start = id => {
    const task = store.start(id);
    try { runner.launch(task); } catch (error) { store.fail(id, task.run_id, error.message); }
    return store.get(id);
  };
  const openMotion = id => {
    if (!motion.has(id)) motion.set(id, (async () => {
      const { createProgressServer } = await import(pathToFileURL(path.join(skill, 'scripts/lib/editor-progress.mjs')));
      const { createEditorServer } = await import(pathToFileURL(path.join(skill, 'scripts/editor.mjs')));
      // Native progress workspaces are separate origins. They cannot read UI tokens.
      return createProgressServer(path.join(store.workspace(id), 'motion'), {}, (directory, options) => createEditorServer(directory, { ...options, allowExport: false, readOnly: true }));
    })().catch(error => { motion.delete(id); throw error; }));
    return motion.get(id);
  };
  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/tasks') && url.pathname !== '/api/agent/session') return false;
    try {
      const agentMatch = /^\/api\/tasks\/([a-f0-9-]{36})\/runs\/([a-f0-9-]{36})\/(events|result)$/.exec(url.pathname);
      if (agentMatch) {
        const [, id, runId, action] = agentMatch, job = runner.jobs.get(id);
        requireThat(job && job.runId === runId && matches(req.headers.authorization, `Bearer ${job.token}`), '无效或过期的执行令牌', 403);
        requireThat(req.method === 'POST', '方法不支持', 405);
        const data = await body(req);
        const task = action === 'events' ? store.progress(id, runId, data) : store.result(id, runId, data);
        json(res, 200, { task }); return true;
      }
      requireThat(matches(req.headers['x-workbench-token'], uiToken), '请从启动器显示的完整链接打开工作台', 401);
      if (url.pathname === '/api/agent/session' && req.method === 'GET') {
        json(res, 200, { providers: [runner.availability()], stages: 9 }); return true;
      }
      if (url.pathname === '/api/tasks') {
        if (req.method === 'GET') json(res, 200, { tasks: store.list().map(({ events, ...task }) => task) });
        else { requireThat(req.method === 'POST', '方法不支持', 405); json(res, 201, { task: store.create(await body(req)) }); }
        return true;
      }
      const match = /^\/api\/tasks\/([a-f0-9-]{36})(?:\/(.*))?$/.exec(url.pathname);
      requireThat(match, '接口不存在', 404);
      const [, id, action = ''] = match;
      const task = store.get(id);
      if (!action && req.method === 'GET') { json(res, 200, { task }); return true; }
      if (action === 'events' && req.method === 'GET') {
        const after = Number(req.headers['last-event-id'] || url.searchParams.get('after') || 0);
        requireThat(Number.isSafeInteger(after) && after >= 0 && after <= task.events.length, '事件游标无效');
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(': connected\n\n');
        const send = event => {
          if (res.writableLength > 1000000) return res.destroy();
          res.write(`id: ${event.event_id}\ndata: ${JSON.stringify(event)}\n\n`);
        };
        for (const event of task.events) if (event.event_id > after) send(event);
        store.on(id, send); streams.add(res);
        const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);
        res.on('close', () => { clearInterval(heartbeat); store.off(id, send); streams.delete(res); });
        return true;
      }
      if (action === 'motion-state' && req.method === 'GET') {
        const file = path.join(store.workspace(id), 'motion/.showreel-progress/status.json');
        json(res, 200, { progress: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null }); return true;
      }
      const artifact = /^artifacts\/([a-f0-9-]{36})\/([a-f0-9]{64})$/.exec(action);
      if (artifact && req.method === 'GET') {
        const candidate = task.candidates.find(c => c.candidate_id === artifact[1]);
        const file = candidate?.artifacts.find(a => a.sha256 === artifact[2]);
        requireThat(file, '附件不存在', 404);
        const bytes = fs.readFileSync(safeFile(store.directory(id), `candidates/${artifact[1]}/${artifact[2]}`));
        // Always download untrusted HTML/JS instead of executing it on the UI origin.
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file.path))}`, 'X-Content-Type-Options': 'nosniff' });
        res.end(bytes); return true;
      }
      requireThat(req.method === 'POST', '方法不支持', 405);
      const data = await body(req);
      requireThat(!locks.has(id), '任务正在更新，请稍后重试', 409);
      locks.add(id);
      try {
        if (action === 'start') json(res, 200, { task: start(id) });
        else if (action === 'approve') {
          const result = store.answer(id, data);
          if (!result.duplicate && result.task.status === 'idle') { await runner.stop(id); start(id); }
          json(res, 200, { task: store.get(id), duplicate: result.duplicate });
        } else if (action === 'feedback') {
          store.feedback(id, data); await runner.stop(id); json(res, 200, { task: start(id) });
        } else if (action === 'cancel') {
          store.cancel(id); await runner.stop(id); json(res, 200, { task: store.get(id) });
        } else if (action === 'motion') {
          const editor = await openMotion(id); json(res, 200, { url: editor.url });
        } else throw Object.assign(Error('接口不存在'), { status: 404 });
      } finally { locks.delete(id); }
    } catch (error) {
      if (!res.headersSent) json(res, error.status || 400, { error: error.message });
      else res.destroy();
    }
    return true;
  }
  return { handle, store, runner, uiToken, async close() {
    await runner.close();
    for (const response of streams) response.end();
    await Promise.allSettled([...motion.values()].map(async pending => (await pending).close()));
    fs.rmSync(lockFile, { force: true });
  } };
}
