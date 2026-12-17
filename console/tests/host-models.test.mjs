import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadChromium, launch } from '../../vendor/motion-showreel/scripts/lib/browser.mjs';

test('the workbench selects host models for newly claimed stages and can resume following the session', {timeout:45000}, async t => {
  const consoleRoot = path.resolve(import.meta.dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-models-'));
  const server = spawn(process.execPath, ['scripts/serve-workbench.mjs'], {
    cwd:consoleRoot, env:{...process.env, XIXI_DATA_DIR:data, XIXI_PORT:'0'},
    stdio:['ignore','pipe','pipe','ipc'],
  });
  const done = once(server, 'exit');
  t.after(async () => {
    if (server.connected) server.disconnect();
    await done;
    fs.rmSync(data,{recursive:true,force:true});
  });
  const link = await new Promise((resolve, reject) => {
    let stdout = '', stderr = '';
    server.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    server.stdout.setEncoding('utf8').on('data', chunk => {
      stdout += chunk;
      const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]{64}/);
      if (match) resolve(new URL(match[0]));
    });
    done.then(() => reject(Error(stderr || '工作台提前退出')), reject);
  });
  const token = link.hash.slice('#token='.length);
  const models = '/api/host/models', register = models+'/register';
  async function call(route, body, status = 200, key = token) {
    const response = await fetch(new URL(route, link), {
      method:body === undefined ? 'GET' : 'POST',
      headers:{'X-Workbench-Token':key, 'Content-Type':'application/json'},
      body:JSON.stringify(body),
    });
    const value = await response.json();
    assert.equal(response.status, status, route+' '+(value.error || ''));
    return value;
  }
  async function startTask() {
    const {task} = await call('/api/tasks', {request:'制作缓存课程'}, 201);
    const base = '/api/tasks/' + task.task_id;
    await call(base+'/start', {});
    return base+'/host-stage';
  }
  const options = {current_model:'editor-A', models:['editor-A','writer-B']};
  await call(models, undefined, 401, 'wrong');
  await call(register, options, 401, 'wrong');
  await call(models, {selected_model:null}, 401, 'wrong');
  assert.deepEqual(await call(models), {schema_version:1, current_model:null, models:[], selected_model:null});
  const browser = await launch(await loadChromium(consoleRoot));
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(link.href);
  const select = page.getByRole('combobox', {name:'制作模型'});
  await page.waitForFunction(() => !document.querySelector('#host-model').disabled);
  assert.deepEqual(await select.locator('option').allTextContents(), ['跟随当前会话']);
  assert.match(await page.locator('#host-model-help').textContent(), /尚未提供可切换的模型/);
  const stageRoute = await startTask();
  await call(register, options);
  await page.waitForFunction(() => document.querySelector('#host-model').options.length === 3);
  assert.deepEqual(await select.locator('option').allTextContents(), ['跟随会话 · editor-A','editor-A','writer-B']);
  async function selectModel(model) {
    const saved = page.waitForResponse(r => r.url().endsWith(models) && r.request().method() === 'POST');
    await select.selectOption(model);
    assert.equal((await saved).status(), 200);
    await page.waitForFunction(() => !document.querySelector('#host-model').disabled);
    assert.equal((await call(models)).selected_model, model || null);
  }
  await selectModel('writer-B');
  const {stage} = await call(stageRoute);
  assert.equal(stage.model, 'writer-B');
  await selectModel('');
  assert.equal((await call(stageRoute)).stage.model, 'writer-B');
  await call(models, {selected_model:'unknown'}, 400);
  const result = {kind:'candidate', summary:'课程提纲', content:'缓存示例', choices:[], artifacts:[]};
  function withSummary(stage) {
    const file = `course/${stage.run_id}/content-summary.md`;
    fs.writeFileSync(path.join(stage.workspace, file), '缓存命中时使用已有副本。');
    return {...result, artifacts:[file]};
  }
  const submission = {run_id:stage.run_id, result:withSummary(stage)};
  await call(stageRoute, submission, 409);
  await call(stageRoute, {...submission, model:'editor-A'}, 409);
  await call(stageRoute, {...submission, model:'writer-B'}, 202);
  await call(stageRoute, {...submission, model:'writer-B'}, 409);
  const inherited = await startTask();
  const inheritedStage = (await call(inherited)).stage;
  assert.equal(inheritedStage.model, null);
  await call(models, {selected_model:'editor-A'});
  await page.waitForFunction(() => document.querySelector('#host-model').value === 'editor-A');
  assert.equal((await call(inherited)).stage.model, null);
  await call(inherited, {run_id:inheritedStage.run_id,result:withSummary(inheritedStage)}, 202);
  const blocked = await startTask();
  const blockedStage = (await call(blocked)).stage;
  assert.equal(blockedStage.model, 'editor-A');
  await call(blocked, {run_id:blockedStage.run_id, result:{...result, kind:'blocked', content:'此会话无法调用制作模型。'}}, 202);

  await page.route('**/api/host/models', route => route.request().method() === 'POST'
    ? route.fulfill({status:409,json:{error:'模型清单已更新'}}) : route.continue());
  await select.selectOption('writer-B');
  await page.locator('#host-model-error').getByText(/未能确认模型选择/).waitFor();
  assert.equal(await select.inputValue(), 'editor-A');
  assert.equal((await call(models)).selected_model, 'editor-A');
  await page.unroute('**/api/host/models');
  await call(register, {current_model:'next-session', models:[]});
  await page.waitForFunction(() => document.querySelector('#host-model').selectedOptions[0].text === '跟随会话 · next-session');
  assert.equal(await select.inputValue(), '');
  await call(register, {current_model:'reader', models:[], hermes_acp:true}, 400);
  const automatic = {current_model:'reader', models:[], automatic_hermes:true};
  await call(register, {...automatic,hermes_acp:true});
  assert.equal((await call(models)).hermes_acp,true);
  await page.waitForFunction(() => document.querySelector('#host-model').selectedOptions[0].text === 'Hermes ACP 自动执行 · reader');
  await call(register, automatic);
  assert.equal((await call(models)).hermes_acp,undefined);
  await page.waitForFunction(() => document.querySelector('#host-model').selectedOptions[0].text === 'Hermes 自动执行 · reader');
  assert.match(await page.locator('#host-model-help').textContent(),/点击「下一步」后，Hermes 会接着制作/);
});
