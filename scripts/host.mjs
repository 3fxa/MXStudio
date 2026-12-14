#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { consoleRoot } from './environment.mjs';

const args = process.argv.slice(2);
const [command, id, run, file, modelFlag, model] = args;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const valid = command === 'list' && args.length === 1 ||
  command === 'create' && id && (args.length === 2 || args.length === 3 && run === '--start') ||
  ['get','start','read','wait'].includes(command) && uuid.test(id) && args.length === 2 ||
  command === 'continue' && uuid.test(id) && run && args.length === 3 ||
  command === 'submit' && uuid.test(id) && uuid.test(run) && file &&
    (args.length === 4 || (args.length === 6 && modelFlag === '--model' && model.trim() && !model.startsWith('--')));
if (!valid) throw Error('用法：host.mjs list | create <task.json> [--start] | get/start/read/wait <task_id> | continue <task_id> <next.json> | submit <task_id> <run_id> <result.json> [--model <实际执行的模型 ID>]');
const moduleUrl = name => pathToFileURL(path.join(consoleRoot, 'scripts', name));
const {workbenchPaths} = await import(moduleUrl('runtime-paths.mjs'));
const {runningConnection} = await import(moduleUrl('workbench-connection.mjs'));
const {port, token} = await runningConnection(workbenchPaths());
async function request(route, data) {
  const response = await fetch('http://127.0.0.1:' + port + route, {
    method:data ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(30000),
    headers:{'X-Workbench-Token':token, 'Content-Type':'application/json'},
    body:data ? JSON.stringify(data) : undefined,
  });
  const value = await response.json();
  if (!response.ok) throw Error(value.error || '工作台请求失败 ' + response.status);
  return value;
}
function prepareInput(file) {
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('任务文件须包含一个 JSON 对象');
  if (Array.isArray(input.inputs)) {
    const directory = path.dirname(path.resolve(file));
    input.inputs = input.inputs.map(reference => {
      if (!reference || !Object.hasOwn(reference, 'file')) return reference;
      const {file: source, ...artifact} = reference;
      if (typeof source !== 'string' || !source.trim() || Object.hasOwn(artifact, 'content'))
        throw Error('导入材料请选择 file 或 content');
      return {...artifact, content:fs.readFileSync(path.resolve(directory, source), 'utf8')};
    });
  }
  return input;
}
let output;
if (command === 'list') {
  const {tasks} = await request('/api/tasks');
  output = tasks.map(({task_id, request, stage, status, plan}) => ({task_id, request:request.slice(0,160), stage, status,
    ...(plan && {start_from:plan.start_from, goal:plan.goal})}));
} else if (command === 'create') {
  const input = prepareInput(id);
  if (run === '--start') input.auto_start = true;
  output = await request('/api/tasks', input);
} else if (command === 'get' || command === 'start') {
  output = command === 'get' ? await request('/api/tasks/' + id) : await request('/api/tasks/' + id + '/start', {});
} else if (command === 'continue') {
  output = await request('/api/tasks/' + id + '/continue', JSON.parse(fs.readFileSync(run, 'utf8')));
} else {
  const route = '/api/tasks/' + id + '/host-stage';
  if (command === 'submit') {
    output = await request(route, {run_id:run, result:JSON.parse(fs.readFileSync(file, 'utf8')), model:model?.trim() ?? null});
  } else {
    const deadline = Date.now() + 45000;
    do {
      output = await request(route);
      if (command === 'read' || output.stage || ['complete','cancelled','failed','interrupted'].includes(output.status)) break;
      await delay(750);
    } while (Date.now() < deadline);
  }
}
console.log(JSON.stringify(output, null, 2));
