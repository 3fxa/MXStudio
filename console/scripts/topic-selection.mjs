import { courseRequestForStage } from './course-input.mjs';

export const defaultTopicCount = 10;
export const topicDetailInstruction = '每题说明约 30～50 字，优先用一句话直接讲清视频会解释的一个知识点，必要时用第二句补足原理。省略背景、推荐理由和「知识点：」「说明：」等开头标签。';
const countText = '([0-9０-９]+|[零〇一二两三四五六七八九十百千]+)';
const topicNoun = '(?:(?:课程|短视频)[ \t]*)?(?:选题|题目)';
const countVerb = '(?:给(?:我|出)?|提供|生成|推荐|需要|想要|我要|改(?:成|为)|调整(?:到|为)|增加到|减少到)';
const countUnit = '[ \t]*(?:个|道|条)';
const sentenceEnd = '(?=$|[ \t\r\n，。；、！？,.!?;])';
const topicCountPatterns = [
  new RegExp(topicNoun + '(?:的?(?:数量|个数))?[ \t]*(?:[:：=]|' + countVerb + '|设为|要)?[ \t]*(?:恰好[ \t]*)?' + countText + '(?:' + countUnit + ')?' + sentenceEnd, 'g'),
  new RegExp(countVerb + '[ \t]*(?:恰好[ \t]*)?' + countText + countUnit + '[ \t]*' + topicNoun, 'g'),
  new RegExp('^[ \t]*' + countText + countUnit + '[ \t]*' + topicNoun + '(?:[。！!])?[ \t]*$', 'gm'),
];
const feedbackCountPatterns = [
  ...topicCountPatterns,
  new RegExp(countVerb + '[ \t]*' + countText + countUnit + '(?=就行|即可|吧|' + sentenceEnd + ')', 'g'),
  new RegExp('^[ \t]*' + countText + '(?:' + countUnit + ')?(?:[ \t]*' + topicNoun + ')?[ \t]*[。！!]?$','g'),
];

function positiveCount(value) {
  const ascii = value.normalize('NFKC');
  let count = Number(ascii);
  if (Number.isNaN(count)) {
    const digits = '零一二三四五六七八九';
    const units = {十:10, 百:100, 千:1000};
    count = 0;
    let digit = 0;
    for (const character of ascii.replaceAll('两', '二').replaceAll('〇', '零')) {
      if (units[character]) {
        count += (digit || 1) * units[character];
        digit = 0;
      } else digit = digit * 10 + digits.indexOf(character);
    }
    count += digit;
  }
  return Number.isSafeInteger(count) && count > 0 ? count : null;
}

function countFromText(text, feedback = false) {
  const patterns = feedback ? feedbackCountPatterns : topicCountPatterns;
  const matches = patterns.flatMap(pattern => [...text.matchAll(pattern)]);
  return matches.toSorted((a, b) => b.index - a.index).map(match => positiveCount(match[1])).find(Boolean);
}

export function hasRequestedTopics(choices, count) {
  return Array.isArray(choices) && choices.length === count &&
    choices.every(choice => typeof choice === 'string' && choice.trim()) &&
    new Set(choices.map(choice => choice.trim())).size === count;
}

export function requestedTopicCount(task) {
  for (const item of (task.feedback || []).toReversed()) {
    if (![1, 2].includes(item.target_stage)) continue;
    const count = countFromText(item.message.trim(), item.target_stage === 2);
    if (count) return count;
  }
  const request = courseRequestForStage(task);
  const instructions = task.course_material === undefined ? request.split(/\r?\n\r?\n[^\r\n]+\.(?:txt|md|srt|vtt)\r?\n/i, 1)[0] : request;
  return task.topic_count ?? countFromText(instructions) ?? defaultTopicCount;
}
