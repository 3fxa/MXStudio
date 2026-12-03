import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { loadChromium, launch } from '../../vendor/skills/motion-showreel/scripts/lib/browser.mjs';
import { courseTranscriptPath } from '../public/production-workflow.mjs';

const consoleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(consoleRoot, 'public');
const taskId = '25b3902c-bad7-4001-b1db-4173432cb243';
const candidate = (stage, content, choices = []) => ({
  candidate_id:`candidate-${stage}`, stage, revision:stage, summary:`阶段 ${stage}`,
  content, choices, artifacts:[], sha256:'a'.repeat(64),
});

test('previous stages can be browsed without approving or losing the current stage', async t => {
  const topicMarkdown = [
    '### 选题结果',
    '',
    '- **课程出处** 00:19:11',
    '- `<pad>` 与 `ignore_index`，[交叉熵文档](https://docs.pytorch.org/docs/stable/)',
    '',
    '[无效链接](javascript:alert%281%29)',
    '',
    '<img src="/candidate-image.png" onerror="window.candidateImageError = true">',
  ].join('\n');
  const candidates = [candidate(1,'课程输入内容\n\n## 来源\n\n课程原文\n\n## 制作要求\n\n保留字幕'),candidate(2,topicMarkdown,['选题一','选题二']),candidate(3,'当前研究计划')];
  candidates[2].artifacts = [{ path:'research-plan.md', sha256:'d'.repeat(64) }];
  const course = candidates[0];
  course.run_id = '602926fe-528c-4ab0-859f-7d05b669ef31';
  course.artifacts = [
    { path:courseTranscriptPath(course.run_id), sha256:'b'.repeat(64) },
    { path:'course.zh.srt', sha256:'c'.repeat(64) },
  ];
  const transcriptRoute = `/api/tasks/${taskId}/artifacts/${course.candidate_id}/${course.artifacts[0].sha256}`;
  const transcript = '## 缓存命中\n\n这是一段整理后的原话。\n\n这是下一段原话。\n\n<img src="/transcript-image.png" onerror="alert(1)">';
  const task = {
    task_id:taskId, workflow:'codex-materials-v1', request:'https://www.bilibili.com/video/BV1BbKw6XEWq/?p=2', status:'waiting', run_id:'current-run',
    stage:3, revision:3, updated_at:new Date().toISOString(), formats:['portrait'],
    decisions:[{stage:1,candidate_id:'candidate-1'},{stage:2,candidate_id:'candidate-2',choice:'选题二'}],
    candidates, candidate:candidates[2], events:[],
  };
  const publishing = {
    title:'缓存为什么有用？',
    content:'按需读取缓存。\n\n' + '保留这段详细正文。'.repeat(220),
    cover:{path:'cover.png', sha256:'b'.repeat(64)},
    video:{path:'video-portrait.mp4', sha256:'c'.repeat(64)},
  };
  const requests = [];
  let eventStream, fork, refreshFailures = 0, failReveal = false;
  const server = http.createServer((req,res) => {
    const url = new URL(req.url, 'http://localhost');
    const request = {method:req.method,path:url.pathname};
    requests.push(request);
    if (['feedback','approve','retry','fork','reveal-artifact'].some(action => url.pathname === `/api/tasks/${taskId}/${action}`) && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        request.body = JSON.parse(body);
        if (url.pathname.endsWith('/reveal-artifact')) {
          res.writeHead(failReveal ? 503 : 200, {'Content-Type':'application/json'});
          return res.end(JSON.stringify(failReveal ? {error:'文件夹未打开'} : {opened:true}));
        }
        if (url.pathname.endsWith('/retry')) {
          Object.assign(task,{stage:2,status:'running',candidate:null,decisions:task.decisions.slice(0,1)});
        }
        res.setHeader('Content-Type','application/json');
        if (url.pathname.endsWith('/fork') && fork?.task_id !== request.body.client_request_id) {
          fork = { ...task, task_id:request.body.client_request_id, stage:2, run_id:'fork-run', status:'running',
            candidate:null, candidates:[course], decisions:task.decisions.slice(0,1),
            provenance:{kind:'fork',parent_task_id:taskId,fork_stage:2} };
        }
        res.end(JSON.stringify({task:url.pathname.endsWith('/fork') ? fork : task}));
      });
      return;
    }
    if (url.pathname === '/api/agent/session') return res.end(JSON.stringify({providers:[{available:true,version:'fixture'}]}));
    if (url.pathname === '/api/tasks') return res.end(JSON.stringify({tasks:fork ? [task,fork] : [task]}));
    if (url.pathname === `/api/tasks/${taskId}`) {
      if (refreshFailures > 0) {
        refreshFailures--;
        res.writeHead(503, {'Content-Type':'application/json'});
        return res.end(JSON.stringify({error:'临时刷新失败'}));
      }
      return res.end(JSON.stringify({task}));
    }
    if (fork && url.pathname === `/api/tasks/${fork.task_id}`) return res.end(JSON.stringify({task:fork}));
    if (url.pathname === transcriptRoute) return res.end(transcript);
    if (url.pathname === `/api/tasks/${taskId}/publishing-materials/candidate-9`) return res.end(JSON.stringify(publishing));
    if (url.pathname === `/api/tasks/${taskId}/chat`) return res.end(JSON.stringify({messages:[],running:false,workspace:{content:'草稿保持',version:1}}));
    if (url.pathname === `/api/tasks/${taskId}/events` || (fork && url.pathname === `/api/tasks/${fork.task_id}/events`)) {
      res.writeHead(200, {'Content-Type':'text/event-stream'});
      res.write(': connected\n\n');
      eventStream = res;
      return;
    }
    const relative = url.pathname === '/' ? 'live.html' : url.pathname.slice(1);
    const file = path.resolve(publicRoot,relative);
    if (!file.startsWith(publicRoot+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404); res.end(); return;
    }
    const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'};
    res.writeHead(200, {'Content-Type':mime[path.extname(file)] || 'application/octet-stream'});
    fs.createReadStream(file).pipe(res);
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const browser = await launch(await loadChromium(consoleRoot));
  t.after(() => browser.close());
  const page = await browser.newPage({permissions:['clipboard-read', 'clipboard-write']});
  await page.goto(`http://127.0.0.1:${server.address().port}/?task=${taskId}#token=test-token`);
  const currentStep = page.locator('#steps [aria-current="step"]');
  await currentStep.filter({ hasText: '研究与计划' }).waitFor();
  await page.getByRole('button',{name:'✓ 课程输入'}).click();
  assert.match(await currentStep.textContent(), /课程输入$/);
  const content = page.locator('#candidate-content');
  assert.equal(await content.isVisible(),false);
  assert.equal(await page.locator('#candidate-summary').isVisible(),false);
  assert.equal(await page.locator('#artifacts button').count(), 0);
  const sourceInput = page.getByRole('textbox', {name:'课程输入', exact:true});
  assert.equal(await sourceInput.inputValue(), task.request);
  assert.equal(await sourceInput.evaluate(input => input.readOnly), true);
  await sourceInput.click();
  assert.equal(await sourceInput.evaluate(input => getComputedStyle(input).outlineStyle), 'none');
  const reader = page.getByRole('region', { name:'课程整理结果' });
  assert.equal(await reader.getByRole('heading', {name:'课程逐字稿'}).count(), 0);
  await reader.getByRole('heading', { name:'缓存命中' }).waitFor();
  assert.deepEqual(await reader.locator('p').allTextContents(), ['这是一段整理后的原话。', '这是下一段原话。']);
  assert.equal(await reader.locator('img, [onerror]').count(), 0);
  assert.equal(requests.some(request => request.path === '/transcript-image.png'), false);
  assert.equal(await page.locator('#candidate-expand').count(),0);
  await page.getByRole('button',{name:'✓ 选题'}).click();
  assert.match(await currentStep.textContent(), /选题$/);
  assert.equal(await reader.isVisible(),false);
  assert.equal(await sourceInput.isVisible(), false);
  assert.equal(await page.locator('#candidate-summary').isVisible(),true);
  assert.equal(await content.locator('h3').textContent(),'选题结果');
  assert.equal(await content.locator('ul > li').count(),2);
  assert.equal(await content.locator('strong').textContent(),'课程出处');
  assert.deepEqual(await content.locator('code').allTextContents(),['<pad>','ignore_index']);
  const link = content.getByRole('link',{name:'交叉熵文档'});
  assert.equal(await link.getAttribute('href'),'https://docs.pytorch.org/docs/stable/');
  assert.equal(await link.getAttribute('target'),'_blank');
  assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
  assert.equal(await content.getByRole('link',{name:'无效链接'}).count(),0);
  assert.equal(await content.locator('img, [onerror]').count(),0);
  assert.equal(requests.some(request=>request.path === '/candidate-image.png'),false);
  assert.equal(await page.getByText('编辑草稿 / 与 Hermes 对话').isVisible(),false);
  assert.equal(await page.getByText('执行动态').isVisible(),false);
  assert.equal(await page.locator('#choices').getByText('选题二').isVisible(),true);
  assert.equal(await page.locator('#choices input[value="选题二"]').isChecked(),true);
  assert.equal(await page.locator('#choices input[value="选题一"]').isDisabled(),true);
  assert.equal(await page.locator('#approve-form button').isVisible(),false);
  await page.getByRole('button',{name:'03 研究与计划'}).click();
  assert.match(await currentStep.textContent(), /研究与计划$/);
  assert.equal(await content.locator('p').textContent(),'当前研究计划');
  assert.equal(await page.locator('#artifacts button').count(), 0);
  assert.equal(await page.locator('#approve-form').isVisible(),true);
  assert.equal(requests.some(request=>request.method === 'POST'),false);
  await page.getByRole('button',{name:'✓ 选题'}).click();
  const feedback = page.locator('#feedback-form');
  assert.equal(await feedback.getByRole('combobox').isVisible(), false);
  assert.equal(await feedback.locator('details').getAttribute('open'), null);
  const feedbackInput = feedback.getByRole('textbox', {name:'修改意见'});
  const initialHeight = await feedbackInput.evaluate(input => input.clientHeight);
  assert.equal(await feedbackInput.evaluate(input => getComputedStyle(input).resize), 'none');
  await feedbackInput.fill(Array(5).fill('修改意见').join('\n'));
  const expandedHeight = await feedbackInput.evaluate(input => input.clientHeight);
  assert.ok(expandedHeight > initialHeight);
  await feedbackInput.fill(Array(20).fill('修改意见').join('\n'));
  assert.ok(await feedbackInput.evaluate(input => input.scrollHeight > input.clientHeight));
  await feedbackInput.fill('选题请更面向新手');
  assert.equal(await feedbackInput.evaluate(input => input.clientHeight), initialHeight);
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/feedback') && response.request().method() === 'POST'),
    feedback.getByRole('button', {name:'发送', exact:true}).click(),
  ]);
  const sent = requests.find(request=>request.path.endsWith('/feedback') && request.method === 'POST');
  assert.equal(sent.body.message,'选题请更面向新手');
  assert.equal(sent.body.target_stage,2);
  assert.equal(sent.body.revision,3);
  const postsBeforeDemo = requests.filter(request => request.method === 'POST').length;
  await page.getByRole('button', {name:'查看演示'}).click();
  assert.equal(await sourceInput.inputValue(), 'https://example.com/courses/kv-cache');
  await reader.getByText('今天我们讲大模型生成文字时的一项优化', {exact:false}).waitFor();
  const steps = page.getByRole('navigation', { name:'创作流程' });
  const workspace = page.locator('#stage-workspace');
  await page.setViewportSize({ width:1440, height:900 });
  const sidebarSteps = await steps.boundingBox();
  assert.ok(sidebarSteps.x + sidebarSteps.width <= (await workspace.boundingBox()).x);
  await page.setViewportSize({ width:720, height:900 });
  const topSteps = await steps.boundingBox();
  assert.ok(topSteps.y + topSteps.height <= (await workspace.boundingBox()).y);
  assert.ok(await steps.getByRole('button').evaluateAll(buttons => buttons.every(button => {
    const bounds = button.getBoundingClientRect();
    return bounds.width > 0 && bounds.left >= 0 && bounds.right <= document.documentElement.clientWidth;
  })));
  await page.getByRole('button', {name:'确认逐字稿，开始选题'}).click();
  assert.equal(await page.locator('#choices .topic-card').count(), 5);
  await page.getByRole('button', {name:'确认并继续'}).click();
  assert.equal(await feedback.isVisible(), true);
  assert.equal(await content.locator('ol > li').count(), 5);
  await feedbackInput.fill('把示例讲得更清楚');
  await feedback.getByRole('button', {name:'发送', exact:true}).click();
  await page.getByText('已收到示例修改意见。').waitFor();
  await page.locator('#steps').getByRole('button', {name:/视频制作/}).click();
  assert.equal(await page.locator('#motion-frame').isVisible(), true);
  assert.equal(await page.locator('#video-steps button').count(), 4);
  assert.equal(await page.locator('#video-side #feedback-form').isVisible(), true);
  await page.getByRole('button', {name:'预览扁平插画风格'}).click();
  assert.match(await page.locator('#motion-frame').getAttribute('src'), /style=paper/);
  await page.getByRole('button', {name:'确认风格，生成关键帧'}).click();
  await page.locator('#keyframes img').first().waitFor();
  assert.equal(await page.locator('#keyframes figure').count(), 6);
  await page.getByRole('button', {name:'确认关键帧，制作视频'}).click();
  await page.getByRole('button', {name:'进入整片预览'}).click();
  await page.getByRole('button', {name:'确认预览，生成材料包'}).click();
  const demoDownload = page.waitForEvent('download');
  await page.getByRole('button', {name:'下载完整材料包 ZIP'}).click();
  assert.equal((await demoDownload).suggestedFilename(), 'MXStudio.zip');
  assert.equal(requests.filter(request => request.method === 'POST').length, postsBeforeDemo);
  await page.getByRole('button',{name:'返回工作台'}).click();
  await currentStep.filter({ hasText: '研究与计划' }).waitFor();
  assert.match(await currentStep.textContent(), /研究与计划$/);
  assert.equal(await page.locator('#feedback-form').isVisible(),true);

  await page.getByRole('button',{name:'✓ 选题'}).click();
  const forkButton = page.getByRole('button',{name:'从此步骤分叉'});
  const form = page.locator('#feedback-form');
  const fields = ['#feedback','#shot','#time','#motion-revision'].map(selector => form.locator(selector));
  const draft = ['只修改原任务的开头','s-original','12.5','original-preview'];
  await form.locator('.feedback-options').evaluate(element => { element.open = true; });
  for (const [i, field] of fields.entries()) await field.fill(draft[i]);
  page.once('dialog', dialog => dialog.accept());
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/fork')),
    forkButton.click(),
  ]);
  await page.waitForFunction(id => document.querySelector('#task-list').value === id, fork.task_id);
  assert.equal(new URL(page.url()).searchParams.get('task'), fork.task_id);
  assert.equal((await page.locator('#task-list option:checked').textContent()).startsWith('分叉 · '),true);
  const forkRequest = requests.find(request => request.path.endsWith('/fork')).body;
  assert.equal(forkRequest.run_id,'current-run');
  assert.equal(forkRequest.revision,3);
  assert.equal(forkRequest.target_stage,2);
  assert.equal(task.stage,3);
  assert.equal(task.status,'waiting');
  assert.deepEqual(await Promise.all(fields.map(field => field.inputValue())), ['','','','']);
  await page.locator('#task-list').selectOption(taskId);
  await currentStep.filter({ hasText:'研究与计划' }).waitFor();
  await page.getByRole('button',{name:'✓ 选题'}).click();
  assert.deepEqual(await Promise.all(fields.map(field => field.inputValue())), draft);
  await form.locator('#target-stage').selectOption('1');
  assert.deepEqual(await Promise.all(fields.map(field => field.inputValue())), ['','','','']);
  await form.locator('#target-stage').selectOption('2');
  assert.deepEqual(await Promise.all(fields.map(field => field.inputValue())), draft);

  await page.route('**/fork', async route => {
    await route.fetch();
    await route.abort();
  });
  page.once('dialog', dialog => dialog.accept());
  await forkButton.click();
  await page.locator('#notice:not(:empty)').waitFor();
  const unacknowledgedFork = fork.task_id;
  assert.notEqual(unacknowledgedFork, forkRequest.client_request_id);
  await page.unroute('**/fork');
  await page.reload();
  await currentStep.filter({ hasText:'研究与计划' }).waitFor();
  await page.getByRole('button',{name:'✓ 选题'}).click();
  page.once('dialog', dialog => dialog.accept());
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/fork')), forkButton.click()]);
  await page.waitForFunction(id => document.querySelector('#task-list').value === id, unacknowledgedFork);
  const forkIds = requests.filter(request => request.path.endsWith('/fork')).map(request => request.body.client_request_id);
  assert.deepEqual(forkIds, [forkRequest.client_request_id, unacknowledgedFork, unacknowledgedFork]);
  await page.locator('#task-list').selectOption(taskId);
  await currentStep.filter({ hasText:'研究与计划' }).waitFor();
  await page.getByRole('button',{name:'✓ 选题'}).click();
  const retry = page.getByRole('button',{name:'重试此步骤'});
  let confirmation;
  page.once('dialog',async dialog => { confirmation = dialog.message(); await dialog.dismiss(); });
  await retry.click();
  assert.match(confirmation,/重试「选题」/);
  assert.ok(!requests.some(request => request.path.endsWith('/retry')));
  page.once('dialog',dialog => dialog.accept());
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/retry')),
    retry.click(),
  ]);
  await page.locator('#run-stage').getByText(/正在执行/).waitFor();
  assert.deepEqual(requests.find(request => request.path.endsWith('/retry')).body,{run_id:'current-run',revision:3,target_stage:2});
  assert.equal(await page.locator('#approve-form').isVisible(),false);

  const choices = Array.from({ length: 10 }, (_, i) => `选题 ${i + 1}`);
  const knowledge = choices.map((_, i) => `一句话说明知识点 ${i + 1}。`);
  const tags = choices.map((_, index) => index === 0 ? '推荐首选 · 反直觉爆点' : '拆错觉');
  const sources = choices.map((_, index) => `第二课 ${30 + index}:00–${31 + index}:00`);
  const topics = { ...candidate(2, '简短的选题说明', choices), choice_details: knowledge, choice_tags: tags, choice_sources: sources };
  Object.assign(task, { stage: 2, status: 'waiting', candidates: [candidates[0], topics], candidate: topics, decisions: task.decisions.slice(0, 1) });
  await page.reload();
  await currentStep.filter({ hasText: '选题' }).waitFor();
  const list = page.locator('#choices');
  await list.locator('.topic-card-reason').first().waitFor();
  assert.equal(await list.getByRole('radio').count(), 10);
  assert.deepEqual(await list.locator('.topic-card-reason').allTextContents(), knowledge);
  assert.equal(await content.isVisible(), false);
  assert.deepEqual(await list.locator('.topic-badge').allTextContents(), tags);
  assert.deepEqual(await list.locator('.topic-card-source').allTextContents(), sources);
  await list.getByRole('radio', { name: '选题 10', exact: true }).check();
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/approve') && response.request().method() === 'POST'),
    page.getByRole('button', { name: '确认并继续' }).click(),
  ]);
  assert.equal(requests.find(request => request.path.endsWith('/approve')).body.choice, '选题 10');

  const at = new Date().toISOString();
  const event = (event_id, type, message, run_id = 'live-run') => ({event_id,type,message,run_id,at});
  task.events = [
    event(1,'progress','过期运行的操作','old-run'),
    event(2,'started'),
    event(3,'progress','正在请求模型，等待响应'),
  ];
  Object.assign(task,{stage:3,run_id:'live-run',status:'running',candidate:null});
  task.decisions.push({stage:2,candidate_id:topics.candidate_id,choice:'选题 10'});
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/events')),
    page.reload(),
  ]);
  await page.locator('#run-stage').getByText('正在执行 · 研究与计划').waitFor();
  assert.equal(await page.locator('#run-topic').textContent(),'选题 · 选题 10');
  await page.locator('#run-operation').getByText('正在请求模型，等待响应').waitFor();
  await page.waitForFunction(() => document.querySelector('#run-timing').textContent.includes('最近活动'));
  await page.getByRole('button',{name:'✓ 课程输入'}).click();
  assert.equal(await page.locator('#run-stage').textContent(),'正在执行 · 研究与计划');
  const nextEvent = event(4,'progress','正在读取资料 · 课程逐字稿');
  task.events.push(nextEvent);
  eventStream.write(`data: ${JSON.stringify(nextEvent)}\n\n`);
  await page.locator('#run-operation').getByText(nextEvent.message).waitFor();
  assert.match(await page.locator('#run-history').textContent(),/正在请求模型/);
  assert.doesNotMatch(await page.locator('#run-progress').textContent(),/过期运行/);
  task.status = 'waiting';
  task.candidate = candidate(3,'新的研究计划');
  const completed = event(5,'candidate');
  task.events.push(completed);
  refreshFailures = 1;
  eventStream.write(`data: ${JSON.stringify(completed)}\n\n`);
  await page.locator('#notice').getByText('临时刷新失败').waitFor();
  assert.equal(await page.locator('#run-progress').isVisible(), true);
  await page.locator('#run-progress').waitFor({state:'hidden'});
  assert.equal(await page.locator('#notice').textContent(), '');

  // A reconnect must synchronize state even when the stream has no new event to replay.
  Object.assign(task, {status:'running',candidate:null});
  task.events.push(event(6,'started'));
  const reconnected = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/events'));
  eventStream.end();
  const response = await reconnected;
  assert.equal(new URL(response.url()).searchParams.get('after'), '5');
  await page.locator('#run-progress').waitFor({state:'visible'});
  const materials = candidate(9, '材料包已生成');
  materials.artifacts = ['copy-xhs.md', 'video-portrait.mp4', 'MXStudio.zip'].map(path => ({path, sha256:'e'.repeat(64)}));
  Object.assign(task, { stage: 9, candidate: materials });
  await page.reload();
  await page.getByRole('button', { name:'下载完整材料包 ZIP' }).waitFor();
  assert.deepEqual(await page.locator('#artifacts button').allTextContents(), ['video-portrait.mp4', '下载完整材料包 ZIP']);

  materials.artifacts = [publishing.cover, publishing.video, {path:'MXStudio.zip', sha256:'e'.repeat(64)}];
  Object.assign(task, {platforms:['xhs'], status:'waiting', candidates:[...task.candidates, materials]});
  await page.reload();
  await currentStep.filter({hasText:'发布材料'}).waitFor();
  const publishingPanel = page.getByRole('region', {name:'小红书发布材料'});
  const title = publishingPanel.getByRole('button', {name:'复制标题'});
  await title.click();
  await publishingPanel.getByRole('status').getByText('已复制标题').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), publishing.title);
  const body = publishingPanel.getByRole('button', {name:'复制正文'});
  await body.press('Enter');
  await publishingPanel.getByRole('status').getByText('已复制正文').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), publishing.content);
  assert.equal(await publishingPanel.locator('.publication-copy').count(), 1);
  assert.equal(await publishingPanel.getByRole('button').count(), 4);
  assert.equal(await page.locator('#artifacts button').count(), 0);
  assert.equal(await content.isVisible(), false);

  const cover = publishingPanel.getByRole('button', {name:'打开封面所在文件夹'});
  const video = publishingPanel.getByRole('button', {name:'打开视频所在文件夹'});
  await cover.click();
  await publishingPanel.getByRole('status').getByText('已打开封面所在文件夹').waitFor();
  await video.click();
  await publishingPanel.getByRole('status').getByText('已打开视频所在文件夹').waitFor();
  assert.deepEqual(requests.filter(item => item.path.endsWith('/reveal-artifact')).map(item => item.body), [
    {candidate_id:materials.candidate_id, sha256:publishing.cover.sha256},
    {candidate_id:materials.candidate_id, sha256:publishing.video.sha256},
  ]);
  failReveal = true;
  await video.click();
  await publishingPanel.getByRole('status').getByText('暂时无法打开视频所在文件夹，请重试。').waitFor();
  assert.equal(await video.isEnabled(), true);

  task.decisions.push({stage:9, candidate_id:materials.candidate_id});
  Object.assign(task, {platforms:['xhs', 'bili'], status:'complete', candidate:null});
  await page.reload();
  await title.waitFor();
  assert.deepEqual(await page.locator('#artifacts button').allTextContents(), ['下载完整材料包 ZIP']);
  assert.equal(await page.locator('#approve-form').isVisible(),false);
});
