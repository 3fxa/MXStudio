import { courseUrl, hasSubtitleCues, readCourse } from './course-input.mjs';

export const bilibiliMethod = {
  kind:'bilibili_subtitles',
  matches: (source, task) => !hasSubtitleCues(source) && Boolean(courseUrl(source)) &&
    !task?.artifacts?.some(item => item.type === 'course_source' && /\.(srt|vtt)$/i.test(item.filename)),
  description:'遇到 B 站视频，默认先用工作台的 B 站 AI 字幕接口，无需搜索网页，本轮直接回复 {"kind":"bilibili_subtitles","summary":"请求字幕","content":"读取视频原文","choices":[],"artifacts":[]}。需要登录时工作台会提示用户扫码，拿到字幕后再整理。',
  progress:'正在获取 B 站 AI 字幕',
  read:readCourse,
};

export const inputMethods = [bilibiliMethod];

export function methodInstructions(methods) {
  return methods.map(method => '可选工具 kind="' + method.kind + '"（请求时 choices、artifacts 留空） ' + method.description + '\n').join('');
}
