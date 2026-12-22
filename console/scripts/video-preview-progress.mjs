// The editor owns playback and published revisions. The task owns stage order and approval.
import { keyShotFlow } from './task-plan.mjs';

const videoStages = [
  [4, 'narration', '口播稿'],
  [6, 'sample', '代表短段'],
  [7, 'scenes', '完整视频制作'],
  [8, 'review', '整片审阅'],
  [9, 'delivery', '材料包导出'],
];

export function videoPreviewProgress(task, media, samplePreview) {
  const manual = task.plan?.progression === 'manual';
  const available = manual ? [...videoStages, [10, 'publishing', '发布材料']] : videoStages;
  const plannedSteps = task.plan ? available.filter(([number]) => task.plan.steps.includes(number)) : available;
  const activeStep = plannedSteps.find(([number]) => number === task.stage);
  const finished = new Set([...task.decisions, ...(task.accepted || [])].map(result => result.stage));
  const lastProgress = task.events.findLast(event => event.type === 'progress' && event.run_id === task.run_id);
  const stages = plannedSteps.map(([number, id, name]) => {
    const current = task.stage === number;
    const status = finished.has(number) ? 'ready' : current
      ? ({running:'running', waiting:'waiting', failed:'failed', interrupted:'failed', cancelled:'failed'}[task.status] || 'pending')
      : 'pending';
    const videoDelivery = id === 'delivery' && (manual || task.plan?.goal === 'video');
    const row = {id, name:videoDelivery ? '导出视频与工程' : name, status, message:''};
    if (number === 6 && task.video_flow === keyShotFlow) row.name = '三个关键镜头';
    if (current) {
      if (status === 'running') row.message = lastProgress?.message || '正在准备制作资料';
      if (status === 'waiting') row.message = '等待你确认当前版本';
      if (status === 'failed') row.message = task.error || '执行已停止';
    }
    if (number === (samplePreview ? 6 : 7)) {
      const scenes = media?.stages?.find(item => item.id === 'scenes');
      if (scenes?.total) Object.assign(row, {done:scenes.done, total:scenes.total});
    }
    return row;
  });
  const previews = (media?.previews || []).map(item =>
    samplePreview && item.stage === 'scenes' ? {...item, stage:'sample'} : item);
  return {...media, stages, previews, current:activeStep?.[1], syncWarning:'',
    updatedAt:task.status === 'running' ? task.updated_at : null};
}

export function attachVideoProgress(server, getTask, samplePreview) {
  // Let the editor perform its own origin checks and attach its playable revision URL.
  server.prependListener('request', (req, res) => {
    if (req.method !== 'GET' || req.url?.split('?')[0] !== '/api/progress') return;
    const end = res.end;
    res.end = function (body, ...args) {
      if (res.statusCode === 200 && typeof body === 'string') {
        body = JSON.stringify(videoPreviewProgress(getTask(), JSON.parse(body), samplePreview));
      }
      return end.call(this, body, ...args);
    };
  });
}
