import fs from 'node:fs';
import path from 'node:path';
import {digest, safeFile, selectedCandidate} from './agent-store.mjs';
import {courseSubtitleFiles} from './course-input.mjs';
import {requestedTopicCount} from './topic-selection.mjs';
import {hasMotionSample, keyShotFlow, publishingStage} from './task-plan.mjs';
import {stagesFor} from '../public/production-workflow.mjs';
import {validPathComponent} from './runtime-paths.mjs';

export function prepareHermesContext(stage, store, repositoryRoot,methods) {
  const {task, runDir, workspace} = stage;
  const directory = path.join(runDir, 'context');
  fs.mkdirSync(directory, {recursive:true});
  const write = (name, value) => {
    const file = path.join(directory, name);
    fs.writeFileSync(file, value, {mode:0o600});
    return file;
  };
  const taskDirectory = store.directory(task.task_id);
  const referenceRoot = path.join(taskDirectory,'references');
  fs.mkdirSync(referenceRoot,{recursive:true});
  if (fs.lstatSync(referenceRoot).isSymbolicLink()) throw Error('不接受符号链接');
  const snapshot = candidate => {
    const files = (candidate.artifacts || []).map(artifact => {
      const source = safeFile(taskDirectory, `candidates/${candidate.candidate_id}/${artifact.sha256}`);
      const bytes = fs.readFileSync(source);
      if (digest(bytes) !== artifact.sha256) throw Error('已确认附件发生变化：' + artifact.path);
      const parts = [candidate.candidate_id,...artifact.path.split('/')];
      if (!parts.every(validPathComponent) || artifact.path.includes('\\')) throw Error('非法附件路径');
      let target = referenceRoot;
      for (const part of parts.slice(0,-1)) {
        target = path.join(target,part);
        fs.mkdirSync(target,{recursive:true});
        if (fs.lstatSync(target).isSymbolicLink()) throw Error('不接受符号链接');
      }
      target = path.join(target,parts.at(-1));
      if (fs.existsSync(target)) safeFile(referenceRoot,parts.join('/'));
      if (!fs.existsSync(target) || !fs.readFileSync(target).equals(bytes)) fs.writeFileSync(target, bytes);
      return {name:artifact.path, path:target};
    });
    return {stage:candidate.stage, candidate_id:candidate.candidate_id,
      content_file:write(candidate.candidate_id + '.md', candidate.content || ''),
      choices:candidate.choices, choice_details:candidate.choice_details, files};
  };
  const rewind = task.events?.findLast(event => event.stage < task.stage &&
    ['feedback','retry'].includes(event.type))?.revision;
  const feedback = task.feedback.filter(item => (item.target_stage == null || item.target_stage === task.stage) &&
    (rewind == null || item.revision > rewind)).map(({message,shot,time_seconds,candidate_id}) =>
      ({message,shot,time_seconds,candidate_id}));
  const previous = task.candidates.findLast(candidate => candidate.stage === task.stage &&
    (rewind == null || candidate.revision > rewind));
  const approved = [];
  for (let step = 1; step < task.stage; step++) {
    const candidate = selectedCandidate(task, step);
    if (!candidate) continue;
    const decision = task.decisions.find(item => item.candidate_id === candidate.candidate_id);
    approved.push({...snapshot(candidate),choice:decision?.choice,note:decision?.note});
  }
  const drafts = [];
  const seenRuns = new Set();
  for (const event of [...(task.events || [])].reverse()) {
    if (event.stage !== task.stage) break;
    if (!['failed','interrupted','cancelled'].includes(event.type) ||
      !/^[a-f0-9-]{36}$/.test(event.run_id) || seenRuns.has(event.run_id)) continue;
    seenRuns.add(event.run_id);
    const files = [path.join(taskDirectory,'runs',event.run_id,'submission','files'),
      path.join(workspace,'motion',event.run_id)].filter(file => fs.existsSync(file));
    if (files.length) drafts.push({run_id:event.run_id,paths:files,confirmed:false});
    if (drafts.length === 3) break;
  }
  const inputs = (task.artifacts || []).filter(item => item.state === 'current')
    .filter(item => item.confirmation_status !== 'pending' && (item.source === 'user' || item.type === 'topic')).map(item => {
      const result = {type:item.type, name:item.filename, detail:item.detail || item.details};
      if (item.content) result.content_file = write(item.artifact_id + '-v' + item.version + '.txt', item.content);
      if (item.path) {
        const source = safeFile(taskDirectory, item.path);
        if (item.sha256 && digest(fs.readFileSync(source)) !== item.sha256) throw Error('输入文件已变化');
        result.path = source;
      }
      return result;
    });
  const course = selectedCandidate(task, 1);
  const subtitles = /^[a-f0-9-]{36}$/.test(course?.run_id || '') ? courseSubtitleFiles(path.join(taskDirectory,'runs',course.run_id))
    .map(name => path.join(taskDirectory,'runs',course.run_id,'course',name)) : [];
  const skill = name => path.join(repositoryRoot, 'skills', name, 'SKILL.md');
  const skills = task.stage === 2 ? [skill('select-course-topics')]
    : task.stage === 4 ? [skill('write-narration-storyboard')]
    : [5,6,7].includes(task.stage) ? [skill('produce-course-video'),skill('animate-explainer-scenes')]
    : publishingStage(task) ? [skill('prepare-publishing-kit')]
    : task.stage === 8 ? [skill('review-deliverables')] : [];
  const skillSnapshots = skills.map((source,index) => ({source,
    snapshot:write('skill-' + index + '.md',fs.readFileSync(source))}));
  const delivery = {
    1:'交付目录中保存 outline.md 大纲和一份或多份正文（逐字稿或整理稿，UTF-8 .md/.txt）。',
    2:`提供 ${requestedTopicCount(task)} 个选题，在交付目录写 topics.json，内容为 [{"title":"标题","detail":"知识点说明"}]。`,
    3:'提交研究计划，说明问题、证据、讲解路径和资料缺口。',
    4:'只需把完整口播写入交付目录的 narration.md。',
    5:'提供三个视觉方向，choices 与不同的 PNG/JPG 参考图片一一对应。',
    6:hasMotionSample(task) ? '规划全片并制作三个动态关键镜头，等待用户确认后再制作全片。' : '提交至少两张新制作的不同关键帧。',
    7:'复用已确认设计，制作覆盖完整口播的可编辑动画工程。',
    8:'核对预览和工程，注明实际观看试听范围及尚未验证部分。',
  };
  const video = task.video_flow === keyShotFlow && [6,7].includes(task.stage);
  const context = {
    schema_version:1, task_id:task.task_id, run_id:task.run_id, revision:task.revision,
    stage:task.stage, title:stagesFor(task)[task.stage - 1], workspace, workflow:task.workflow, video_flow:task.video_flow,
    request_file:write('request.md', task.request ?? ''),
    source_file:write('source.txt', task.course_material ?? task.request ?? ''),
    inputs, approved, previous:previous ? snapshot(previous) : undefined, drafts, subtitles, feedback,
    formats:task.formats, platforms:task.platforms, audio_mode:task.plan?.audio_mode,
    optional_subtitles:methods.length ? '如需工作台获取 B 站字幕，在交付目录写 subtitles.txt（链接或全部）后结束本轮。' : undefined,
    output_dir:'delivery-' + task.run_id,
    handoff:'只写当前工作目录。交付后自然回复。无法完成时在交付目录写 blocked.txt 说明原因。等待后台子任务时写 waiting.txt 并结束本轮。',
    manifest:[1,2,4].includes(task.stage) ? undefined :
      '工程和附件按原路径保存。在交付目录写 result.json，仅列工作目录相对路径 {"artifacts":[],"choices":[]}，可附 content 说明。',
    skills, skill_snapshots:skillSnapshots,
    delivery:publishingStage(task) ? '按平台提交 copy-<platform>.md，工作台负责导出材料，不公开发布。' : delivery[task.stage],
    narration_context:fs.existsSync(path.join(workspace,'voice-input',task.run_id,'context.json'))
      ? path.join(workspace,'voice-input',task.run_id,'context.json') : undefined,
    video:video ? {
      directory:'motion/' + task.run_id,
      storyboard_guide:path.join(repositoryRoot,'console/scripts/storyboard-format.md'),
      scene_guide:path.join(repositoryRoot,'console/scripts/motion-format.md'),
      audio_guide:path.join(repositoryRoot,'skills/sync-narration-audio/references/workbench.md'),
      cues:'voice-input/' + task.run_id + '/cues.json',
      sample:courseSample(task),
      delivery:'提交根目录 storyboard.json 与 motion/<run_id>/storyboard.md；也可提交 v2 清单、scene.js 与依赖。改稿时保留原稿，另交 motion/<run_id>/narration.md 并重建拍号。工作台负责正式渲染。',
      repair:task.auto_repair,
    } : undefined,
  };
  const output = path.join(workspace,context.output_dir);
  if (!fs.existsSync(output)) fs.mkdirSync(output);
  if (fs.lstatSync(output).isSymbolicLink()) throw Error('交付目录不接受符号链接');
  const contextFile = write('status.json', JSON.stringify(context,null,2) + '\n');
  return {context, contextFile};
}

function courseSample(task) {
  const sample = task.stage === 7 && selectedCandidate(task,6);
  return sample ? 'approved-sample/' + sample.candidate_id : undefined;
}
