#!/usr/bin/env node
// Process adapter fixture used only by the distribution acceptance test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

if (process.argv[2] === '--version') {
  console.log('hermes-agent 0.0.0 (MXStudio acceptance fixture)');
  process.exit(0);
}
const {prompt, topic_turn:topicTurn} = JSON.parse(fs.readFileSync(0, 'utf8'));
if (topicTurn) {
  const titles = JSON.parse(prompt.split('\n').at(-1));
  const reviews = titles.map((title, index) => ({index:index+1, plain_language:true, understood_as:'通过夹具检查 '+title, feedback:''}));
  console.log(JSON.stringify({type:'result', text:JSON.stringify({reviews}), session_id:'acceptance-review'}));
  process.exit(0);
}
const task = JSON.parse(prompt.split('\n').findLast((line) => line.startsWith('{"task_id":')));
assert.equal(task.confirmed.length, task.stage === 7 ? 5 : task.stage === 8 ? 2 : task.stage === 9 ? 3 : task.stage - 1);
if (task.stage >= 5 && task.stage <= 7) {
  const skills = path.join(process.env.MXSTUDIO_TEST_INSTALL, 'runtime', '.agents', 'skills');
  for (const name of task.stage === 7 ? ['mx-studio', 'voice-sync'] : ['script-to-video', 'mx-studio', 'xixi-motion', 'voice-sync']) {
    const file = path.join(skills, name, 'SKILL.md');
    assert.ok(prompt.includes(file), file);
    assert.match(fs.readFileSync(file, 'utf8'), new RegExp('name: ' + name + '\\b'));
  }
}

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
    result.choices = ['缓存命中', '缓存缺失', '数据读取', '缓存写入', '替换策略', '访问次数', '重复读取', '预取数据', '网页响应', '冷启动'];
    result.choice_details = result.choices.map(topic => '讲清'+topic+'的工作方式。');
    result.choice_tags = [...result.choices];
    result.choice_sources = result.choices.map(() => '课程原文');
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
    write('storyboard.md', '缓存位置与命中动画');
    write('first.svg', still(22));
    write('second.svg', still(45));
    break;
  case 7:
    execFileSync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=24000',
      '-t', '2', 'motion/fixture.wav',
    ]);
    result.artifacts.push('motion/fixture.wav');
    write('motion/scene.js', `export function createScene({ctx,width,height,headLibrary}) {return {render(t) {ctx.fillStyle='white';ctx.fillRect(0,0,width,height);ctx.fillStyle='#654eee';ctx.beginPath();ctx.arc(44+t*23,120,26,0,Math.PI*2);ctx.fill();headLibrary.draw(ctx,'explaining',{x:130,y:235,size:54,angle:Math.sin(t*2)*.08});}};}`);
    // Windows PowerShell 5 can write UTF-8 text with this byte-order mark.
    write(
      path.join('motion', 'portrait.json'),
      '\uFEFF' + JSON.stringify({
        schema_version: 2, engine: 'mx-studio', scene: 'motion/scene.js', assets: [],
        width: 180,
        height: 320,
        fps: 8,
        audio: 'motion/fixture.wav',
        shots: [
          {
            name: '缓存',
            seconds: 2,
            captions: [[0.25, 1.25, '缓存命中']],
          },
        ],
      }),
    );
    break;
  case 9:
    write('copy-xhs.md', '# 缓存命中\n' + caption);
    break;
}
console.log(JSON.stringify({type:'result', text:JSON.stringify(result), session_id:'acceptance'}));
