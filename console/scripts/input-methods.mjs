import { courseUrl, courseUrls, readCourse } from './course-input.mjs';

export const bilibiliMethod = {
  kind:'bilibili_subtitles',
  sources:courseUrls,
  sourceKey:courseUrl,
  matches:source => courseUrls(source).length > 0,
  description:'可选工具：获取 B 站字幕。',
  progress:'正在获取 B 站 AI 字幕',
  read:readCourse,
};

export const inputMethods = [bilibiliMethod];

export function methodInstructions(methods) {
  return methods.map(({kind, description}) => description + (kind === bilibiliMethod.kind ? ' 可在 content 指定输入中的视频链接，默认取全部剩余视频。' : '') + ' 如需调用，先回复 '
    + JSON.stringify({kind, summary:'请求工具', content:'读取资料', choices:[], artifacts:[]}) + '\n').join('');
}
