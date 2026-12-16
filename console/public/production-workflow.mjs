export const workflow = "mxstudio-materials-v1";
// Keep task files created with the original workflow identifier readable.
export function persistedWorkflow(value) {
  return value === "codex-materials-v1" ? workflow : value;
}
export const maxTaskRequestLength = 100_000;
export const taskRequestLimitMessage = '粘贴的资料与制作要求合计最多 10 万字，请分段输入或改用附件。';
export const courseTranscriptPath = runId => `course/${runId}/course-transcript.md`;
export const contentSummaryPath = runId => `course/${runId}/content-summary.md`;
export const maxSourceBytes = 32 * 1024 * 1024;
export const maxSourceFiles = 12;
export const productionStages = [
  "资料输入",
  "选题",
  "研究与计划",
  "口播稿",
  "选择风格",
  "生成与确认关键帧",
  "视频制作",
  "预览与修改",
  "材料包",
];
export const legacyStages = [
  "资料输入",
  "选题",
  "研究与计划",
  "口播稿",
  "视觉风格",
  "视频制作",
  "预览与修改",
  "发布包",
  "发布与沉淀",
];
export function stagesFor(task) {
  if (task?.workflow === workflow && task.video_flow === 'mx-studio-short-preview') {
    return productionStages.map((name, index) => index === 5 ? '动态短段' : name);
  }
  return !task || task.workflow === workflow ? productionStages : legacyStages;
}
