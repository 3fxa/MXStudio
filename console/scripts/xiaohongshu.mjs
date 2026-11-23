import fs from 'node:fs';
import path from 'node:path';

export const creatorUrl = 'https://creator.xiaohongshu.com/publish/publish?target=video';

export function approvedDraft(task) {
  const decision = task.decisions.find(d => d.stage === 8);
  return decision && task.candidates.find(c => c.candidate_id === decision.candidate_id && c.sha256 === decision.sha256 && c.xhs_draft);
}

export function browserDraftInstructions(task, workspace) {
  if (!task.save_xhs_draft) return '';
  if (task.stage === 8) return `准备小红书视频草稿供人核对。用第7步已确认的成片，必要时在此步导出。将 MP4 和 xhs-draft.json 一起列入 artifacts。清单格式 {"schema_version":1,"title":"最多20字","content":"最多1000字","video":"工作目录内相对路径.mp4"}。缺成片则返回 blocked。第8步只准备材料。`;
  if (task.stage !== 9) return '';
  const c = approvedDraft(task);
  if (!c) return '缺少已确认的小红书视频草稿包。返回 blocked，提示返修第8步。';
  const history = task.candidates.filter(item => item.draft_receipt).map(item => item.draft_receipt);
  return `本步用 Browser Use（cua_repl）操作用户已连接的 Chrome 和现有小红书登录态。只编辑并暂存草稿，最终“发布”留给用户。
目标是 ${creatorUrl} 。使用该工具提供的浏览器、文件上传和截图文档。若浏览器扩展连接不可用（包括 native pipe closed），用同一 Browser Use 的 cua.getApp("Google Chrome") 操作现有 Chrome 窗口，按可见界面选择同一已登录配置。在新标签打开创作中心，必要时用原生文件选择器选择已确认的视频。截图采用当前工具实际支持的接口。在扩展和原生 Chrome 界面都不可用、未登录或素材无法核实时返回 blocked。切勿读取浏览器凭据或启动独立浏览器。
本任务已确认清单：${JSON.stringify(c.xhs_draft)}。只能使用本次执行的已校验视频副本 ${JSON.stringify(approvedVideo(workspace, task.run_id))}。
本任务以往的草稿回执：${JSON.stringify(history)}。打开草稿箱并先核对历史记录。重试时若已存在匹配当前标题、正文及视频的本任务草稿，直接回读。返修时只编辑能唯一确认属于本任务且账号相符的草稿；遇到同名、手动发布或状态不确定时先报告阻塞，不能覆盖其他内容或盲目重建。
填入准确标题与正文，确认上传的成片和预览，点击“暂存离开”。没有收据时检查草稿箱。只在草稿箱见到对应视频条目并重新打开核实标题、正文与视频后报告保存成功。对复核后的页面保留交接标签页。保存可见证据到 workspace 内一张 JPG 或 PNG。将截图和 xhs-draft-receipt.json 列为 artifacts。
回执格式 {"schema_version":1,"package_sha256":"${c.sha256}","video_sha256":"${c.xhs_draft.video_sha256}","title":${JSON.stringify(c.xhs_draft.title)},"account":"页面显示账号","saved_at":"平台显示保存时间（含时区 ISO 8601）","evidence":"截图相对路径"}。使用截图记录和界面真实值。完成后向用户报告草稿标题和手动发布入口。其他平台保留人工交接。`;
}

function approvedVideo(workspace, runId) {
  return path.join(path.dirname(workspace), 'runs', runId, 'approved-video.mp4');
}

export function stageDraftVideo(task, store, verify) {
  if (!task.save_xhs_draft || task.stage !== 9) return;
  const candidate = approvedDraft(task);
  if (!candidate) throw Error('缺少已确认的小红书草稿包，请返修第8步。');
  const sha = candidate.xhs_draft.video_sha256;
  const file = path.join(store.directory(task.task_id), 'candidates', candidate.candidate_id, sha);
  const bytes = fs.readFileSync(file);
  if (verify(bytes) !== sha) throw Error('已确认的视频快照发生变化，请返修第8步。');
  fs.writeFileSync(approvedVideo(store.workspace(task.task_id), task.run_id), bytes, { flag: 'wx', mode: 0o400 });
}
