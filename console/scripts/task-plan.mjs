import { workflow } from '../public/production-workflow.mjs';

export const keyShotFlow = 'mx-studio-key-shots';
export const hasMotionSample = task => task.video_flow === keyShotFlow || task.video_flow === 'mx-studio-short-preview';
const videoReviews = ['short_preview','final_preview'];

const capabilities = {
  course_outline: {stage:1, needs:['course_source']},
  topics: {stage:2, needs:['course_outline']},
  research_plan: {stage:3, needs:['topic']},
  narration: {stage:4, needs:['topic']},
  short_preview: {stage:6, needs:['narration']},
  editable_project: {stage:7, needs:['narration']},
  final_preview: {stage:8, needs:['editable_project']},
  video: {stage:9, needs:['final_preview']},
  publishing_materials: {stage:9, needs:['final_preview']},
};

const startInputs = {
  course:'course_source',
  topic:'topic',
  narration:'narration',
};
const goalsByStart = {
  course:['course_outline','topics','research_plan','narration','video','publishing_materials'],
  topic:['research_plan','narration','video','publishing_materials'],
  narration:['narration','video','publishing_materials'],
};
const reviewByStage = {
  1:'course_outline', 2:'topics', 3:'research_plan', 4:'narration',
  6:'short_preview', 7:'editable_project', 8:'final_preview', 9:'publishing_materials',
};
const reviewNames = Object.values(reviewByStage);
const configuredFields = ['start_from','goal','inputs','review_points','audio_mode','progression'];
const manualGoals = ['course_outline','topics','research_plan','narration','video','publishing_materials'];
const manualGoalsByStart = {
  course:['topics','course_outline'],
  topic:['topic','research_plan','narration'],
  narration:['narration','video'],
};
const manualStage = {topic:2, course_outline:1, topics:2, research_plan:3, narration:4, video:7, publishing_materials:10};

function check(condition, message) {
  if (!condition) throw Object.assign(new Error(message), {status:400});
}

export function createTaskPlan(input) {
  if (!configuredFields.some(field => Object.hasOwn(input, field))) {
    if (input.course_material === undefined && !input.source_files?.length) return null;
    input = {...input, progression:'manual'};
  }
  const inputs = input.inputs ?? [];
  check(Array.isArray(inputs) && inputs.length <= 1, '请选择一份本次任务的现有产物');
  const startFrom = input.start_from ?? (inputs.length ? inputs[0]?.type : 'course');
  check(typeof startFrom === 'string' && Object.hasOwn(goalsByStart, startFrom), '创作起点无效');
  check(input.progression === undefined || input.progression === 'manual', '制作推进方式无效');
  const manual = input.progression === 'manual';
  const supported = (manual ? manualGoalsByStart : goalsByStart)[startFrom];
  const defaultGoal = manual ? supported[0] : startFrom === 'narration' ? 'video' : 'publishing_materials';
  const goal = input.goal ?? defaultGoal;
  check(supported.includes(goal), '当前创作起点无法满足该目标');
  if (startFrom === 'course') check(!inputs.length, '请用 course_material 提交课程资料');
  else check(inputs[0]?.type === startInputs[startFrom] && typeof inputs[0]?.content === 'string' &&
    inputs[0].content.trim(), `请提供${startFrom === 'narration' ? '口播稿' : '已选题目'}`);

  const review = input.review_points ?? (!manual && startFrom === 'course' && goal === 'publishing_materials'
    ? reviewNames.filter(name => !['course_outline','editable_project'].includes(name)) : videoReviews);
  check(Array.isArray(review) && review.every(name => reviewNames.includes(name)), '确认节点无效');
  const videoGoal = goal === 'video' || goal === 'publishing_materials';
  check(input.audio_mode === undefined ||
    (videoGoal && ['generate','silent'].includes(input.audio_mode)), '配音设置无效');
  const audioMode = input.audio_mode ?? (videoGoal && startFrom === 'narration' ? 'generate' : undefined);
  const available = new Set([startInputs[startFrom]]);
  const steps = [];
  function add(type) {
    if (available.has(type)) return;
    // A topic selected from a generated list is produced by the workbench choice.
    const capability = capabilities[type === 'topic' ? 'topics' : type];
    let requirements = capability.needs;
    if (type === 'narration' && startFrom === 'course') requirements = ['research_plan'];
    if (type === 'editable_project' && review.includes('short_preview')) requirements = ['short_preview'];
    requirements.forEach(add);
    if (!steps.includes(capability.stage)) steps.push(capability.stage);
    available.add(type);
  }
  add(goal);
  const reviewPoints = [...new Set(review)].filter(name =>
    steps.includes(capabilities[name].stage) && (goal !== 'video' || name !== 'publishing_materials') &&
    (!manual || ['short_preview','editable_project','final_preview'].includes(name)));
  if (steps.includes(capabilities.topics.stage) && goal !== 'topics' && !reviewPoints.includes('topics'))
    reviewPoints.push('topics');
  return {plan:{start_from:startFrom, goal, steps, review_points:reviewPoints,
    ...(audioMode && {audio_mode:audioMode}), ...(manual && {progression:'manual'})}, imported:inputs[0]};
}

export function initialStage(plan) {
  return plan.steps[0] ?? manualStage[plan.goal];
}

export function requiresReview(task, stage = task.stage) {
  return !task.plan || task.plan.review_points.includes(reviewByStage[stage]);
}

export function nextStage(task) {
  if (task.plan) {
    const index = task.plan.steps.indexOf(task.stage);
    return index < 0 ? undefined : task.plan.steps[index + 1];
  }
  if (task.stage === 9) return;
  return task.workflow === workflow && task.stage === 4 ? 6 : task.stage + 1;
}

export function reachedStage(task, target) {
  if (!Number.isInteger(target)) return false;
  if (!task.plan) return target >= 1 && target <= task.stage;
  const index = task.plan.steps.indexOf(target);
  return index >= 0 && index <= task.plan.steps.indexOf(task.stage);
}

export function videoExportOnly(task) {
  return task.workflow === workflow && task.stage === 9 &&
    (task.plan?.goal === 'video' || task.plan?.progression === 'manual');
}

export function publishingStage(task) {
  return task.workflow === workflow && (task.stage === 9 && !videoExportOnly(task) ||
    task.stage === 10 && task.plan?.progression === 'manual');
}

export function nextManualGoal(task) {
  if (task.plan?.progression !== 'manual' || task.status !== 'complete') return null;
  const index = manualGoals.indexOf(task.plan.goal);
  const goal = task.plan.goal === 'topic' ? 'research_plan' : index < 0 ? undefined : manualGoals[index + 1];
  return goal ? {goal, stage:manualStage[goal]} : null;
}

export function extendManualPlan(plan, target, input) {
  const next = {...plan, goal:target.goal, steps:[...plan.steps]};
  if (target.goal !== 'video') {
    next.steps.push(target.stage);
    return next;
  }
  const review = input.review_points ?? videoReviews;
  check(Array.isArray(review) && review.every(name => ['short_preview','editable_project','final_preview'].includes(name)), '确认节点无效');
  const audio = input.audio_mode ?? plan.audio_mode ?? (plan.start_from === 'narration' ? 'generate' : undefined);
  check(audio === undefined || ['generate','silent'].includes(audio), '配音设置无效');
  if (audio) next.audio_mode = audio;
  next.review_points = [...new Set(review)];
  if (review.includes('short_preview')) next.steps.push(6);
  next.steps.push(7, 8, 9);
  return next;
}

export function rewindPlan(plan, target) {
  if (plan?.progression !== 'manual') return plan;
  if (target === 1 && plan.steps.includes(2)) target = 2;
  const goal = target >= 6 && target <= 9 ? 'video' : manualGoals.find(goal => manualStage[goal] === target);
  const end = goal === 'video' ? 9 : manualStage[goal];
  return {...plan, goal, steps:plan.steps.filter(stage => stage <= end)};
}
