import { courseUrl, hasSubtitleCues, readCourse } from './course-input.mjs';

export const bilibiliMethod = {
  kind:'bilibili_subtitles',
  matches: (source, task) => !hasSubtitleCues(source) && Boolean(courseUrl(source)) &&
    !task?.artifacts?.some(item => item.type === 'course_source' && /\.(srt|vtt)$/i.test(item.filename)),
  description:'遇到 B 站视频，可优先用 B 站 AI 字幕接口，直接返回 kind="bilibili_subtitles" 即可获取对应分 P 的字幕，无需先搜索网页或查找本地文件。需要登录时，工作台会提示用户扫码。',
  progress:'正在获取 B 站 AI 字幕',
  read:readCourse,
};

export const inputMethods = [bilibiliMethod];

export function methodInstructions(methods) {
  return methods.map(method => '\n可选工具 kind="' + method.kind + '"（请求时 choices、artifacts 留空） ' + method.description).join('');
}
