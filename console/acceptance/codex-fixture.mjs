#!/usr/bin/env node
// Process adapter fixture used only by the distribution acceptance test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

if (process.argv[2] === '--version') {
  console.log('codex-cli 0.0.0 (MXStudio acceptance fixture)');
  process.exit(0);
}
if (process.argv.slice(2).join(' ') === 'login status') {
  console.log('Logged in using ChatGPT (MXStudio acceptance fixture)');
  process.exit(0);
}

const args = process.argv.slice(2);
const arg = (name) => args[args.indexOf(name) + 1];
assert.equal(fs.realpathSync(arg('-C')), fs.realpathSync(process.cwd()));
assert.equal(arg('--sandbox'), 'workspace-write');
assert.equal(arg('-a'), 'never');
const prompt = fs.readFileSync(0, 'utf8');
const task = JSON.parse(prompt.split('\n').findLast((line) => line.startsWith('{"task_id":')));
assert.equal(task.confirmed.length, task.stage - 1);

const result = {
  kind: 'candidate',
  summary: '发行包验收：阶段 ' + task.stage,
  content: '固定示例内容，用于验证安装后的九步流程。',
  choices: [],
  artifacts: [],
};
function write(name, content) {
  fs.writeFileSync(name, content);
  result.artifacts.push(name);
}
function still(cx) {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160" viewBox="0 0 90 160"><circle cx="' +
    cx +
    '" cy="60" r="13" fill="#654eee"/></svg>'
  );
}
const caption = '缓存命中时可读取已经保留的数据。\n';
switch (task.stage) {
  case 2:
    result.choices = ['缓存命中', '缓存缺失', '数据读取'];
    break;
  case 4:
    write('narration.md', caption);
    break;
  case 5:
    result.choices = ['蓝图', '扁平', '拼贴'];
    for (const letter of ['a', 'b', 'c']) {
      const name = letter + '_t4.00.png';
      fs.copyFileSync(
        path.join(process.env.MXSTUDIO_TEST_INSTALL, 'runtime/console/public/motion/style-examples', name),
        name,
      );
      result.artifacts.push(name);
    }
    break;
  case 6:
    write('first.svg', still(22));
    write('second.svg', still(45));
    break;
  case 7:
    // Windows PowerShell 5 can write UTF-8 text with this byte-order mark.
    write(
      path.join('motion', 'portrait.json'),
      '\uFEFF' + JSON.stringify({
        width: 90,
        height: 160,
        fps: 4,
        shots: [
          { name: '缓存', seconds: 1, layers: [{ svg: still(22), from: [0, 0, 1, 1], to: [23, 0, 1, 1] }] },
        ],
      }),
    );
    break;
  case 9:
    assert.equal(fs.readFileSync('narration.md', 'utf8'), caption);
    result.artifacts.push('narration.md');
    write('copy-xhs.md', '# 缓存命中\n' + caption);
    break;
}
fs.writeFileSync(arg('--output-last-message'), JSON.stringify(result));
