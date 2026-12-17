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
  if (task?.workflow === workflow && task.video_flow === 'mx-studio-key-shots') {
    return productionStages.map((name, index) => ({5:'关键镜头确认', 6:'制作成片', 7:'成片审核'})[index] || name);
  }
  if (task?.workflow === workflow && task.video_flow === 'mx-studio-short-preview') {
    return productionStages.map((name, index) => index === 5 ? '动态短段' : name);
  }
  return !task || task.workflow === workflow ? productionStages : legacyStages;
}

// Keep title punctuation intact. Old title-only lists still render as Markdown.
export function outlineEntries(outline) {
  const entries = [];
  for (const block of outline.split(/\r?\n(?=[ \t]*(?:[-*+]|\d+[.、)])[ \t]+)/)) {
    const match = block.trim().match(/^(?:[-*+]|\d+[.、)])[ \t]+\*\*([^\r\n]+?)\*\*([\s\S]*)$/);
    if (!match) return [];
    const heading = match[1].trim();
    const point = match[2].trim().replace(/^(?:[：:]|—+|- )\s*/, '');
    if (!heading || !point) return [];
    entries.push({heading, point});
  }
  return entries;
}

// Read both the current outline and earlier material snapshots.
export function courseReading(markdown, preserveNotes = false) {
  const titleLine = markdown.match(/^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?(?:内容名称|课程名称|课程标题|课程名|视频标题|仓库名称|仓库名|标题|名称)(?:\*\*)?[ \t]*[：:][ \t]*(?:\*\*)?[ \t]*(.+)$/m);
  const title = titleLine?.[1].trim().replace(/^\*\*(.+)\*\*$/, '$1') || '';
  const introLine = markdown.match(/^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?(?:一句话介绍|内容简介|简介)(?:\*\*)?[ \t]*[：:][ \t]*(?:\*\*)?[ \t]*(.+)$/m);
  const intro = introLine?.[1].trim().replace(/^\*\*(.+)\*\*$/, '$1') || '';
  let body = markdown;
  if (titleLine) body = body.replace(titleLine[0], '');
  if (introLine) body = body.replace(introLine[0], '');
  body = body.trim();
  if (preserveNotes) return {title, intro, outline:body.replace(/^(?:#{1,6}\s+)?(?:内容|课程)大纲[：:]?(?:\r?\n|$)/, '').trim()};
  const outline = body.match(/^(?:#{1,6}[ \t]+)?(?:\*\*)?(?:内容|课程)(?:大纲|结构)(?:\*\*)?[ \t]*[：:]?(?:\*\*)?[ \t]*$/m);
  const excerpt = outline ? body.slice(outline.index + outline[0].length).trimStart() : body.replace(
    /^(?:\*\*)?(?:课程来源|来源|字幕(?:数据)?|总时长)(?:\*\*)?[ \t]*[：:][^\r\n]*(?:\r?\n|$)/gm, '',
  );
  const notes = excerpt.search(/^(?:#{1,6}[ \t]+|(?:\*\*)?)(?:课程来源(?:与制作要求)?|资料缺口|待确认规格|制作要求|来源|备注)(?:\*\*)?[ \t]*(?:[：:]|$)/m);
  return {title, intro, outline:(notes < 0 ? excerpt : excerpt.slice(0, notes)).trim()};
}
