import { courseUrl, hasSubtitleCues, readCourse } from './course-input.mjs';

export const bilibiliMethod = {
  kind:'bilibili_subtitles',
  matches: (source, task) => !hasSubtitleCues(source) && Boolean(courseUrl(source)) &&
    !task?.artifacts?.some(item => item.type === 'course_source' && /\.(srt|vtt)$/i.test(item.filename)),
  description:'B 站视频优先用 AI 字幕，需登录时工作台会提示扫码。',
  progress:'正在获取 B 站 AI 字幕',
  read:readCourse,
};

export const inputMethods = [bilibiliMethod];

export function methodInstructions(methods) {
  return methods.map(({kind, description}) => description + ' 如需调用，先回复 '
    + JSON.stringify({kind, summary:'请求工具', content:'读取资料', choices:[], artifacts:[]}) + '\n').join('');
}
