import fs from 'node:fs';
import path from 'node:path';
import { readMotionPlan, createMotionProject } from './motion-project.mjs';
import { SceneRenderer } from './scene-renderer.mjs';

const [format, manifest, ...times] = process.argv.slice(2);
if (!format || !manifest) throw Error('用法：node render-draft-frames.mjs <画幅> <清单相对路径> [全片秒数...]');
const workspace = process.cwd();
// Drafts use the same validation as submitted scenes, with no submission list yet.
const plan = readMotionPlan(workspace, format, manifest, null);
const duration = plan.shots.reduce((seconds, shot) => seconds + shot.seconds, 0);
const seconds = times.length ? times.map(Number) : [0.15, 0.5, 0.85].map(fraction => duration * fraction);
if (times.some(time => !time.trim()) || seconds.some(time => !Number.isFinite(time) || time < 0 || time >= duration))
  throw Error('抽帧时间必须位于全片时长内。');
const output = fs.mkdtempSync(path.join(workspace, '.mxstudio-frames-'));
const project = path.join(output, 'project');
const renderer = new SceneRenderer();
try {
  createMotionProject(project, workspace, plan);
  const frames = await renderer.withProject(project, {size:plan.width+'x'+plan.height, fps:plan.fps, duration}, async frame => {
    const result = [];
    for (const [index, time] of seconds.entries()) {
      const target = path.join(output, 'frame-'+(index+1)+'.png');
      fs.writeFileSync(target, await frame(time));
      result.push({time_seconds:time, path:path.relative(workspace,target).split(path.sep).join('/')});
    }
    return result;
  });
  console.log(JSON.stringify({schema_version:1, frames}));
} catch (error) {
  fs.rmSync(output, {recursive:true, force:true});
  throw error;
} finally {
  try { await renderer.close(); }
  finally { fs.rmSync(project, {recursive:true, force:true}); }
}
