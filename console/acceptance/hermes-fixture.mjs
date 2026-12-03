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
const caption = '缓存命中时可读取已经保留的数据。\n';
if ([6, 7].includes(task.stage)) {
  const skill = path.join(process.env.MXSTUDIO_TEST_INSTALL, 'runtime/.agents/skills/mx-studio/SKILL.md');
  assert.ok(prompt.includes(fs.readFileSync(skill, 'utf8')));
  const accepted = task.confirmed.find(item => item.stage === 4);
  const input = path.join('voice-input', task.run_id);
  assert.equal(JSON.parse(fs.readFileSync(path.join(input, 'context.json'))).candidate_id, accepted.candidate_id);
  assert.equal(fs.readFileSync(path.join(input, 'narration.md'), 'utf8'), caption);
}

const result = {
  kind: 'candidate',
  summary: '发行包验收：阶段 ' + task.stage,
  content: '固定示例内容，用于验证安装后的制作流程。',
  choices: [],
  artifacts: [],
};
function write(name, content) {
  fs.mkdirSync(path.dirname(name), {recursive:true});
  fs.writeFileSync(name, content);
  result.artifacts.push(name);
}
switch (task.stage) {
  case 1:
    write(`course/${task.run_id}/course-transcript.md`, '缓存命中时可以直接读取副本。');
    break;
  case 2:
    result.choices = ['缓存命中', '缓存缺失', '数据读取', '缓存写入', '替换策略', '访问次数', '重复读取', '预取数据', '网页响应', '冷启动'];
    result.choice_details = result.choices.map(topic => '讲清'+topic+'的工作方式。');
    break;
  case 4:
    write('narration.md', caption);
    break;
  case 6:
  case 7: {
    const motion = 'motion/' + task.run_id;
    fs.mkdirSync(motion, {recursive:true});
    const scenePath = motion + '/scene.js';
    const audioPath = motion + '/fixture.wav';
    const duration = task.stage === 6 ? 1 : 2;
    const source = `export function createScene({ctx,width,height,headLibrary}) {return {render(t) {ctx.fillStyle='white';ctx.fillRect(0,0,width,height);ctx.fillStyle='#654eee';ctx.beginPath();ctx.arc(44+t*23,120,26,0,Math.PI*2);ctx.fill();headLibrary.draw(ctx,'explaining',{x:130,y:235,size:54,angle:Math.sin(t*2)*.08});}};}`;
    if (task.stage === 7) {
      const sample = task.confirmed.find(item => item.stage === 6);
      const scene = sample.candidate.artifacts.find(item => item.path.endsWith('/scene.js'));
      const approved = path.join('approved-sample', sample.candidate_id, scene.path);
      assert.equal(fs.readFileSync(approved, 'utf8'), source);
    }
    write(scenePath, source);
    execFileSync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=24000',
      '-t', String(duration), audioPath,
    ]);
    result.artifacts.push(audioPath);
    // Windows PowerShell 5 can write UTF-8 text with this byte-order mark.
    write(
      motion + '/portrait.json',
      '\uFEFF' + JSON.stringify({
        schema_version: 2, engine: 'mx-studio', scene: scenePath, assets: [],
        width: 180,
        height: 320,
        fps: 8,
        audio: audioPath,
        shots: [
          {
            name: '缓存',
            seconds: duration,
            captions: [[0.25, Math.min(1.25, duration), '缓存命中']],
          },
        ],
      }),
    );
    break;
  }
  case 9:
    write('copy-xhs.md', '# 缓存命中\n' + caption);
    break;
}
console.log(JSON.stringify({type:'result', text:JSON.stringify(result), session_id:'acceptance'}));
