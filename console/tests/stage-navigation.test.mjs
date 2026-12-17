import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { loadChromium, launch } from '../../vendor/motion-showreel/scripts/lib/browser.mjs';
import { createProgressServer, updateProgress } from '../../vendor/motion-showreel/scripts/lib/editor-progress.mjs';
import { createEditorServer } from '../../vendor/motion-showreel/scripts/editor.mjs';
import { adaptWorkbenchEditor, createMotionProject, createSceneEditor } from '../scripts/motion-project.mjs';
import { courseTranscriptPath, workflow } from '../public/production-workflow.mjs';

const consoleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(consoleRoot, 'public');
const taskId = '25b3902c-bad7-4001-b1db-4173432cb243';
const candidate = (stage, content, choices = []) => ({
  candidate_id:`candidate-${stage}`, stage, revision:stage, summary:`阶段 ${stage}`,
  content, choices, artifacts:[], sha256:'a'.repeat(64),
});

async function samplePlayers(t, shots) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-key-shots-'));
  const playback = () => ({rate:1, editable:true});
  const server = await createProgressServer(root, {}, (directory, options) =>
    createSceneEditor(createEditorServer, directory, {...options, readOnly:true, playbackSettings:playback}));
  t.after(async () => { await server.close(); fs.rmSync(root, {recursive:true, force:true}); });
  adaptWorkbenchEditor(server.server, ['/', '/progress'], playback);
  fs.writeFileSync(path.join(root, 'scene.js'), 'export function createScene({ctx}) {return {render(t) {ctx.fillRect(t,0,20,20);}}}');
  const plan = {schema_version:2, engine:'mx-studio', width:96, height:128, fps:4, scene:'scene.js', assets:[],
    shots:shots.map(({name}) => ({name, seconds:4, captions:[[0,4,name]]}))};
  for (const [index, shot] of shots.entries()) {
    const directory = `.showreel-progress/revisions/${shot.preview.id}/project`;
    Object.assign(shot.preview, {directory, shot:shot.id, name:shot.name, stage:'scenes', final:false});
    createMotionProject(path.join(root, directory), root, plan, {start:index * 4, shots:[plan.shots[index]]});
  }
  updateProgress(root, {stage:'scenes', status:'waiting'}, {shots});
  return server.url;
}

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
  const longSection = heading => Array.from({length:40}, (_, index) => `### ${heading} ${index + 1}`).join('\n\n');
  const candidates = [
    candidate(1,'**标题**：缓存入门\n**课程结构**：\n- 缓存命中的判断\n\n'+longSection('课程内容')+'\n\n**资料缺口**：无\n\n## 来源\n\n课程原文\n\n## 制作要求\n\n保留字幕'),
    candidate(2,topicMarkdown,['选题一','选题二']),
    candidate(4,'回应返修意见，详见附件 narration.md'),
  ];
  candidates[2].artifacts = [{ path:'narration.md', sha256:'d'.repeat(64) }];
  const course = candidates[0];
  course.run_id = '602926fe-528c-4ab0-859f-7d05b669ef31';
  course.artifacts = [
    { path:courseTranscriptPath(course.run_id), sha256:'b'.repeat(64) },
    { path:'course.zh.srt', sha256:'c'.repeat(64) },
  ];
  const transcriptRoute = `/api/tasks/${taskId}/artifacts/${course.candidate_id}/${course.artifacts[0].sha256}`;
  const transcript = '# 课程原名\n\n**来源**：旧课程附件  \n**字幕数据**：内部字幕数据\n\n---\n\n## 缓存命中\n\n这是一段整理后的原话。\n\n这是下一段原话。\n\n<img src="/transcript-image.png" onerror="alert(1)">\n\n' + longSection('转录段落');
  const planRoute = `/api/tasks/${taskId}/artifacts/${candidates[2].candidate_id}/${candidates[2].artifacts[0].sha256}`;
  const tableDescription = '技术小白和泛技术开发者可以通过 GPU 缓存示例理解数据如何分块，以及为什么减少从显存搬运数据能加快计算。'.repeat(5);
  const tableIdentifier = 'long_gpu_cache_identifier_'.repeat(12);
  const researchPlan = [
    '## 讲述顺序',
    '',
    '用接龙解释缓存。',
    '',
    '- 对比首次生成和接着生成。',
    '',
    '| 项目 | 内容 |',
    '| --- | --- |',
    `| **目标观众** | ${tableDescription} |`,
    `| 术语 | \`${tableIdentifier}\` |`,
    '| 核心问题 | 为什么要分块？<br>为什么分块会更快？ |',
    '',
    longSection('研究笔记'),
  ].join('\n');
  const task = {
    task_id:taskId, workflow, request:'https://www.bilibili.com/video/BV1BbKw6XEWq/?p=2', status:'waiting', run_id:'current-run',
    stage:4, revision:3, updated_at:new Date().toISOString(), formats:['portrait'],
    decisions:[{stage:1,candidate_id:'candidate-1'},{stage:2,candidate_id:'candidate-2',choice:'选题二'}],
    candidates, candidate:candidates[2], events:[],
  };
  const publication = {
    title:'缓存为什么能让推理更快？',
    content:[...Array.from({length:18}, (_, index) => `用接龙理解缓存的第 ${index + 1} 段讲解。`), '#AI入门 #缓存'].join('\n\n'),
    cover:{path:'cover.png', sha256:'c'.repeat(64)},
    video:{path:'video-portrait.mp4', sha256:'f'.repeat(64)},
  };
  const requests = [];
  const narrationId = '6e511d8a-ad44-4c98-a593-79d43c44ca26';
  const importedNarration = '# 缓存示例\r\n\r\n记住已经处理的信息，就可以少做一次重复计算。\r\n';
  const importedRoute = `/api/tasks/${taskId}/inputs/${narrationId}`;
  const generatedNarration = candidate(4, '生成说明，稿件在附件中。');
  generatedNarration.artifacts = [{path:'narration.md', sha256:'a'.repeat(64)}];
  const generatedRoute = `/api/tasks/${taskId}/artifacts/${generatedNarration.candidate_id}/${generatedNarration.artifacts[0].sha256}`;
  const generatedScript = '## 缓存讲解\n\n从缓存读取已经算好的结果。\n\n下一次请求可以沿用这次的结果。';
  const exported = candidate(9, '视频已导出');
  exported.artifacts = [
    {path:'video-portrait_3_4.mp4', sha256:'e'.repeat(64)},
    {path:'MXStudio-project.zip', sha256:'d'.repeat(64)},
  ];
  const packageFile = {path:'MXStudio.zip', sha256:'1'.repeat(64)};
  const delivered = candidate(10, '发布材料已生成');
  delivered.artifacts = [publication.cover, exported.artifacts[0], packageFile, {path:'copy-xhs.md', sha256:'0'.repeat(64)}];
  const attachmentRoute = (result, file) => `/api/tasks/${taskId}/artifacts/${result.candidate_id}/${file.sha256}`;
  const reviewedRevision = '1000-0123abcd';
  const reviewedMotion = `/motion/scene/index.html?revision=${reviewedRevision}`;
  const shots = ['问题引入', '核心机制', '结构对比'].map((name,index) => ({
    name, id:'s' + (index + 1), preview:{id:`100${index}-0123abcd`},
  }));
  let sampleUrl;
  const sample = {...candidate(6, '关键镜头就绪'), run_id:'video-run', model:'gpt-6-luna',
    motion_revisions:{portrait_3_4:'1003-0123abcd'}, artifacts:[{path:'motion/video-run/storyboard.md',sha256:'f'.repeat(64)}],
    narration_revision:{version:2,content:'用一个例子解释缓存命中。'}};
  let eventStream, refreshFailures = 0, failReveal = false;
  const server = http.createServer((req,res) => {
    const url = new URL(req.url, 'http://localhost');
    const request = {method:req.method,path:url.pathname};
    requests.push(request);
    const creating = url.pathname === '/api/tasks' && req.method === 'POST';
    if (creating || (['feedback','approve','continue','reveal-artifact'].some(action => url.pathname === `/api/tasks/${taskId}/${action}`) && req.method === 'POST')) {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        request.body = JSON.parse(body);
        res.setHeader('Content-Type','application/json');
        if (creating) Object.assign(task, {
          stage:4, status:'complete', run_id:null, revision:0, decisions:[], candidates:[], candidate:null, accepted:[], events:[], error:null,
          request:request.body.request, formats:[], platforms:[], next:{goal:'video', stage:7},
          plan:{start_from:'narration', goal:'narration', progression:'manual', steps:[], review_points:[]},
          artifacts:[{artifact_id:narrationId, type:'narration', source:'user', version:1}],
        });
        if (url.pathname.endsWith('/continue') && task.stage === 4) {
          Object.assign(task, {stage:6, video_flow:'mx-studio-key-shots', status:'running', run_id:'video-run',
            execution_model:'gpt-6-luna', revision:1, formats:request.body.formats, next:null});
          Object.assign(task.plan, {goal:'video', steps:[6,7,8,9], review_points:request.body.review_points});
        } else if (url.pathname.endsWith('/continue') && task.stage === 9) {
          Object.assign(task, {stage:10, status:'running', run_id:'publishing-run', revision:2, platforms:request.body.platforms, next:null});
          Object.assign(task.plan, {goal:'publishing_materials', steps:[7,8,9,10]});
        }
        if (url.pathname.endsWith('/feedback') && task.plan?.start_from === 'narration' && request.body.target_stage === 4) {
          Object.assign(task, {stage:4, status:'running', run_id:'narration-revision-run', revision:3, next:null,
            candidate:null, accepted:[], decisions:[]});
          Object.assign(task.plan, {goal:'narration', steps:[4], review_points:[]});
        }
        if (url.pathname.endsWith('/reveal-artifact')) {
          const opened = !failReveal && [publication.cover.sha256, publication.video.sha256].includes(request.body.sha256);
          if (!opened) res.statusCode = 503;
          return res.end(JSON.stringify({opened}));
        }
        res.end(JSON.stringify({task}));
      });
      return;
    }
    if (url.pathname === '/api/agent/session') return res.end(JSON.stringify({providers:[{id:'host',available:true}]}));
    if (url.pathname === '/api/host/models') return res.end(JSON.stringify(task.video_flow === 'mx-studio-key-shots'
      ? {current_model:null, models:['gpt-6-luna'], selected_model:'gpt-6-luna', automatic_luna:true}
      : {current_model:null, models:[], selected_model:null}));
    if (url.pathname === '/api/tasks') return res.end(JSON.stringify({tasks:[task]}));
    if (url.pathname === `/api/tasks/${taskId}/motion`) {
      if (task.stage === 6 && sampleUrl) return res.end(JSON.stringify({url:sampleUrl}));
      const publishedPreview = task.plan && task.candidates.some(item =>
        item.stage === 8 && item.motion_revisions?.portrait_3_4 === reviewedRevision);
      return res.end(JSON.stringify({url:publishedPreview ? reviewedMotion : '/motion/scene/index.html'}));
    }
    if (url.pathname === `/api/tasks/${taskId}/motion-state`)
      return res.end(JSON.stringify({progress:{shots, preview:{id:sample.motion_revisions.portrait_3_4}}}));
    if (url.pathname === attachmentRoute(sample, sample.artifacts[0])) return res.end('## 完整分镜\n\n用缓存命中引入。');
    if (url.pathname === `/api/tasks/${taskId}`) {
      if (refreshFailures > 0) {
        refreshFailures--;
        res.writeHead(503, {'Content-Type':'application/json'});
        return res.end(JSON.stringify({error:'临时刷新失败'}));
      }
      return res.end(JSON.stringify({task}));
    }
    if (url.pathname === transcriptRoute) return res.end(transcript);
    if (url.pathname === planRoute) return res.end(researchPlan);
    if (url.pathname === importedRoute) return res.end(importedNarration);
    if (url.pathname === generatedRoute) return res.end(generatedScript);
    if ([exported, delivered].some(result => result.artifacts.some(file => url.pathname === attachmentRoute(result, file))))
      return res.end('版本固定的测试附件');
    if ([9, 10].some(stage => url.pathname === `/api/tasks/${taskId}/publishing-materials/candidate-${stage}`))
      return res.end(JSON.stringify(publication));
    if (url.pathname === `/api/tasks/${taskId}/events`) {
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
  const page = await browser.newPage();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(`http://127.0.0.1:${server.address().port}/?task=${taskId}#token=test-token`);
  const currentStep = page.locator('#steps [aria-current="step"]');
  await currentStep.filter({ hasText: '口播稿' }).waitFor();
  const issues = page.getByRole('navigation',{name:'工作台链接'}).getByRole('link',{name:/GitLink Issue/});
  assert.equal(await issues.getAttribute('href'), 'https://www.gitlink.org.cn/p75298136/MXStudio/issues');
  assert.equal(await issues.getAttribute('target'), '_blank');
  assert.equal(await issues.getAttribute('rel'), 'noopener noreferrer');
  const connection = page.locator('#connection');
  await connection.filter({hasText:'工作台已连接'}).waitFor();
  await page.getByRole('button',{name:'✓ 资料输入'}).click();
  assert.match(await currentStep.textContent(), /资料输入$/);
  const content = page.locator('#candidate-content');
  const typography = element => {
    const {fontSize, lineHeight} = getComputedStyle(element);
    return {fontSize, lineHeight};
  };
  const checkSharedTopicTypography = async () => {
    const style = await page.addStyleTag({content:'.live { --font-reading: 18px; --reading-line-height: 1.5; }'});
    const title = page.locator('#choices .topic-card-title').first();
    const details = page.locator('#choices .topic-card-detail');
    assert.deepEqual(await title.evaluate(typography), {fontSize:'18px', lineHeight:'27px'});
    if (await details.count()) assert.deepEqual(await details.first().evaluate(typography), await title.evaluate(typography));
    assert.deepEqual(await content.evaluate(typography), await title.evaluate(typography));
    await style.evaluate(element => element.remove());
  };
  const approval = page.locator('#approve-button');
  const next = page.getByRole('button', {name:'Next', exact:true});
  const checkNextPosition = async () => {
    const button = await next.boundingBox();
    const input = await page.locator('.feedback-composer').boundingBox();
    assert.ok(button.x >= input.x + input.width);
    assert.ok(Math.abs(button.y + button.height / 2 - (input.y + input.height / 2)) <= 1);
    assert.ok(button.x + button.width <= page.viewportSize().width);
  };
  await page.getByRole('heading', {name:'内容大纲'}).waitFor();
  assert.equal(await content.isVisible(),true);
  assert.equal(await content.locator('li').textContent(), '缓存命中的判断');
  assert.equal(await page.locator('#course-name').textContent(), '缓存入门');
  assert.equal(await page.getByText('课程来源与制作要求', {exact:true}).count(), 0);
  assert.doesNotMatch(await content.textContent(), /课程原文|制作要求|资料缺口/);
  assert.equal(await page.locator('#artifacts button').count(), 0);
  const courseSource = page.locator('#course-source');
  const newTask = page.getByRole('button', {name:'新任务'});
  assert.equal(await courseSource.isVisible(), true);
  assert.equal((await courseSource.innerText()).trim(), '缓存入门');
  assert.equal(await page.locator('#task-list option:checked').textContent(), '缓存入门 · 等待你确认');
  const reader = page.getByRole('region', { name:'内容逐字稿' });
  await reader.getByRole('heading', {name:'内容逐字稿'}).waitFor();
  await reader.getByRole('heading', { name:'缓存命中' }).waitFor();
  assert.deepEqual(await reader.locator('p').allTextContents(), ['这是一段整理后的原话。', '这是下一段原话。']);
  assert.doesNotMatch(await reader.textContent(), /课程原名|旧课程附件|内部字幕数据/);
  assert.equal(await reader.locator('img, [onerror]').count(), 0);
  assert.equal(requests.some(request => request.path === '/transcript-image.png'), false);
  assert.ok((await reader.boundingBox()).x > (await content.boundingBox()).x);
  const transcriptBody = page.locator('#course-transcript-body');
  assert.ok(await content.evaluate(element => { element.scrollTop = 240; return element.scrollTop > 0; }));
  assert.equal(await transcriptBody.evaluate(element => element.scrollTop), 0);
  assert.ok(await transcriptBody.evaluate(element => { element.scrollTop = 160; return element.scrollTop > 0; }));
  assert.equal(await content.evaluate(element => element.scrollTop), 240);
  await page.setViewportSize({width:420,height:850});
  assert.ok((await reader.boundingBox()).y > (await content.boundingBox()).y);
  await page.setViewportSize({width:1280,height:720});
  assert.equal(await page.locator('#candidate-expand').count(),0);
  await page.getByRole('button',{name:'✓ 选题'}).click();
  assert.match(await currentStep.textContent(), /选题$/);
  assert.equal(await reader.isVisible(),false);
  assert.equal(await courseSource.isVisible(), false);
  assert.equal(await page.locator('#candidate-summary').isVisible(),false);
  assert.equal(await content.locator('h3').textContent(),'选题结果');
  assert.equal((await content.boundingBox()).y, (await newTask.boundingBox()).y);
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
  assert.equal(await page.getByText('执行动态').isVisible(),false);
  assert.equal(await page.locator('#choices').getByText('选题二').isVisible(),true);
  assert.deepEqual(await page.locator('#choices .topic-card-title').allTextContents(), ['选题一','选题二']);
  assert.equal(await page.locator('#choices .topic-card-detail').count(), 0);
  await checkSharedTopicTypography();
  assert.equal(await page.locator('#choices input[value="选题二"]').isChecked(),true);
  assert.equal(await page.locator('#choices input[value="选题一"]').isDisabled(),true);
  assert.equal(await approval.isVisible(), false);
  await page.getByRole('button',{name:'03 口播稿'}).click();
  assert.match(await currentStep.textContent(), /口播稿$/);
  await content.getByRole('heading',{name:'讲述顺序'}).waitFor();
  assert.equal(await content.locator('p').textContent(),'用接龙解释缓存。');
  assert.equal(await content.locator('li').textContent(),'对比首次生成和接着生成。');
  assert.doesNotMatch(await content.textContent(),/返修意见|详见附件/);
  assert.equal((await page.locator('#candidate-summary').boundingBox()).y, (await newTask.boundingBox()).y);
  assert.equal((await content.boundingBox()).width, (await page.locator('#candidate-reading').boundingBox()).width);
  const planTable = content.getByRole('table');
  assert.equal(await planTable.locator('tbody tr').count(), 3);
  assert.equal(await planTable.getByRole('cell', {name:tableDescription, exact:true}).count(), 1);
  assert.equal(await planTable.locator('code').textContent(), tableIdentifier);
  assert.equal(await planTable.locator('td br').count(), 1);
  for (const width of [1280, 420]) {
    await page.setViewportSize({width,height:720});
    assert.ok(await planTable.evaluate(table => {
      const tableBounds = table.getBoundingClientRect();
      const contentBounds = table.parentElement.getBoundingClientRect();
      return tableBounds.right <= contentBounds.right + 1 && table.scrollWidth <= table.clientWidth + 1;
    }), `The table should fit the reading area at ${width}px`);
    assert.ok(await planTable.getByRole('cell', {name:tableDescription, exact:true}).evaluate(cell => {
      const range = document.createRange();
      range.selectNodeContents(cell.firstChild);
      return range.getClientRects().length > 1 && cell.scrollWidth <= cell.clientWidth + 1;
    }), `The description should wrap within its cell at ${width}px`);
  }
  await page.setViewportSize({width:1280,height:720});
  const stageView = page.getByRole('region',{name:'当前步骤内容'});
  const footer = page.locator('#review-footer');
  const footerBounds = await footer.boundingBox();
  const {x, y, width, height} = await stageView.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.wheel(0, 480);
  await page.waitForFunction(() => document.querySelector('#stage-view').scrollTop > 0);
  assert.deepEqual(await footer.boundingBox(), footerBounds);
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), page.viewportSize().height);
  assert.equal(await page.locator('#artifacts button').count(), 0);
  assert.equal(await approval.isVisible(), true);
  assert.equal(await courseSource.isVisible(), false);
  assert.equal(requests.some(request=>request.method === 'POST'),false);
  await page.getByRole('button',{name:'✓ 选题'}).click();
  const feedback = page.locator('#feedback-form');
  assert.equal(await feedback.getByRole('combobox').count(), 0);
  assert.equal(await feedback.locator('details').count(), 0);
  assert.equal(await page.getByText('任务操作', {exact:true}).count(), 0);
  assert.equal(await page.getByRole('button', {name:/重试此步骤|从此步骤分叉|^停止$/}).count(), 0);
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
  assert.equal(await courseSource.locator('#course-name').innerText(), '大模型推理入门 · KV Cache');
  assert.equal(await courseSource.locator('#course-intro').innerText(), '这段视频讲解大模型如何用显存换取更快的文本生成速度。');
  await reader.getByText('今天我们讲大模型生成文字时的一项优化', {exact:false}).waitFor();
  const steps = page.getByRole('navigation', { name:'创作流程' });
  const workspace = page.locator('#stage-workspace');
  await page.setViewportSize({ width:1440, height:900 });
  assert.ok(await content.evaluate(node => node.scrollHeight <= node.clientHeight));
  assert.equal(await content.locator('.chapter-link').count(),3);
  assert.equal(await content.locator('.chapter-point').count(),3);
  const sidebarSteps = await steps.boundingBox();
  assert.ok(sidebarSteps.x + sidebarSteps.width <= (await workspace.boundingBox()).x);
  await page.setViewportSize({ width:720, height:900 });
  const topSteps = await steps.boundingBox();
  assert.ok(topSteps.y + topSteps.height <= (await workspace.boundingBox()).y);
  assert.ok(await steps.getByRole('button').evaluateAll(buttons => buttons.every(button => {
    const bounds = button.getBoundingClientRect();
    return bounds.width > 0 && bounds.left >= 0 && bounds.right <= document.documentElement.clientWidth;
  })));
  await checkNextPosition();
  await next.click();
  assert.equal(await page.locator('#choices .topic-card').count(), 10);
  await checkSharedTopicTypography();
  assert.equal(await courseSource.isVisible(), false);
  assert.ok((await page.locator('#choices').boundingBox()).y < (await feedback.boundingBox()).y);
  await page.setViewportSize({width:420,height:850});
  await checkNextPosition();
  await next.click();
  assert.equal(await feedback.isVisible(), true);
  assert.equal(await content.locator('ol > li').count(), 5);
  await feedbackInput.fill('把示例讲得更清楚');
  await feedback.getByRole('button', {name:'发送', exact:true}).click();
  await page.getByText('已收到示例修改意见。').waitFor();
  await next.click();
  await page.getByRole('heading', {name:'口播稿'}).waitFor();
  assert.equal((await content.boundingBox()).width, (await page.locator('#candidate-reading').boundingBox()).width);
  assert.equal(await courseSource.isVisible(), false);
  assert.ok((await content.boundingBox()).y < (await feedback.boundingBox()).y);
  await checkNextPosition();
  await next.click();
  assert.equal(await page.locator('#motion-frame').isVisible(), true);
  assert.equal(await page.getByRole('navigation', {name:'视频制作进度'}).count(), 0);
  assert.equal(await page.getByRole('combobox', {name:'画幅', exact:true}).count(), 0);
  await page.setViewportSize({width:1440,height:900});
  const previewBounds = await page.locator('#motion-frame').boundingBox();
  const workspaceWidth = (await page.locator('#video-workspace').boundingBox()).width;
  assert.ok(previewBounds.width > workspaceWidth * 0.9);
  assert.ok(previewBounds.y + previewBounds.height >= (await footer.boundingBox()).y - 1);
  await checkNextPosition();
  assert.equal(await page.getByText('制作说明', {exact:true}).count(), 0);
  const demoEditor = page.frameLocator('#motion-frame');
  await demoEditor.locator('.timeline-toolbar[hidden]').waitFor({state:'attached'});
  assert.equal(await footer.locator('#feedback-form').isVisible(), true);
  assert.equal(await footer.locator('#approve-button').isVisible(), true);
  assert.equal(await courseSource.isVisible(), false);
  assert.ok((await footer.boundingBox()).y + (await footer.boundingBox()).height <= (await page.viewportSize()).height);
  assert.equal(await next.count(), 1);
  assert.equal(await page.locator('#keyframes figure').count(), 0);
  await next.click();
  await next.click();
  await next.click();
  assert.equal(await courseSource.isVisible(), false);
  const demoPublicationPanel = page.getByRole('region', {name:'小红书发布材料'});
  await demoPublicationPanel.getByRole('button', {name:'复制标题'}).click();
  await demoPublicationPanel.getByRole('status').getByText('已复制标题').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '大模型怎么记住你刚才说的话？');
  await demoPublicationPanel.getByRole('button', {name:'复制正文'}).click();
  await demoPublicationPanel.getByRole('status').getByText('已复制正文').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
    '从一个简单的接龙例子，看懂 KV Cache 怎样用显存换取更少的重复计算。');
  assert.ok(!requests.some(request => request.path.startsWith('/api/tasks/demo/')));
  assert.ok((await page.locator('#artifacts').boundingBox()).y < (await feedback.boundingBox()).y);
  await checkNextPosition();
  const demoDownload = page.waitForEvent('download');
  await page.getByRole('button', {name:'下载完整材料包 ZIP'}).click();
  assert.equal((await demoDownload).suggestedFilename(), 'MXStudio.zip');
  assert.equal(requests.filter(request => request.method === 'POST').length, postsBeforeDemo);
  await page.getByRole('button',{name:'返回工作台'}).click();
  await currentStep.filter({ hasText: '口播稿' }).waitFor();
  assert.match(await currentStep.textContent(), /口播稿$/);
  assert.equal(await page.locator('#feedback-form').isVisible(),true);

  await page.getByRole('button',{name:'✓ 选题'}).click();
  await feedbackInput.fill('稍后修改的选题意见');
  await page.getByRole('button',{name:'03 口播稿'}).click();
  assert.equal(await feedbackInput.inputValue(), '');
  await feedbackInput.fill('单独修改口播稿');
  await page.getByRole('button',{name:'✓ 选题'}).click();
  assert.equal(await feedbackInput.inputValue(), '稍后修改的选题意见');
  await page.getByRole('button',{name:'03 口播稿'}).click();
  assert.equal(await feedbackInput.inputValue(), '单独修改口播稿');

  const choices = Array.from({ length: 20 }, (_, i) => `选题 ${i + 1}`);
  const knowledge = choices.map((_, i) => `说明知识点 ${i + 1} 的原理。再给一个课程中的例子。`);
  const preview = '用缓存减少对服务器的重复请求。缓存过期后再检查原始内容是否改变。';
  const longDetail = preview + '这里还有旧版本保存的补充内容，包括具体请求头和不同过期策略下的一些边界情况。';
  const tags = choices.map((_, index) => index === 0 ? '推荐首选 · 反直觉爆点' : '拆错觉');
  const sources = choices.map((_, index) => `第二课 ${30 + index}:00–${31 + index}:00`);
  const topics = { ...candidate(2, '简短的选题说明', choices),
    choice_details:knowledge.with(0, '知识点：'+knowledge[0]).with(1, longDetail), choice_tags:tags, choice_sources:sources };
  Object.assign(task, { stage: 2, status: 'waiting', candidates: [candidates[0], topics], candidate: topics, decisions: task.decisions.slice(0, 1) });
  await page.setViewportSize({width:1280,height:720});
  await page.reload();
  await currentStep.filter({ hasText: '选题' }).waitFor();
  const list = page.locator('#choices');
  await list.locator('.topic-card-detail').first().waitFor();
  assert.equal(await courseSource.isVisible(), false);
  assert.equal((await list.locator('.topic-card').first().boundingBox()).y, (await newTask.boundingBox()).y);
  assert.equal(await list.getByRole('radio').count(), 20);
  assert.equal(await page.locator('#candidate-summary').isVisible(), false);
  assert.deepEqual(await list.locator('.topic-card-detail').allTextContents(), knowledge.with(1, preview));
  assert.equal(await content.isVisible(), false);
  assert.deepEqual(await list.locator('.topic-card-title').allTextContents(), choices);
  assert.equal(await list.locator('.topic-num, .topic-badge, .topic-card-source').count(), 0);
  assert.doesNotMatch(await list.textContent(), /反直觉爆点|第二课/);
  const firstTitle = list.locator('.topic-card-title').first();
  const firstDetail = list.locator('.topic-card-detail').first();
  await checkSharedTopicTypography();
  const readingTypography = await content.evaluate(typography);
  assert.deepEqual(await firstTitle.evaluate(typography), readingTypography);
  assert.deepEqual(await firstDetail.evaluate(typography), readingTypography);
  assert.ok((await firstTitle.boundingBox()).x < (await firstDetail.boundingBox()).x);
  await page.setViewportSize({width:420,height:850});
  assert.deepEqual(await firstTitle.evaluate(typography), readingTypography);
  assert.deepEqual(await firstDetail.evaluate(typography), readingTypography);
  assert.equal((await list.locator('.topic-card').first().boundingBox()).y, (await workspace.boundingBox()).y);
  assert.equal((await firstTitle.boundingBox()).x, (await firstDetail.boundingBox()).x);
  assert.ok((await firstTitle.boundingBox()).y < (await firstDetail.boundingBox()).y);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const expand = list.getByRole('button', {name:'查看说明全文：选题 2'});
  const secondDetail = list.locator('.topic-card-detail').nth(1);
  await expand.press('Enter');
  assert.equal(await secondDetail.textContent(), longDetail);
  assert.equal(await list.getByRole('radio', {name:'选题 1', exact:true}).isChecked(), true);
  await list.getByRole('button', {name:'收起说明：选题 2'}).click();
  assert.equal(await secondDetail.textContent(), preview);
  await page.setViewportSize({width:1280,height:720});
  await list.locator('.topic-card-title').last().click();
  assert.equal(await list.getByRole('radio', { name: '选题 20', exact: true }).isChecked(), true);
  assert.equal(await page.getByRole('textbox', {name:'确认备注'}).count(), 0);
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/approve') && response.request().method() === 'POST'),
    next.click(),
  ]);
  assert.equal(requests.find(request => request.path.endsWith('/approve')).body.choice, '选题 20');


  const at = new Date().toISOString();
  const event = (event_id, type, message, run_id = 'live-run') => ({event_id,type,message,run_id,at});
  task.events = [
    event(1,'progress','过期运行的操作','old-run'),
    event(2,'started'),
    event(3,'progress','正在请求模型，等待响应'),
  ];
  Object.assign(task,{stage:4,run_id:'live-run',status:'running',candidate:null});
  task.decisions.push({stage:2,candidate_id:topics.candidate_id,choice:'选题 20'});
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/events')),
    page.reload(),
  ]);
  await page.locator('#run-operation').getByText('正在请求模型，等待响应').waitFor();
  assert.equal(await courseSource.isVisible(), false);
  await page.getByRole('button',{name:'✓ 资料输入'}).click();
  assert.equal(await courseSource.isVisible(), true);
  assert.equal((await courseSource.innerText()).trim(), '缓存入门');
  assert.equal(await page.locator('#course-name').textContent(), '缓存入门');
  assert.equal(await page.locator('#run-operation').textContent(), '正在请求模型，等待响应');
  const nextEvent = event(4,'progress','正在读取资料 · 内容逐字稿');
  task.events.push(nextEvent);
  eventStream.write(`data: ${JSON.stringify(nextEvent)}\n\n`);
  assert.equal(await page.locator('#run-progress').isVisible(), false);
  await page.getByRole('button',{name:'03 口播稿'}).click();
  await page.locator('#run-operation').getByText('正在读取资料 · 内容逐字稿').waitFor();
  const draft = event(4.5,'progress','实时草稿：第一条选题');
  task.events.push(draft);
  eventStream.write(`data: ${JSON.stringify(draft)}\n\n`);
  await page.locator('#run-draft-text').getByText('第一条选题').waitFor();
  assert.doesNotMatch(await page.locator('#run-progress').textContent(),/过期运行/);
  task.status = 'waiting';
  task.candidate = candidate(4,'新的口播稿');
  const completed = event(5,'candidate');
  task.events.push(completed);
  refreshFailures = 1;
  eventStream.write(`data: ${JSON.stringify(completed)}\n\n`);
  await page.locator('#notice').getByText('临时刷新失败').waitFor();
  assert.equal(await page.locator('#run-progress').isVisible(), true);
  await page.locator('#run-progress').waitFor({state:'hidden'});
  assert.equal(await page.locator('#notice').textContent(), '');
  await page.getByRole('button',{name:'03 口播稿'}).click();
  await content.getByText('新的口播稿',{exact:true}).waitFor();

  // A reconnect must synchronize state even when the stream has no new event to replay.
  Object.assign(task, {status:'running',candidate:null});
  task.events.push(event(6,'started'));
  const reconnected = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/events'));
  eventStream.end();
  await page.locator('#connection[data-state="reconnecting"]').waitFor();
  assert.match(await connection.textContent(), /工作台正在重连/);
  const response = await reconnected;
  assert.equal(new URL(response.url()).searchParams.get('after'), '5');
  await page.locator('#connection[data-state="ready"]').waitFor();
  assert.match(await connection.textContent(), /工作台已连接/);
  await page.locator('#run-operation').getByText('正在撰写口播稿').waitFor();
  const materials = candidate(9, '材料包已生成');
  materials.artifacts = ['copy-xhs.md', 'video-portrait.mp4', 'MXStudio.zip'].map(path => ({path, sha256:'e'.repeat(64)}));
  Object.assign(task, { stage: 9, candidate: materials });
  await page.reload();
  await page.getByRole('button', { name:'下载完整材料包 ZIP' }).waitFor();
  assert.deepEqual((await page.locator('#artifacts button').allTextContents()).sort(), ['下载完整材料包 ZIP', '下载竖屏 9:16 MP4']);

  Object.assign(task, {stage:8, candidate:candidate(8,'整片已生成'), status:'waiting'});
  await page.reload();
  await next.waitFor();
  assert.equal(await page.locator('#motion-frame').isVisible(), true);
  assert.equal(await feedback.locator('details, select').count(), 0);
  await feedbackInput.fill('把 12 秒时的字幕留久一点');
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/feedback')),
    feedback.getByRole('button', {name:'发送', exact:true}).click(),
  ]);
  assert.equal(requests.findLast(request => request.path.endsWith('/feedback')).body.target_stage, 7);

  task.platforms = ['xhs'];
  const review = task.candidate;
  await page.reload();
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/approve') && response.request().method() === 'POST'),
    next.click(),
  ]);
  assert.deepEqual(requests.findLast(request => request.path.endsWith('/approve')).body, {
    candidate_id:review.candidate_id, sha256:review.sha256, choice:'',
  });
  const publishUpdate = (type, message) => {
    const next = event(task.events.at(-1).event_id + 1, type, message);
    task.events.push(next);
    eventStream.write(`data: ${JSON.stringify(next)}\n\n`);
  };
  task.decisions.push({stage:8, candidate_id:review.candidate_id});
  Object.assign(task, {stage:9,status:'running',candidate:null});
  publishUpdate('started');
  await page.locator('#run-operation').getByText('正在准备发布材料').waitFor();
  assert.match(await currentStep.textContent(), /发布材料$/);
  materials.artifacts = [
    ...materials.artifacts.filter(file=>file.path !== publication.video.path),
    publication.video, publication.cover,
  ];
  task.candidates.push(materials);
  Object.assign(task, {status:'waiting',candidate:materials});
  publishUpdate('candidate');
  const publicationPanel = page.getByRole('region', {name:'小红书发布材料'});
  const publicationStatus = publicationPanel.getByRole('status');
  const titleRow = publicationPanel.getByRole('button', {name:'复制标题'});
  await titleRow.getByText(publication.title).click();
  assert.equal(await titleRow.getAttribute('aria-describedby'), await titleRow.locator('.publication-value').getAttribute('id'));
  await publicationStatus.getByText('已复制标题').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), publication.title);
  const bodyRow = publicationPanel.getByRole('button', {name:'复制正文'});
  assert.ok(await bodyRow.locator('.publication-value').evaluate(body => body.scrollHeight > body.clientHeight));
  assert.equal((await publicationPanel.boundingBox()).width, (await page.locator('#candidate-panel').boundingBox()).width);
  await bodyRow.press('Enter');
  await publicationStatus.getByText('已复制正文').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), publication.content);
  assert.equal(await page.locator('#candidate-reading').isVisible(), false);
  assert.equal(await page.locator('#keyframes img').count(), 0);
  assert.equal(await page.getByRole('button', {name:'下载完整材料包 ZIP'}).isVisible(), true);
  await checkNextPosition();

  const coverRow = publicationPanel.getByRole('button', {name:'打开封面所在文件夹'});
  const videoRow = publicationPanel.getByRole('button', {name:'打开视频所在文件夹'});
  assert.equal(await publicationPanel.getByRole('button').count(), 4);
  assert.equal(await publicationPanel.getByRole('button', {name:/下载/}).count(), 0);
  const videoBounds = await videoRow.boundingBox();
  assert.ok(videoBounds.y + videoBounds.height <= (await feedback.boundingBox()).y);
  await coverRow.getByText(publication.cover.path).click();
  await publicationStatus.getByText('已打开封面所在文件夹').waitFor();
  assert.deepEqual(requests.findLast(request => request.path.endsWith('/reveal-artifact')).body, {
    candidate_id:materials.candidate_id, sha256:publication.cover.sha256,
  });
  await videoRow.click();
  await publicationStatus.getByText('已打开视频所在文件夹').waitFor();
  assert.deepEqual(requests.findLast(request => request.path.endsWith('/reveal-artifact')).body, {
    candidate_id:materials.candidate_id, sha256:publication.video.sha256,
  });
  failReveal = true;
  await videoRow.click();
  await publicationStatus.getByText('暂时无法打开视频所在文件夹，请重试。').waitFor();
  assert.equal(await videoRow.isEnabled(), true);
  assert.equal(requests.some(request => request.path.endsWith('/xhs-publish')), false);

  Object.assign(task, {status:'complete',candidate:null});
  task.decisions.push({stage:9, candidate_id:materials.candidate_id});
  publishUpdate('approved');
  await approval.waitFor({state:'hidden'});
  await page.setViewportSize({width:320,height:800});
  await titleRow.waitFor();
  assert.ok(await publicationPanel.evaluate(panel => panel.scrollWidth <= panel.clientWidth));
  await page.setViewportSize({width:1280,height:720});
  task.platforms = ['xhs', 'bilibili'];
  materials.artifacts.push({path:'video-landscape.mp4', sha256:'d'.repeat(64)});
  await page.reload();
  await titleRow.waitFor();
  assert.deepEqual((await page.locator('#artifacts button').allTextContents()).sort(),
    ['下载完整材料包 ZIP', '下载横屏 16:9 MP4', '下载竖屏 9:16 MP4']);

  Object.assign(task, {stage:1, candidate:null, decisions:[], status:'running'});
  task.events = [
    event(12,'started'),
    event(13,'progress','已取得 B 站 AI 字幕，正在整理逐字稿和大纲'),
    event(14,'progress','模型正在输出 · 145 个数据块'),
    event(15,'progress','正在生成工具参数 · 764 字节 · 255 个数据块'),
  ];
  await page.reload();
  await page.locator('#run-operation').getByText('已取得 B 站 AI 字幕，正在整理内容大纲和逐字稿').waitFor();
  assert.equal(await page.getByText('执行详情', {exact:true}).count(), 0);
  assert.doesNotMatch(await page.locator('#run-progress').textContent(),/字节|数据块/);

  Object.assign(task, {stage:2, status:'failed', candidate:null, decisions:[{stage:1,candidate_id:course.candidate_id}],
    error:'三轮独立盲审后仍有标题未通过，请补充课程资料或重试。'});
  await page.reload();
  await page.getByText('选题暂未通过检查。可以在下方补充要求后重新生成。').waitFor();
  await page.getByRole('button',{name:'✓ 资料输入'}).click();
  assert.equal(await page.locator('#stage-error').isVisible(), false);

  await page.setViewportSize({width:320,height:800});
  assert.equal((await issues.innerText()).trim(), 'Issue');
  assert.ok(await page.locator('.live-header').evaluate(header => header.scrollWidth <= innerWidth));

  Object.assign(task, {stage:7, status:'running', candidate:null, candidates:[generatedNarration], decisions:[],
    accepted:[{stage:4, candidate_id:generatedNarration.candidate_id}],
    plan:{start_from:'course', goal:'video', progression:'manual', steps:[1,2,3,4,7,8,9], review_points:[]}});
  await page.reload();
  await currentStep.filter({hasText:'视频制作'}).waitFor();
  await page.getByRole('button', {name:'✓ 口播稿'}).click();
  await content.getByRole('heading', {name:'缓存讲解'}).waitFor();
  assert.deepEqual(await content.locator('p').allTextContents(), ['从缓存读取已经算好的结果。', '下一次请求可以沿用这次的结果。']);
  assert.doesNotMatch(await content.textContent(), /生成说明/);
  assert.ok(requests.some(request => request.path === generatedRoute));
  const downloadActions = page.getByRole('button', {name:/^下载/});
  assert.equal(await downloadActions.count(), 0);

  await newTask.click();
  await page.getByRole('button', {name:'03 口播稿'}).click();
  assert.equal(await page.getByRole('heading', {name:'口播稿',exact:true}).isVisible(), true);
  assert.equal(await page.locator('#course-material').isVisible(), false);
  assert.equal(await page.locator('#platform-options').isVisible(), false);
  assert.equal(await page.getByLabel('配音', {exact:true}).isVisible(), false);
  await page.locator('#narration-file').setInputFiles({name:'稿件.md', mimeType:'text/markdown', buffer:Buffer.from(importedNarration)});
  await page.getByText('稿件.md', {exact:true}).waitFor();
  assert.equal(await page.locator('#narration-input').inputValue(), importedNarration.replaceAll('\r\n', '\n'));
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/tasks') && response.request().method() === 'POST' && response.ok()),
    page.getByRole('button', {name:'保存口播稿'}).click(),
  ]);
  assert.deepEqual(requests.find(request => request.method === 'POST' && request.path === '/api/tasks').body, {
    progression:'manual', start_from:'narration', goal:'narration', request:'', inputs:[{type:'narration', content:importedNarration}], auto_start:true,
  });
  await currentStep.filter({hasText:'口播稿'}).waitFor();
  const narrationBody = page.locator('#narration-reading-body');
  const assertNarrationInline = async () => {
    await narrationBody.filter({hasText:'记住已经处理的信息，就可以少做一次重复计算。'}).waitFor();
    assert.match(await narrationBody.textContent(), /缓存示例/);
    assert.equal(await narrationBody.evaluate(body => Boolean(body.closest('details'))), false);
    assert.equal(await downloadActions.count(), 0);
    assert.equal(await feedbackInput.isVisible(), true);
    assert.equal(await feedback.getByRole('button', {name:'发送', exact:true}).isVisible(), true);
  };
  await assertNarrationInline();
  assert.ok(requests.some(request => request.path === importedRoute));
  assert.equal(requests.some(request => request.path.endsWith('/continue')), false);
  assert.equal(await page.getByLabel('配音', {exact:true}).inputValue(), 'generate');
  const advance = page.getByRole('button', {name:'下一步',exact:true});
  assert.ok(await page.getByLabel('3 个关键镜头', {exact:true}).isChecked());
  assert.ok(await page.getByLabel('成片审核', {exact:true}).isChecked());
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/continue') && response.ok()),
    advance.click(),
  ]);
  assert.deepEqual(requests.find(request => request.path.endsWith('/continue')).body, {
    run_id:null, revision:0, formats:['portrait_3_4'], review_points:['short_preview','final_preview'], audio_mode:'generate',
  });
  await currentStep.filter({hasText:'视频制作'}).waitFor();
  assert.deepEqual(await page.locator('#steps button').allTextContents(), ['01资料输入', '02选题', '✓口播稿', '04视频制作', '05发布材料']);

  await page.setViewportSize({width:1280,height:720});
  await page.locator('#production-meta').getByText('gpt-6-luna').waitFor();
  sampleUrl = await samplePlayers(t, shots);
  Object.assign(task, {status:'waiting', candidate:sample, candidates:[sample]});
  await page.reload();
  const sampleButton = page.getByRole('button', {name:'确认并制作成片'});
  await sampleButton.waitFor();
  await page.waitForFunction(() => document.querySelector('#host-model').selectedOptions[0]?.text === 'gpt-6-luna · 自动执行');
  const sampleGrid = page.locator('#key-shot-grid');
  await sampleGrid.waitFor();
  assert.equal(await sampleGrid.locator('iframe').count(), 3);
  for (const shot of shots) {
    const player = sampleGrid.frameLocator(`iframe[src*="key_shot=${shot.preview.id}"]`);
    await player.locator('.key-shot-player #play:enabled').waitFor({timeout:15000});
    await player.frameLocator('#scene').locator('#caption').filter({hasText:shot.name}).waitFor();
    await sampleGrid.getByText(shot.name).waitFor();
  }
  const keyPlayers = sampleGrid.frameLocator('iframe');
  await keyPlayers.first().getByRole('button', {name:'播放', exact:true}).click();
  await keyPlayers.first().getByRole('button', {name:'暂停', exact:true}).waitFor();
  await keyPlayers.nth(1).getByRole('button', {name:'播放', exact:true}).click();
  await keyPlayers.first().getByRole('button', {name:'播放', exact:true}).waitFor();
  await page.setViewportSize({width:360,height:800});
  const narrowConfirm = await sampleButton.boundingBox();
  assert.ok(narrowConfirm.x >= 0 && narrowConfirm.x + narrowConfirm.width <= 360 && narrowConfirm.y + narrowConfirm.height <= 800);
  await page.setViewportSize({width:1280,height:720});
  assert.equal(await page.locator('#motion-frame').isVisible(), false);
  assert.equal(await downloadActions.count(), 0);
  await page.getByText('查看完整分镜', {exact:true}).click();
  await page.getByText('用缓存命中引入。', {exact:true}).waitFor();
  await page.getByText('查看口播修订版 V2', {exact:true}).click();
  await page.getByText(sample.narration_revision.content, {exact:true}).waitFor();
  assert.equal(await page.locator('#imported-source-label').textContent(), '原始口播稿');
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/approve') && response.ok()),
    sampleButton.click(),
  ]);
  assert.equal(requests.findLast(request => request.path.endsWith('/approve')).body.candidate_id, sample.candidate_id);
  const project = {...candidate(7,'动画完成'), model:'gpt-6-luna', preview_run:'project-run'};
  const previewResult = {...candidate(8,'整片可预览'), preview_run:project.preview_run,
    review_report:{formats:[{format:'portrait_3_4',shots:12,duration_seconds:95,captions:35,audio:true,
      checks:['字幕时段'], warnings:['检查第 3 镜头']}],editorial:{model:'gpt-6-luna', summary:'已检查代表画面。'}},
    motion_revisions:{portrait_3_4:reviewedRevision}};
  Object.assign(task, {stage:8, status:'waiting', candidate:previewResult, candidates:[sample,project,previewResult],
    decisions:[{stage:6,candidate_id:sample.candidate_id}],
    accepted:[{stage:7, candidate_id:project.candidate_id, source:'workflow'}]});
  await page.reload();
  await page.getByRole('button', {name:'确认并导出'}).waitFor();
  const reviewedFrame = page.locator(`#motion-frame[src="${reviewedMotion}"]`);
  await reviewedFrame.waitFor();
  await page.getByText('查看审片报告 · 有待复核项').click();
  await page.locator('#production-notes').getByText(/已检查代表画面/).waitFor();
  assert.match(await page.locator('#production-notes').textContent(), /检查第 3 镜头/);
  assert.equal(await sampleGrid.isVisible(), false);

  task.candidates.push(exported);
  task.accepted.push({stage:9, candidate_id:exported.candidate_id, source:'workflow'});
  task.decisions.push({stage:8, candidate_id:previewResult.candidate_id});
  Object.assign(task, {stage:9, status:'complete', candidate:null, next:{goal:'publishing_materials', stage:10}});
  const videoDownload = page.getByRole('button', {name:'下载竖屏 3:4 MP4'});
  const projectDownload = page.getByRole('button', {name:'下载可编辑工程 ZIP'});
  const materialsDownload = page.getByRole('button', {name:'下载完整材料包 ZIP'});
  const assertManualVideoPreview = async () => {
    await reviewedFrame.waitFor();
    assert.equal(await page.getByRole('button', {name:'查看整片预览'}).count(), 0);
    assert.equal(await downloadActions.count(), 0);
  };
  await page.reload();
  await assertManualVideoPreview();
  assert.equal(await publicationPanel.isVisible(), false);
  await feedbackInput.fill('将标题往上一点');
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/feedback') && response.ok()),
    feedback.getByRole('button', {name:'发送', exact:true}).click(),
  ]);
  assert.equal(requests.findLast(request => request.path.endsWith('/feedback')).body.target_stage, 7);
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/continue') && response.ok()),
    advance.click(),
  ]);
  assert.deepEqual(requests.findLast(request => request.path.endsWith('/continue')).body, {run_id:'video-run', revision:1, platforms:['xhs']});
  await currentStep.filter({hasText:'发布材料'}).waitFor();
  assert.equal(await downloadActions.count(), 0);

  task.candidates.push(delivered);
  task.accepted.push({stage:10, candidate_id:delivered.candidate_id, source:'workflow'});
  Object.assign(task, {status:'complete', candidate:null});
  await page.reload();
  await publicationPanel.getByText(publication.title).waitFor();
  assert.equal(await downloadActions.count(), 3);
  for (const [button, result, file] of [
    [videoDownload, exported, exported.artifacts[0]],
    [projectDownload, exported, exported.artifacts[1]],
    [materialsDownload, delivered, packageFile],
  ]) {
    const [download, response] = await Promise.all([
      page.waitForEvent('download'),
      page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/' + file.sha256)),
      button.click(),
    ]);
    assert.equal(new URL(response.url()).pathname, attachmentRoute(result, file));
    assert.equal(download.suggestedFilename(), file.path);
    assert.equal(response.ok(), true);
  }
  await page.getByRole('button', {name:'✓ 口播稿'}).click();
  await assertNarrationInline();
  await page.getByRole('button', {name:'✓ 视频制作'}).click();
  await assertManualVideoPreview();
  await feedbackInput.fill('用上一个视频版本修改字幕');
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/feedback') && response.ok()),
    feedback.getByRole('button', {name:'发送', exact:true}).click(),
  ]);
  assert.equal(requests.findLast(request => request.path.endsWith('/feedback')).body.target_stage, 7);

  const completedVideo = structuredClone(task);
  await page.getByRole('button', {name:'✓ 口播稿'}).click();
  await assertNarrationInline();
  assert.equal(await advance.isVisible(), false);
  await feedbackInput.fill('开场补一个更简单的缓存例子');
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/feedback') && response.ok()),
    feedback.getByRole('button', {name:'发送', exact:true}).click(),
  ]);
  assert.deepEqual(requests.findLast(request => request.path.endsWith('/feedback')).body, {
    message:'开场补一个更简单的缓存例子', run_id:'publishing-run', revision:2, target_stage:4,
  });
  await page.locator('#run-operation').getByText('正在撰写口播稿').waitFor();
  assert.equal(await feedbackInput.inputValue(), '');
  assert.equal(await feedbackInput.isVisible(), true);

  Object.assign(task, {status:'complete', next:{goal:'video', stage:7},
    accepted:[{stage:4, candidate_id:generatedNarration.candidate_id}]});
  task.candidates.push(generatedNarration);
  const narrationReady = event((task.events.at(-1)?.event_id ?? 0) + 1, 'candidate', undefined, task.run_id);
  task.events.push(narrationReady);
  eventStream.write(`data: ${JSON.stringify(narrationReady)}\n\n`);
  await content.getByRole('heading', {name:'缓存讲解'}).waitFor();
  await advance.waitFor();
  assert.equal(await narrationBody.isVisible(), false);
  assert.equal(await feedbackInput.isVisible(), true);
  assert.equal(await page.locator('#imported-source').getAttribute('open'), null);
  assert.equal(await page.locator('#imported-source-label').textContent(), '原始口播稿');
  assert.equal(await page.getByRole('button', {name:'04 视频制作'}).isEnabled(), false);

  Object.assign(task, completedVideo, {stage:9, status:'complete', candidate:null,
    plan:{start_from:'narration', goal:'video', steps:[7,8,9], review_points:['final_preview']}});
  await page.reload();
  await reviewedFrame.waitFor();
  await videoDownload.waitFor();
  await projectDownload.waitFor();
  assert.deepEqual(await Promise.all([reviewedFrame, videoDownload, projectDownload].map(item => item.isVisible())),
    [true, true, true]);

  Object.assign(task, {stage:2,status:'complete',run_id:'topics-run',revision:3,candidates:[topics],candidate:null,
    decisions:[],accepted:[{stage:2,candidate_id:topics.candidate_id}],next:{goal:'narration',stage:4,choices:topics.choices},
    plan:{start_from:'course',goal:'topics',progression:'manual',steps:[1,2],review_points:[]}});
  await page.reload();
  await advance.waitFor();
  const availableTopics = page.locator('#choices').getByRole('radio');
  assert.equal(await availableTopics.evaluateAll(inputs => inputs.some(input => input.checked)), false);
  await availableTopics.nth(1).check();
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/continue') && response.ok()),
    advance.click(),
  ]);
  assert.deepEqual(requests.findLast(request => request.path.endsWith('/continue')).body, {run_id:'topics-run',revision:3,choice:topics.choices[1]});
});
