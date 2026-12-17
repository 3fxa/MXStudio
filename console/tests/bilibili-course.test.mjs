import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { HostRunner } from '../scripts/host-runner.mjs';
import {courseUrl,resolveVideoUrl} from '../scripts/course-input.mjs';
import { bilibiliMethod } from '../scripts/input-methods.mjs';
import { contentSummaryPath, courseTranscriptPath } from '../public/production-workflow.mjs';
import { createAgentApi } from '../scripts/agent-api.mjs';
import { createBilibiliFetch, macProxy, windowsProxy } from '../scripts/bilibili-fetch.mjs';
import { BilibiliSession } from '../scripts/bilibili-session.mjs';
import { readBilibiliSubtitles } from '../scripts/bilibili-subtitles.mjs';
import { loadChromium, launch } from '../../vendor/motion-showreel/scripts/lib/browser.mjs';

const key = 'a'.repeat(32);
const credential = 'test%2Csession';
const bytes = (field, content) => {
  const buffer = Buffer.from(content);
  assert.ok(buffer.length < 128);
  return Buffer.concat([Buffer.from([field * 8 + 2, buffer.length]), buffer]);
};

test('reads enabled HTTPS proxy settings and host exceptions on macOS and Windows', () => {
  assert.deepEqual(macProxy(`<dictionary> {
  ExceptionsList : <array> {
    0 : *.example.org
    1 : localhost
  }
  HTTPSEnable : 1
  HTTPSPort : 1088
  HTTPSProxy : ::1
}`), {url:'http://[::1]:1088/', noProxy:'*.example.org,localhost'});
  assert.equal(macProxy('HTTPSEnable : 0\nHTTPSPort : 1088\nHTTPSProxy : localhost'), undefined);
  assert.deepEqual(windowsProxy(`
  ProxyEnable    REG_DWORD    0x1
  ProxyServer    REG_SZ    http=127.0.0.1:80;https=127.0.0.1:1088
  ProxyOverride    REG_SZ    <local>;*.example.org`), {url:'http://127.0.0.1:1088/', noProxy:'<local>,*.example.org'});
  assert.equal(windowsProxy('ProxyEnable    REG_DWORD    0x0\nProxyServer    REG_SZ    localhost:1088'), undefined);
});

test('Bilibili requests prefer a direct connection and retry connection failures through the proxy', async () => {
  const target = 'https://api.bilibili.com/x/web-interface/view';
  const connectionReset = new TypeError('fetch failed', {cause:Object.assign(Error(), {code:'ECONNRESET'})});
  const headers = {Cookie:'SESSDATA=fixture'};
  const calls = [];
  let lookupCount = 0;
  let directResult = new Response(null, {status:403});
  const get = createBilibiliFetch({
    proxySettings: async () => { lookupCount++; return {url:'http://127.0.0.1:1088/'}; },
    request: async (url, options) => {
      calls.push({url, ...options});
      if (options.dispatcher.constructor.name !== 'Agent') return new Response('subtitles');
      if (directResult instanceof Error) throw directResult;
      return directResult;
    },
  });
  assert.equal((await get(target, {headers})).status, 403);
  assert.equal(lookupCount, 0);
  directResult = connectionReset;
  assert.equal(await (await get(target, {headers})).text(), 'subtitles');
  assert.equal(lookupCount, 1);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].dispatcher, calls[1].dispatcher);
  assert.notEqual(calls[1].dispatcher, calls[2].dispatcher);
  assert.notEqual(calls[1].signal, calls[2].signal);
  assert.equal(calls[2].url.href, target);
  assert.deepEqual(calls[2].headers, headers);
  assert.equal(calls[2].redirect, 'error');
  await assert.rejects(get(target, {signal:AbortSignal.abort()}), {name:'AbortError'});
  await assert.rejects(get('https://bilibili.com.example.org/'), /无效的 B 站请求地址/);
  assert.equal(lookupCount, 1);
  await calls[2].dispatcher.close();
});

test('automatically encrypts existing sessions and keeps them usable after restart', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-bilibili-migration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'bilibili-session.json');
  const keyFile = path.join(root, 'bilibili-session.key');
  const now = Date.now();
  const legacy = { sessdata: credential, expires_at: now + 60_000 };
  fs.writeFileSync(file, JSON.stringify(legacy));

  const session = new BilibiliSession(root, { now: () => now });
  const api = createAgentApi({ root, repositoryRoot: path.resolve(import.meta.dirname, '../..'), bilibiliSession: session });
  t.after(() => api.close());
  assert.equal(fs.readFileSync(file, 'utf8').includes(credential), false);
  assert.deepEqual(session.credential(), legacy);
  const encrypted = fs.readFileSync(file, 'utf8');
  assert.equal(encrypted.includes(credential), false);
  assert.equal(encrypted.includes('sessdata'), false);
  assert.equal(JSON.parse(encrypted).algorithm, 'aes-256-gcm');
  assert.equal(fs.readFileSync(keyFile).length, 32);
  assert.deepEqual(new BilibiliSession(root, { now: () => now }).credential(), legacy);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
  }

  // Re-encrypting the same value uses a fresh IV, even with the same local key.
  fs.writeFileSync(file, JSON.stringify(legacy));
  assert.deepEqual(new BilibiliSession(root, { now: () => now }).credential(), legacy);
  assert.notEqual(JSON.parse(fs.readFileSync(file, 'utf8')).iv, JSON.parse(encrypted).iv);

  // Expired legacy credentials are also converted when read.
  fs.writeFileSync(file, JSON.stringify({ ...legacy, expires_at: now - 1 }));
  assert.equal(new BilibiliSession(root, { now: () => now }).credential(), null);
  assert.equal(fs.readFileSync(file, 'utf8').includes(credential), false);
});

test('rejects tampered sessions and can save a new login after the key is lost', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-bilibili-tamper-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'bilibili-session.json');
  const keyFile = path.join(root, 'bilibili-session.key');
  const now = Date.now();
  fs.writeFileSync(file, JSON.stringify({ sessdata: credential, expires_at: now + 60_000 }));
  const fetch = async address => {
    if (new URL(address).pathname.endsWith('/generate')) {
      return Response.json({ code: 0, data: {
        qrcode_key: key, url: 'https://account.bilibili.com/h5/account-h5/auth/scan-web?qrcode_key=' + key,
      } });
    }
    return Response.json({ code: 0, data: { code: 0 } }, {
      headers: { 'set-cookie': 'SESSDATA=' + credential + '; Secure; HttpOnly' },
    });
  };
  const session = new BilibiliSession(root, { now: () => now, fetch });
  assert.equal(session.credential().sessdata, credential);
  const encrypted = JSON.parse(fs.readFileSync(file, 'utf8'));
  const tag = Buffer.from(encrypted.tag, 'base64');
  tag[0] ^= 1;
  fs.writeFileSync(file, JSON.stringify({ ...encrypted, tag: tag.toString('base64') }));
  assert.equal(session.credential(), null);
  await session.begin('task/run');
  assert.equal((await session.poll('task/run')).state, 'connected');
  assert.equal(session.credential().sessdata, credential);

  fs.rmSync(keyFile);
  assert.equal(session.credential(), null);
  await session.begin('task/retry');
  assert.equal((await session.poll('task/retry')).state, 'connected');
  assert.equal(new BilibiliSession(root, { now: () => now }).credential().sessdata, credential);
  assert.equal(fs.readFileSync(file, 'utf8').includes(credential), false);

  fs.writeFileSync(keyFile, Buffer.from([0]));
  assert.equal(session.credential(), null);
  await session.begin('task/repair');
  assert.equal((await session.poll('task/repair')).state, 'connected');
  assert.equal(new BilibiliSession(root, { now: () => now }).credential().sessdata, credential);
  session.logout();
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(keyFile), false);
});

test('keeps the original legacy session if encryption cannot be initialized', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-bilibili-migration-fail-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'bilibili-session.json');
  const legacy = JSON.stringify({ sessdata: credential, expires_at: Date.now() + 60_000 });
  fs.writeFileSync(file, legacy);
  fs.mkdirSync(path.join(root, 'bilibili-session.key'));
  assert.throws(() => new BilibiliSession(root).credential(), /无法加密保存/);
  assert.equal(fs.readFileSync(file, 'utf8'), legacy);
});

test('does not migrate credentials without the workbench lock and releases the lock on migration failure', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-bilibili-lock-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repositoryRoot = path.resolve(import.meta.dirname, '../..');
  const file = path.join(root, 'bilibili-session.json');
  const lockFile = path.join(root, 'server.lock');
  const legacy = JSON.stringify({ sessdata: credential, expires_at: Date.now() + 60_000 });
  fs.writeFileSync(file, legacy);
  fs.writeFileSync(lockFile, String(process.pid));
  assert.throws(() => createAgentApi({ root, repositoryRoot }), /已有工作台服务/);
  assert.equal(fs.readFileSync(file, 'utf8'), legacy);

  fs.rmSync(lockFile);
  fs.mkdirSync(path.join(root, 'bilibili-session.key'));
  assert.throws(() => createAgentApi({ root, repositoryRoot }), /无法加密保存/);
  assert.equal(fs.existsSync(lockFile), false);
  assert.equal(fs.readFileSync(file, 'utf8'), legacy);
});

test('mobile share links resolve one redirect to a canonical Bilibili video without sending credentials', async () => {
  const link = courseUrl('视频 https://b23.tv/aB9_12?share=123');
  assert.equal(link,'https://b23.tv/aB9_12');
  let target = 'https://www.bilibili.com/video/BV1Be8X6RE2X/?p=3&share=123';
  const fetch = createBilibiliFetch({request:async (url,opts) => {
    assert.equal(url.href,link);
    assert.equal(opts.redirect,'manual');
    assert.equal(opts.headers.Cookie,undefined);
    return Response.redirect(target);
  }});
  assert.equal(await resolveVideoUrl(link,undefined,fetch),'https://www.bilibili.com/video/BV1Be8X6RE2X?p=3');
  target = 'https://example.org/?url=https://www.bilibili.com/video/BV1Be8X6RE2X';
  assert.equal(await resolveVideoUrl(link,undefined,fetch),null);
});

test('AI Chinese subtitles win over earlier non-AI tracks, with ordinary Chinese as fallback', async () => {
  for (const useAI of [true,false]) {
    const fetch = async address => {
      const url = new URL(address);
      if (url.pathname.endsWith('/view')) return Response.json({code:0,data:{aid:1,pages:[{page:1,cid:2,duration:20}]}});
      if (url.pathname.endsWith('/v2')) return Response.json({code:0,data:{subtitle:{subtitles:[
        {lan:'zh-CN',subtitle_url:'https://i.hdslb.com/regular'},
        {lan:'ai-zh',subtitle_url:'https://i.hdslb.com/ai'},
      ]}}});
      if (url.pathname === '/ai' && !useAI) return Response.json({body:[]});
      return Response.json({body:[{from:0,to:1,content:url.pathname}]});
    };
    const track = await readBilibiliSubtitles('https://www.bilibili.com/video/BV1Be8X6RE2X',AbortSignal.timeout(3000),{fetch});
    assert.equal(track.ai,useAI);
    assert.ok(track.srt.includes(useAI ? '/ai' : '/regular'));
  }
});

test('selects the requested part, handles logged-out metadata and reads logged-in AI subtitles without forwarding cookies to the CDN', async () => {
  const transcriptUrl = 'https://aisubtitle.hdslb.com/fixture.json';
  const requests = [];
  const fetch = async (address, options) => {
    const url = new URL(address);
    requests.push(url.pathname);
    const cookie = options.headers.Cookie;
    if (url.pathname === '/x/web-interface/view') {
      assert.equal(url.searchParams.get('bvid'), 'BV1BbKw6XEWq');
      assert.equal(cookie, undefined);
      return Response.json({ code: 0, data: { aid: 123, title: '测试课程名称', pages: [{ page: 1, cid: 2, duration: 10 }, { page: 2, cid: 3, duration: 32 }] } });
    }
    if (url.pathname === '/x/player/wbi/v2') {
      assert.equal(url.searchParams.get('cid'), '3');
      return Response.json({ code: 0, data: { need_login_subtitle: !cookie, subtitle: { subtitles: [] } } });
    }
    if (url.pathname === '/x/v2/subtitle/web/view') {
      assert.equal(url.searchParams.get('oid'), '3');
      assert.equal(url.searchParams.get('pid'), '123');
      assert.equal(cookie, 'SESSDATA=' + credential);
      return new Response(bytes(1, bytes(3, Buffer.concat([bytes(3, 'ai-zh'), bytes(5, transcriptUrl)]))));
    }
    assert.equal(url.href, transcriptUrl);
    assert.equal(cookie, undefined);
    return Response.json({ body: [{ from: 0.001, to: 1.5, content: '测试字幕' }] });
  };
  const source = 'https://www.bilibili.com/video/BV1BbKw6XEWq/?p=2';
  const signal = AbortSignal.timeout(5000);
  assert.deepEqual(await readBilibiliSubtitles(source, signal, { fetch }), { state: 'login_required', title: '测试课程名称' });
  assert.ok(!requests.includes('/fixture.json'));
  assert.deepEqual(await readBilibiliSubtitles(source, signal, { fetch, credential: { sessdata: credential } }), {
    state: 'found', srt: '1\n00:00:00,001 --> 00:00:01,500\n测试字幕\n', ai: true, part: 2, cid: 3, title: '测试课程名称',
  });
});

test('workbench opens the QR only after a subtitle block and retries the same course after scan confirmation', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-bilibili-test-'));
  let polls = 0;
  let clock = Date.now();
  const session = new BilibiliSession(root, {
    now: () => clock,
    fetch: async address => {
      const url = new URL(address);
      assert.equal(url.hostname, 'passport.bilibili.com');
      if (url.pathname.endsWith('/generate')) {
        return Response.json({ code: 0, data: {
          qrcode_key: key, url: 'https://account.bilibili.com/h5/account-h5/auth/scan-web?qrcode_key=' + key,
        } });
      }
      assert.equal(url.searchParams.get('qrcode_key'), key);
      clock += 3000;
      if (++polls === 1) return Response.json({ code: 0, data: { code: 86090 } });
      return Response.json({ code: 0, data: { code: 0, refresh_token: 'must-not-save' } }, {
        headers: { 'set-cookie': 'SESSDATA=' + credential + '; Secure; HttpOnly' },
      });
    },
  });
  const launches = [];
  let finishCourse;
  const repositoryRoot = path.resolve(import.meta.dirname, '../..');
  const api = createAgentApi({ root, repositoryRoot, bilibiliSession:session, runnerFactory: store => {
    const runner = new HostRunner({store,repositoryRoot,bilibiliSession:session});
    const launch = runner.launch.bind(runner);
    runner.launch = (task,options) => { if (task.stage === 1) launches.push(task); return launch(task,options); };
    runner.methods = [{...bilibiliMethod, async read(source, runDir, signal, {session}) {
      if (!session.credential()) return {loginRequired:true};
      return {hasSubtitles:true,subtitleLabel:'B 站 AI 字幕',context:'已获得测试字幕。'};
    }}];
    const prepare = runner.prepareInput.bind(runner);
    runner.prepareInput = async (task,job,skipLogin) => {
      await prepare(task,job,skipLogin);
      if (!job.ready) return;
      runner.read(task.task_id);
      const result = await respond(job);
      runner.submit(task,{run_id:job.runId,result,agent_id:'fixture-'+task.stage});
    };
    const respond = async ({stage}) => {
      const {task, workspace, runId, prompt} = stage;
      if (task.stage === 2) {
        assert.equal(stage.agent.role,'topic_planner');
        assert.doesNotMatch(prompt,/已获得测试字幕|bilibili_subtitles|vd_source=fixture|课{10}/);
        assert.match(prompt,/示例课程内容/);
        const choices = Array.from({length:10},(_,i) => '选题 ' + i);
        return {kind:'candidate',summary:'选题',content:'可选题目',choices,choice_details:choices.map(t=>t+' 的解释'),artifacts:[]};
      }
      assert.equal(stage.agent.role,'material_reader');
      const video = task.course_material.startsWith('https://');
      if (video && !prompt.includes('已获得测试字幕')) {
        assert.match(prompt,/bilibili_subtitles/);
        return {kind:'bilibili_subtitles',summary:'请求字幕',content:'需原文',choices:[],artifacts:[]};
      }
      if (video) {
        assert.match(prompt,/已获得测试字幕/);
        assert.ok(!stage.schema.properties.kind.enum.includes('bilibili_subtitles'));
        await new Promise(resolve => {finishCourse = resolve;});
      }
      const file = video ? courseTranscriptPath(runId) : contentSummaryPath(runId);
      fs.writeFileSync(path.join(workspace,file), video ? '## 示例课程内容\n\n这是整理后的原话。\n\n## 主要观点\n\n这是下一段原话。' : '文档的核心结论。');
      return {kind:'candidate',summary:'资料已读取',content:'**内容名称**：测试课程名称\n**一句话介绍**：介绍示例的主要内容。\n\n## 内容大纲\n\n1. **示例课程内容**\n   示例说明如何复用资源。\n\n2. **主要观点**\n   复用能减少重复计算。',
        choices:[],artifacts:[file]};
    };
    return runner;
  }});
  const assets = path.join(repositoryRoot, 'console/public');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (await api.handle(req, res, url)) return;
    const file = path.join(assets, url.pathname === '/' ? 'live.html' : url.pathname);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
    const mime = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  server.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections(); server.close();
    await api.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const browser = await launch(await loadChromium(path.join(repositoryRoot, 'console')));
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1300, height: 820 } });
  await Promise.all([
    page.waitForResponse(response => response.url() === url + '/api/agent/session' && response.ok()),
    page.goto(url + '/#token=' + api.uiToken),
  ]);
  const panel = page.getByRole('complementary', { name: '登录 B 站获取字幕' });
  assert.equal(await panel.isVisible(), false);
  const request = page.getByLabel('制作要求（选填）');
  const material = page.getByLabel('输入资料', {exact:true});
  const overLimit = '课'.repeat(100_001);
  await request.fill(overLimit);
  await page.getByRole('button', { name: '整理资料' }).click();
  await page.waitForFunction(() => document.querySelector('#notice').textContent.includes('最多 10 万字'));
  assert.equal((await request.inputValue()).length, overLimit.length);
  assert.equal(api.store.list().length, 0);

  await request.fill('整理课程原文。');
  const source = '课'.repeat(90_000);
  const input = page.locator('#course-file');
  await input.setInputFiles({ name:'course.txt', mimeType:'text/plain', buffer:Buffer.from(source) });
  await page.waitForFunction(() => document.querySelector('#course-material').value.length > 90_000);
  assert.equal(await request.inputValue(), '整理课程原文。');
  const previousMaterial = await material.inputValue();
  await input.setInputFiles({ name:'second.txt', mimeType:'text/plain', buffer:Buffer.from('课'.repeat(11_000)) });
  await page.waitForFunction(() => document.querySelector('#notice').textContent.includes('最多 10 万字'));
  assert.equal(await material.inputValue(), previousMaterial);
  await request.fill('额外要求：用竖屏。');
  await page.locator('#source-files').setInputFiles({name:'example.bin',mimeType:'application/octet-stream',buffer:Buffer.from([0,255])});
  await page.getByRole('button', {name:'移除 example.bin'}).waitFor();

  await page.getByRole('button', { name: '整理资料' }).click();
  async function reviewMaterial() {
    await page.locator('#choices input[type="radio"]').first().waitFor({state:'attached'});
    await page.getByRole('button', {name:'✓ 资料输入'}).click();
  }
  await reviewMaterial();
  await page.getByRole('heading', { name: '内容大纲' }).waitFor();
  assert.equal(await panel.isVisible(), false);
  assert.equal(await page.getByText('已提交资料',{exact:true}).isVisible(), true);
  await page.getByText('已提交制作要求',{exact:true}).click();
  assert.equal(await page.locator('#course-requirements-body').innerText(), '额外要求：用竖屏。');
  await page.getByRole('heading', { name:'内容总结' }).waitFor();
  await page.locator('#course-transcript-body').getByText('文档的核心结论。').waitFor();
  assert.ok(launches[0].artifacts.some(a => a.filename === 'example.bin'));
  assert.equal(launches[0].request, '额外要求：用竖屏。');
  assert.equal(launches[0].course_material, 'course.txt\n' + source);
  await page.getByRole('button', { name: '新任务' }).click();
  const courseUrl = 'https://www.bilibili.com/video/BV1Be8X6RE2X/?spm_id_from=fixture&vd_source=fixture';
  await material.fill(courseUrl);
  assert.equal(await page.locator('#run-progress').isVisible(), false);
  assert.equal(await page.locator('#stage-workspace').isVisible(), false);
  await page.getByRole('button', { name: '整理资料' }).click();
  await panel.getByRole('img', { name: 'B 站登录二维码' }).waitFor();
  assert.ok(await panel.evaluate(element => Boolean(element.closest('#run-progress'))));
  assert.equal(await page.locator('.output-options').isVisible(), false);
  assert.equal(await panel.getByRole('heading', {name:'登录 B 站获取字幕'}).isVisible(), true);
  const courseSource = page.locator('#course-source');
  const selectedTask = page.locator('#task-list option:checked');
  assert.equal(await courseSource.isVisible(), false);
  await selectedTask.getByText(/^资料链接/).waitFor({state:'attached'});
  await panel.getByText('已扫码，请在手机上确认。').waitFor();
  await page.locator('#run-operation').getByText('已取得 B 站 AI 字幕', {exact:false}).waitFor();
  assert.equal(await page.locator('#candidate-empty').isVisible(), false);
  assert.equal(await courseSource.isVisible(), false);
  finishCourse();
  await reviewMaterial();
  await page.getByRole('heading', { name:'内容逐字稿' }).waitFor();
  await page.locator('#course-transcript-body').getByText('这是整理后的原话。').waitFor();
  await page.getByRole('heading', { name: '内容大纲' }).waitFor();
  assert.equal(await panel.isVisible(), false);
  assert.equal(await page.locator('#run-progress').isVisible(), false);
  assert.equal(await page.locator('#course-name').textContent(), '测试课程名称');
  assert.equal(await page.locator('#course-intro').innerText(), '介绍示例的主要内容。');
  assert.deepEqual(await page.locator('#candidate-content .chapter-link').allTextContents(),['示例课程内容','主要观点']);
  assert.deepEqual(await page.locator('#candidate-content .chapter-point').allTextContents(),['示例说明如何复用资源。','复用能减少重复计算。']);
  await page.locator('#candidate-content').getByRole('button',{name:'主要观点'}).click();
  assert.equal(await page.locator('#course-transcript-body h2:focus').innerText(),'主要观点');
  assert.equal(await selectedTask.textContent(), '测试课程名称 · 当前步骤已完成');
  assert.equal(launches[1].task_id, launches[2].task_id);
  assert.notEqual(launches[1].run_id, launches[2].run_id);
  assert.equal(launches[1].course_material, courseUrl);
  assert.equal(launches[2].course_material, courseUrl);
  assert.equal(launches[1].request, '');
  assert.equal(launches[2].request, '');
  const file = path.join(root, 'bilibili-session.json');
  const stored = fs.readFileSync(file, 'utf8');
  assert.equal(stored.includes('must-not-save'), false);
  assert.equal(stored.includes(credential), false);
  assert.equal(stored.includes('sessdata'), false);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(new BilibiliSession(root).credential().sessdata, credential);
  await page.getByRole('button', { name: '断开 B 站' }).click();
  await page.getByText('已断开 B 站登录。').waitFor();
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(path.join(root, 'bilibili-session.key')), false);
});
