import { attachVideoProgress, videoPreviewProgress } from './video-preview-progress.mjs';
import { adaptWorkbenchEditor, createSceneEditor } from './motion-project.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { TaskStore, digest, requireThat, safeFile, textField } from './agent-store.mjs';
import { namedPublishingFile, publishingMaterials, revealPublishingFile } from './publishing-materials.mjs';
import { maxTaskRequestLength, productionStages, taskRequestLimitMessage, workflow } from '../public/production-workflow.mjs';
import { demoPlan } from '../public/demo-data.mjs';
import { HermesRunner } from './hermes-runner.mjs';
import { AcpRunner } from './acp-runner.mjs';
import { ChatService } from './hermes-chat.mjs';
import { BilibiliSession } from './bilibili-session.mjs';
import { agentModelSettings } from './agent-model-settings.mjs';

function matches(value, expected) {
  return typeof value === 'string' && typeof expected === 'string' && value.length === expected.length && timingSafeEqual(Buffer.from(value), Buffer.from(expected));
}
const json = (res, status, value) => {
  res.writeHead(status, { 'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify({ schema_version: 1, ...value }));
};
// JSON can use six bytes per UTF-16 code unit, plus the task metadata.
const taskRequestBodyLimit = maxTaskRequestLength * 6 + 1024;
async function body(req, limit = 256000, limitMessage = '请求过大') {
  requireThat(req.headers['content-type']?.split(';')[0] === 'application/json', '需要 application/json', 415);
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; requireThat(size <= limit, limitMessage, 413); chunks.push(chunk); }
  try { const data = JSON.parse(Buffer.concat(chunks)); requireThat(data && typeof data === 'object' && !Array.isArray(data), '需要 JSON 对象'); return data; }
  catch { throw Object.assign(Error('无效 JSON'), { status: 400 }); }
}

export function createAgentApi({ root, repositoryRoot, runnerFactory, bilibiliSession = new BilibiliSession(root),
  uiToken = randomBytes(32).toString('hex'), provider = process.env.MXSTUDIO_RUNNER || 'hermes',
  acpConfig, executor, executors, revealFile = revealPublishingFile,
}) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const lockFile = path.join(root, 'server.lock');
  const inUse = () => Object.assign(Error('此数据目录已有工作台服务运行。'), { code:'WORKBENCH_IN_USE', status:409 });
  if (fs.existsSync(lockFile)) {
    const pid = Number(fs.readFileSync(lockFile, 'utf8'));
    let alive = false;
    try { process.kill(pid, 0); alive = true; } catch (error) { if (error.code !== 'ESRCH') alive = true; }
    if (alive) throw inUse();
    fs.unlinkSync(lockFile);
  }
  try { fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code === 'EEXIST') throw inUse(); throw error; }
  // Migrate a legacy plaintext session only after this server owns the data directory.
  try { bilibiliSession.credential(); }
  catch (error) { fs.rmSync(lockFile, { force: true }); throw error; }
  const store = new TaskStore(path.join(root, 'tasks'));
  const chat = new ChatService(store);
  let runner, modelSettings;
  try {
    requireThat(runnerFactory || ['hermes', 'acp'].includes(provider), 'MXSTUDIO_RUNNER 应为 hermes 或 acp');
    runner = runnerFactory ? runnerFactory(store) : new (provider === 'acp' ? AcpRunner : HermesRunner)({
      store, repositoryRoot, bilibiliSession, config:acpConfig,
    });
    modelSettings = agentModelSettings(root, runner);
  } catch (error) { fs.rmSync(lockFile, {force:true}); throw error; }
  const providerId = runner.id || 'hermes';
  const motion = new Map(), earlyMotion = new Map(), locks = new Set(), streams = new Set();
  const skill = path.join(repositoryRoot, 'vendor/skills/motion-showreel');
  const start = (id, options) => {
    const task = store.start(id, {provider:providerId});
    try { runner.launch(task, {...options, modelSettings:modelSettings.selection()}); } catch (error) { store.fail(id, task.run_id, error.message); }
    return store.get(id);
  };
  async function stopRun(id, runId) {
    bilibiliSession.cancel(id + '/' + runId);
    await runner.stop(id);
  }
  // Convert the user-visible example into a real task only when the user sends feedback.
  // The first three candidates are explicitly marked as example content.
  function startDemoFeedback(input) {
    requireThat(input.topic === 0, '研究计划示例目前使用 KV Cache 选题');
    requireThat(typeof input.client_request_id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(input.client_request_id), '请求编号无效');
    const message = textField(input.message, 10000);
    const id = input.client_request_id.toLowerCase();
    const fingerprint = digest(JSON.stringify({ topic: 0, message }));
    const topic = 'KV Cache：大模型如何记住上下文？';
    const choices = [topic, 'Prefill 和 Decode：为什么等第一个字最久？', '连续批处理：GPU 如何减少等待？'];
    const course = '示例课程：大模型推理与 KV Cache。\n\n从课程中提炼缓存、推理阶段和调度三个方向。';
    const plan = demoPlan;
    let task;
    if (fs.existsSync(path.join(store.root, id, 'task.json'))) {
      task = store.get(id);
      requireThat(task.provenance?.kind === 'demo-feedback' && task.provenance.fingerprint === fingerprint, '请求编号与已保存内容不匹配', 409);
      if (!task.provenance.bootstrap) return task;
    } else {
      task = store.create({
        request: `从工作台示例继续创作。以下内容是演示资料，不代表已经取得真实课程字幕。\n${course}\n当前选题：${topic}\n示例研究计划：${plan}\n请根据提交的修改意见重写研究计划，明确示例资料的范围。`,
        platforms: ['xhs'], formats: ['portrait'],
      }, { taskId: id, provenance: { kind: 'demo-feedback', fingerprint, bootstrap: true } });
    }
    const examples = [
      { summary:'示例课程资料', content:course, choices:[] },
      { summary:'示例选题', content:'已从工作台示例选择 KV Cache 选题。', choices },
      { summary:'示例研究计划', content:plan, choices:[] },
    ];
    while (task.stage <= 3 && task.provenance.bootstrap) {
      const stage = task.stage;
      if (stage === 3 && task.feedback.length) {
        if (['cancelled', 'interrupted'].includes(task.status)) task = start(id);
        return store.change(id, 'demo_feedback_submitted', current => {
          current.provenance.bootstrap = false;
        }, { message:'已记录示例与修改意见' });
      }
      requireThat(['idle', 'interrupted', 'failed', 'running', 'waiting'].includes(task.status), '示例准备已停止，请从任务列表重试', 409);
      if (['idle', 'interrupted', 'failed'].includes(task.status)) task = store.start(id, { example:true });
      if (task.status === 'running') {
        const example = examples[stage - 1];
        task = store.result(id, task.run_id, { kind:'candidate', ...example, artifacts:[] });
      }
      if (stage < 3 && task.status === 'waiting') {
        task = store.answer(id, {
          candidate_id: task.candidate.candidate_id, sha256: task.candidate.sha256,
          choice: stage === 2 ? topic : '', note:'用户从工作台示例提交研究计划修改，采用该示例资料和选题。',
        }).task;
      } else if (stage === 3 && task.status === 'waiting') {
        task = store.feedback(id, {
          message, run_id:task.run_id, revision:task.revision, target_stage:3,
          shot:null, time_seconds:null, motion_revision:null,
        });
      }
    }
    return task;
  }
  function motionSource(task, format = task.formats[0], viewStage) {
    if (task.workflow !== workflow) return path.join(store.workspace(task.task_id),'motion');
    requireThat(task.formats.includes(format),'未选择此画幅');
    requireThat(task.stage >= 5, '进入视频制作后可打开工作区');
    requireThat(viewStage === undefined || [5,6].includes(viewStage), '视频制作查看阶段无效');
    if (viewStage !== undefined) requireThat(viewStage <= task.stage, '该制作阶段尚未开始');
    if ((viewStage === 6 || (viewStage === undefined && task.stage === 6)) && task.video_flow === 'mx-studio-short-preview') {
      const candidate = task.candidates.find(c => c.candidate_id === task.decisions.find(d => d.stage === 6)?.candidate_id);
      const run = task.stage === 6 ? task.run_id : candidate?.preview_run;
      requireThat(run, '短段制作开始后可打开预览');
      return path.join(store.directory(task.task_id), 'preview', run, format);
    }
    const earlyStage = viewStage ?? (task.stage < 7 ? task.stage : null);
    if (earlyStage) return path.join(store.directory(task.task_id),'preview','preproduction',format,String(earlyStage));
    const run = task.stage === 7 ? task.run_id : task.candidates.find(c => c.candidate_id === task.decisions.find(d=>d.stage===7)?.candidate_id)?.preview_run;
    requireThat(run, '视频制作开始后可打开预览');
    return path.join(store.directory(task.task_id),'preview',run,format);
  }
  function subscribeEarlyMotion(taskId, root, progress, viewStage) {
    const existing = earlyMotion.get(root);
    if (existing) return existing;
    const feed = { taskId, signature: null, pending: Promise.resolve(), listener: null };
    const synchronize = async () => {
      const current = store.get(taskId);
      if (current.workflow !== workflow) return;
      const decision = current.decisions.find(item => item.stage === viewStage);
      const candidate = current.candidates.find(item => item.candidate_id === decision?.candidate_id)
        || (current.candidate?.stage === viewStage ? current.candidate : null);
      const signature = JSON.stringify([current.stage, current.status, decision?.candidate_id, decision?.choice, candidate?.candidate_id]);
      if (feed.signature === signature) return;
      const artifacts = [];
      if (candidate) {
        const images = candidate.artifacts.filter(file => /\.(png|jpe?g)$/i.test(file.path));
        for (const [index, file] of images.entries()) {
          const source = safeFile(store.directory(taskId), `candidates/${candidate.candidate_id}/${file.sha256}`);
          const extension = path.extname(file.path).toLowerCase();
          const relative = `inputs/${file.sha256}${extension}`;
          const destination = path.join(root, relative);
          fs.mkdirSync(path.dirname(destination), {recursive:true});
          if (!fs.existsSync(destination)) fs.copyFileSync(source,destination);
          const name = candidate.stage === 5
            ? `风格 ${index + 1} · ${candidate.choices[index] || file.path}`
            : `关键帧 ${index + 1} · ${file.path}`;
          const published = await progress.publishArtifact(root, relative, {stage:'style', name, status:'running'});
          artifacts.push(published.artifacts.find(item => item.id === `style-${file.sha256}${extension}`));
        }
      }
      if (viewStage === 5 && candidate && artifacts.length) {
        const selected = decision?.choice || candidate.choices[0];
        const index = Math.max(0, candidate.choices.indexOf(selected));
        // Motion opens the last artifact by default. Keep all choices available.
        if (artifacts[index]) artifacts.push(...artifacts.splice(index, 1));
      }
      const status = decision ? 'ready'
        : current.stage !== viewStage ? 'pending'
        : current.status === 'waiting' ? 'waiting'
        : current.status === 'failed' ? 'failed'
        : current.status === 'running' ? 'running' : 'pending';
      progress.updateProgress(root, {
        stage:'style', status,
        message: viewStage === 5 ? '风格方案' : '确认本片关键帧',
      }, {artifacts:artifacts.filter(Boolean)});
      feed.signature = signature;
    };
    const schedule = () => {
      feed.pending = feed.pending.catch(() => {}).then(synchronize);
      return feed.pending;
    };
    feed.listener = () => { void schedule().catch(error => console.error('Motion 素材同步失败：'+error.message)); };
    feed.schedule = schedule;
    store.on(taskId,feed.listener);
    earlyMotion.set(root,feed);
    return feed;
  }
  const openMotion = (task, format, viewStage) => {
    const source = motionSource(task,format,viewStage);
    if (!motion.has(source)) motion.set(source, (async () => {
      const progress = await import(pathToFileURL(path.join(skill, 'scripts/lib/editor-progress.mjs')));
      const { createEditorServer } = await import(pathToFileURL(path.join(skill, 'scripts/editor.mjs')));
      const playbackSettings = task.workflow === workflow ? rate => store.playbackSettings(task.task_id, rate) : undefined;
      const server = await progress.createProgressServer(source, {}, (directory, options) =>
        createSceneEditor(createEditorServer, directory, { ...options, allowExport: false, readOnly: true, playbackSettings }));
      adaptWorkbenchEditor(server.server, ['/', '/progress'], playbackSettings);
      if (task.video_flow === 'mx-studio-short-preview') {
        attachVideoProgress(server.server, () => store.get(task.task_id), (viewStage ?? task.stage) === 6);
      }
      const earlyStage = task.video_flow === 'mx-studio-short-preview' && (viewStage === 6 || (viewStage === undefined && task.stage === 6)) ? null : viewStage ?? (task.stage >= 5 && task.stage < 7 ? task.stage : null);
      if (task.workflow === workflow && earlyStage) {
        if (earlyStage === 5) {
          const original = server.server.listeners('request')[0];
          server.server.removeListener('request',original);
          server.server.on('request',(req,res) => {
            if (req.url?.split('?')[0] !== '/__showreel-editor/progress.js') return original.call(server.server,req,res);
            const host = `127.0.0.1:${server.server.address().port}`;
            const hosts = [host,host.replace('127.0.0.1','localhost')];
            if (!hosts.includes(req.headers.host) || (req.headers.origin && !hosts.some(value => req.headers.origin === `http://${value}`))) {
              res.writeHead(403); res.end(); return;
            }
            if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
            const file = path.join(repositoryRoot,'console/public/motion/editor/progress.js');
            res.writeHead(200, {'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
            if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).on('error',() => res.destroy()).pipe(res);
          });
        }
        try { await subscribeEarlyMotion(task.task_id,source,progress,earlyStage).schedule(); }
        catch (error) { await server.close(); throw error; }
      }
      return server;
    })().catch(error => { motion.delete(source); throw error; }));
    return motion.get(source);
  };
  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/tasks') && !['/api/agent/session', '/api/agent/connection', '/api/agent/model-settings', '/api/bilibili/logout'].includes(url.pathname)) return false;
    try {
      const agentMatch = /^\/api\/tasks\/([a-f0-9-]{36})\/runs\/([a-f0-9-]{36})\/(events|result)$/.exec(url.pathname);
      if (agentMatch) {
        const [, id, runId, action] = agentMatch, job = runner.jobs.get(id);
        requireThat(job?.token && job.runId === runId && matches(req.headers.authorization, `Bearer ${job.token}`), '无效或过期的执行令牌', 403);
        requireThat(req.method === 'POST', '方法不支持', 405);
        const data = await body(req);
        const task = action === 'events' ? store.progress(id, runId, data) : store.result(id, runId, data);
        json(res, 200, { task }); return true;
      }
      requireThat(matches(req.headers['x-workbench-token'], uiToken), '请从启动器显示的完整链接打开工作台', 401);
      if (url.pathname === '/api/agent/connection' && req.method === 'GET') {
        json(res, 200, { pid:process.pid }); return true;
      }
      if (url.pathname === '/api/agent/session' && req.method === 'GET') {
        json(res, 200, { providers: [await runner.availability()], stages: productionStages.length, workflow, stage_names:productionStages,
          bilibili_connected: !!bilibiliSession.credential(), task_directory:store.root, executor, executors,
        }); return true;
      }
      if (url.pathname === '/api/agent/model-settings') {
        requireThat(['GET','POST'].includes(req.method), '方法不支持', 405);
        const change = req.method === 'POST' ? await body(req, 4096) : undefined;
        json(res, 200, { settings:await modelSettings.get(change) }); return true;
      }
      if (url.pathname === '/api/bilibili/logout') {
        requireThat(req.method === 'POST', '方法不支持', 405);
        await body(req);
        bilibiliSession.logout();
        json(res, 200, { bilibili_connected: false }); return true;
      }
      if (url.pathname === '/api/tasks') {
        if (req.method === 'GET') json(res, 200, { tasks: store.list().map(({ events, ...task }) => task) });
        else {
          requireThat(req.method === 'POST', '方法不支持', 405);
          const input = await body(req, taskRequestBodyLimit, taskRequestLimitMessage);
          requireThat(input.provider === undefined || input.provider === providerId, '请求的 Agent 与工作台当前配置不符');
          json(res, 201, { task: store.create({...input, provider:providerId}) });
        }
        return true;
      }
      if (url.pathname === '/api/tasks/demo-feedback') {
        requireThat(req.method === 'POST', '方法不支持', 405);
        json(res, 200, { task:startDemoFeedback(await body(req)) });
        return true;
      }
      const match = /^\/api\/tasks\/([a-f0-9-]{36})(?:\/(.*))?$/.exec(url.pathname);
      requireThat(match, '接口不存在', 404);
      const [, id, action = ''] = match;
      const task = store.get(id);
      if (!action && req.method === 'GET') { json(res, 200, { task }); return true; }
      if (['bilibili/qr', 'bilibili/poll', 'bilibili/cancel'].includes(action)) {
        requireThat(req.method === 'POST', '方法不支持', 405);
        const { run_id: runId } = await body(req);
        const current = store.get(id);
        requireThat(current.run_id === runId && current.stage === 1 && current.status === 'failed' &&
          current.error_code === 'bilibili_login_required', '当前课程无需扫码，请刷新后重试。', 409);
        const owner = id + '/' + runId;
        if (action === 'bilibili/cancel') { bilibiliSession.cancel(owner); json(res, 200, {}); }
        else json(res, 200, await (action === 'bilibili/qr' ? bilibiliSession.begin(owner) : bilibiliSession.poll(owner)));
        return true;
      }
      if (action === 'chat' && req.method === 'GET') { json(res, 200, chat.view(id)); return true; }
      if (action === 'workspace' && req.method === 'POST') { json(res, 200, chat.save(id, await body(req))); return true; }
      if (action === 'workspace/undo' && req.method === 'POST') { json(res, 200, chat.undo(id, await body(req))); return true; }
      if (action === 'chat' && req.method === 'POST') {
        const data = await body(req);
        let started = false;
        const emit = event => {
          if (!started || res.destroyed || res.writableEnded) return;
          res.write(`data: ${JSON.stringify(event)}\n\n`);
          if (event.type === 'done' || event.type === 'error') res.end();
        };
        chat.start(id,data,emit);
        res.writeHead(200, { 'Content-Type':'text/event-stream;charset=utf-8', 'Cache-Control':'no-store', Connection:'keep-alive', 'X-Accel-Buffering':'no' });
        started = true;
        res.write(': connected\n\n');
        return true;
      }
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
        const file = path.join(motionSource(task,url.searchParams.get('format') || undefined), '.showreel-progress/status.json');
        const media = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
        const progress = task.video_flow === 'mx-studio-short-preview'
          ? videoPreviewProgress(task, media, task.stage === 6) : media;
        json(res, 200, { progress }); return true;
      }
      const materials = /^publishing-materials\/([a-f0-9-]{36})$/.exec(action);
      if (materials && req.method === 'GET') {
        json(res, 200, publishingMaterials(task, store.directory(id), materials[1])); return true;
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
        if (action === 'start') {
          const current = store.get(id);
          requireThat(current.status !== 'running', '当前状态不能启动', 409);
          if (data.run_id !== undefined) requireThat(current.run_id === data.run_id && current.status === 'failed', '课程输入版本已更新', 409);
          if (current.error_code === 'bilibili_login_required') await stopRun(id, current.run_id);
          else bilibiliSession.cancel(id + '/' + current.run_id);
          json(res, 200, { task: start(id, { skipLogin: data.skip_bilibili_login === true }) });
        }
        else if (action === 'approve') {
          const result = store.answer(id, data);
          if (!result.duplicate && result.task.status === 'idle') { await stopRun(id, result.task.run_id); start(id); }
          json(res, 200, { task: store.get(id), duplicate: result.duplicate });
        } else if (action === 'fork') {
          const { task:forked, duplicate } = store.fork(id, data);
          const next = forked.run_id === null && forked.status === 'idle' ? start(forked.task_id) : forked;
          json(res, duplicate ? 200 : 201, { task:next, duplicate });
        } else if (action === 'feedback' || action === 'retry') {
          const current = store.get(id);
          store.rewind(id, data, { withFeedback: action === 'feedback' });
          await stopRun(id, current.run_id);
          const skipLogin = action === 'feedback' && data.target_stage === 1 && current.error_code === 'bilibili_login_required';
          json(res, 200, { task: start(id, { skipLogin }) });
        } else if (action === 'cancel') {
          const cancelled = store.cancel(id, data);
          await stopRun(id, cancelled.run_id);
          json(res, 200, { task: cancelled });
        } else if (action === 'motion') {
          const editor = await openMotion(task,data.format,data.view_stage); json(res, 200, { url: editor.url });
        } else if (action === 'reveal-artifact') {
          const file = await namedPublishingFile(store.get(id), store.directory(id), data.candidate_id, data.sha256);
          await revealFile(file);
          json(res, 200, {opened:true});
        } else throw Object.assign(Error('接口不存在'), { status: 404 });
      } finally { locks.delete(id); }
    } catch (error) {
      if (!res.headersSent) json(res, error.status || 400, { error: error.message });
      else res.destroy();
    }
    return true;
  }
  return { handle, store, runner, uiToken, async close() {
    chat.close();
    await runner.close();
    for (const response of streams) response.end();
    for (const feed of earlyMotion.values()) store.removeListener(feed.taskId,feed.listener);
    await Promise.allSettled([...earlyMotion.values()].map(feed => feed.pending));
    await Promise.allSettled([...motion.values()].map(async pending => (await pending).close()));
    fs.rmSync(lockFile, { force: true });
  } };
}
