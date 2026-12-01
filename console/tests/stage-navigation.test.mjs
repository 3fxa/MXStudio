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
    task_id:taskId, workflow:'codex-materials-v1', request:'https://www.bilibili.com/video/BV1BbKw6XEWq/?p=2', status:'waiting',
    stage:3, revision:3, updated_at:new Date().toISOString(), formats:['portrait'],
    decisions:[{stage:1,candidate_id:'candidate-1'},{stage:2,candidate_id:'candidate-2',choice:'选题二'}],
    candidates, candidate:candidates[2], events:[],
  };
  const requests = [];
  const server = http.createServer((req,res) => {
    const url = new URL(req.url, 'http://localhost');
    const request = {method:req.method,path:url.pathname};
    requests.push(request);
    if ([`/api/tasks/${taskId}/feedback`, `/api/tasks/${taskId}/approve`].includes(url.pathname) && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        request.body = JSON.parse(body);
        res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify({task}));
      });
      return;
    }
    if (url.pathname === '/api/agent/session') return res.end(JSON.stringify({providers:[{available:true,version:'fixture'}]}));
    if (url.pathname === '/api/tasks') return res.end(JSON.stringify({tasks:[task]}));
    if (url.pathname === `/api/tasks/${taskId}`) return res.end(JSON.stringify({task}));
    if (url.pathname === transcriptRoute) return res.end(transcript);
    if (url.pathname === `/api/tasks/${taskId}/chat`) return res.end(JSON.stringify({messages:[],running:false,workspace:{content:'草稿保持',version:1}}));
    if (url.pathname === `/api/tasks/${taskId}/events`) {
      res.writeHead(200, {'Content-Type':'text/event-stream'});
      res.write(': connected\n\n');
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
  const page = await browser.newPage();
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
  assert.equal(await page.getByText('编辑草稿 / 与 Codex 对话').isVisible(),false);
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
  assert.equal(await feedback.getByRole('combobox').count(), 0);
  assert.equal(await feedback.locator('details').count(), 0);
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

  const choices = Array.from({ length: 5 }, (_, i) => `选题 ${i + 1}`);
  const knowledge = choices.map((_, i) => `一句话说明知识点 ${i + 1}。`);
  const tags = ['推荐首选 · 反直觉爆点', '划边界 · 悬念追问', '荒诞反差', '拆错觉', '避大坑'];
  const sources = choices.map((_, index) => `第二课 ${30 + index}:00–${31 + index}:00`);
  const topics = { ...candidate(2, '简短的选题说明', choices), choice_details: knowledge, choice_tags: tags, choice_sources: sources };
  Object.assign(task, { stage: 2, status: 'waiting', candidates: [candidates[0], topics], candidate: topics, decisions: task.decisions.slice(0, 1) });
  await page.reload();
  await currentStep.filter({ hasText: '选题' }).waitFor();
  const list = page.locator('#choices');
  await list.locator('.topic-card-reason').first().waitFor();
  assert.equal(await list.getByRole('radio').count(), 5);
  assert.deepEqual(await list.locator('.topic-card-reason').allTextContents(), knowledge);
  assert.equal(await content.isVisible(), false);
  assert.deepEqual(await list.locator('.topic-badge').allTextContents(), tags);
  assert.deepEqual(await list.locator('.topic-card-source').allTextContents(), sources);
  await list.getByRole('radio', { name: '选题 5', exact: true }).check();
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/approve') && response.request().method() === 'POST'),
    page.getByRole('button', { name: '确认并继续' }).click(),
  ]);
  assert.equal(requests.find(request => request.path.endsWith('/approve')).body.choice, '选题 5');

  const materials = candidate(9, '材料包已生成');
  materials.artifacts = ['copy-xhs.md', 'video-portrait.mp4', 'MXStudio.zip'].map(path => ({path, sha256:'e'.repeat(64)}));
  Object.assign(task, { stage: 9, candidate: materials });
  await page.reload();
  await page.getByRole('button', { name:'下载完整材料包 ZIP' }).waitFor();
  assert.deepEqual(await page.locator('#artifacts button').allTextContents(), ['video-portrait.mp4', '下载完整材料包 ZIP']);
});
