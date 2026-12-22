import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const reviewNote = '保留已确认的短段构图，把运动圆改成绿色。';

export function makeCandidate({stage, work, installed, revised}) {
  const {prompt, workspace, run_id} = work;
  const context = prompt.split('\n').findLast(line => line.startsWith('{"task_id":'));
  const task = context ? JSON.parse(context) : {stage};
  assert.equal(task.stage, stage);
  if (context) assert.equal(task.run_id, run_id);
  if (stage === 2) assert.match(prompt, /<workbench-topic-skill /);
  else assert.match(prompt, new RegExp('只执行第 ' + stage + ' 步'));
  if (stage === 7 && revised) assert.ok(prompt.includes(reviewNote));
  const caption = '缓存命中时可读取已经保留的数据。\n';
  if ([6, 7].includes(task.stage)) {
    const skill = path.join(installed, 'skills/animate-explainer-scenes/SKILL.md');
    assert.ok(prompt.includes(fs.readFileSync(skill, 'utf8')));
    const accepted = task.confirmed.find(item => item.stage === 4);
    const input = path.join(workspace, 'voice-input', task.run_id);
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
    fs.mkdirSync(path.dirname(path.join(workspace, name)), {recursive:true});
    fs.writeFileSync(path.join(workspace, name), content);
    result.artifacts.push(name);
  }
  switch (task.stage) {
    case 1:
      write(`course/${task.run_id}/course-transcript.md`, '缓存命中时可以直接读取副本。');
      break;
    case 2:
      result.choices = ['缓存命中', '缓存缺失', '数据读取', '缓存写入', '替换策略', '访问次数', '重复读取', '预取数据', '网页响应', '冷启动',
        '缓存过期', '主动刷新', '并发访问', '本地缓存', '共享缓存', '热点数据', '缓存键', '更新顺序', '缓存容量', '过期时间'];
      result.choice_details = result.choices.map(topic => '讲清'+topic+'的工作方式。');
      break;
    case 4:
      write('narration.md', caption);
      break;
    case 6:
    case 7: {
      const motion = 'motion/' + task.run_id;
      fs.mkdirSync(path.join(workspace, motion), {recursive:true});
      const scenePath = motion + '/scene.js';
      const audioPath = motion + '/fixture.wav';
      const duration = task.stage === 6 ? 1 : 2;
      const initialSource = `export function createScene({ctx,width,height,headLibrary}) {return {render(t) {ctx.fillStyle='white';ctx.fillRect(0,0,width,height);ctx.fillStyle='#654eee';ctx.beginPath();ctx.arc(44+t*23,120,26,0,Math.PI*2);ctx.fill();headLibrary.draw(ctx,'explaining',{x:130,y:235,size:54,angle:Math.sin(t*2)*.08});}};}`;
      const source = revised ? initialSource.replace('#654eee', '#007c60') : initialSource;
      if (task.stage === 7) {
        const sample = task.confirmed.find(item => item.stage === 6);
        const scene = sample.candidate.artifacts.find(item => item.path.endsWith('/scene.js'));
        const approved = path.join(workspace, 'approved-sample', sample.candidate_id, scene.path);
        assert.equal(fs.readFileSync(approved, 'utf8'), initialSource);
      }
      write(scenePath, source);
      execFileSync('ffmpeg', [
        '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=24000',
        '-t', String(duration), path.join(workspace, audioPath),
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
  return result;
}
