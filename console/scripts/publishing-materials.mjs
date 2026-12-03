import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { workflow } from '../public/production-workflow.mjs';
import { digest, requireThat, safeFile } from './agent-store.mjs';

const runCommand = promisify(execFile);

function parseCopy(markdown) {
  const raw = markdown.trim();
  const sections = new Map();
  let current;
  for (const line of raw.split(/\r?\n/)) {
    const field = line.match(/^\s*(?:#{1,6}\s+)?(标题(?:[（(]主选[）)])?|正文|(?:话题)?标签|话题)\s*(?:[：:]\s*(.*))?\s*$/);
    if (field) {
      const key = field[1].startsWith('标题') ? 'title' : field[1] === '正文' ? 'content' : 'tags';
      current = sections.has(key) ? undefined : [];
      if (current) {
        sections.set(key, current);
        if (field[2]) current.push(field[2]);
      }
    } else if (/^\s*#{1,6}\s+/.test(line)) current = undefined;
    else if (current) current.push(line);
  }
  const title = sections.get('title')?.find(line => line.trim())?.trim().replace(/^「(.*)」$/, '$1') || '';
  const body = sections.get('content')?.join('\n').trim() || '';
  const tags = sections.get('tags')?.join(' ').trim();
  return { title, content:body && tags ? `${body}\n\n${tags}` : body, raw_copy:title && body ? '' : raw };
}

function delivery(task, candidateId) {
  requireThat(task.workflow === workflow && task.stage === 9 && task.platforms.includes('xhs'), '当前任务没有小红书发布材料', 404);
  const approved = task.status === 'complete' && task.decisions.find(item => item.stage === 9);
  const candidate = task.status === 'waiting' ? task.candidate : approved && task.candidates.find(item =>
    item.candidate_id === approved.candidate_id && item.sha256 === approved.sha256);
  requireThat(candidate?.stage === 9 && candidate.candidate_id === candidateId && /^[a-f0-9-]{36}$/.test(candidateId),
    '发布材料版本已更新，请刷新后重试', 409);
  const find = name => candidate.artifacts.find(item => item.path === name);
  const video = ['portrait_3_4', ...task.formats].map(format => find(`video-${format}.mp4`)).find(Boolean) || null;
  const cover = candidate.artifacts.find(item => /^cover\.(png|jpe?g)$/i.test(item.path)) || null;
  return { video, cover, copy:find('copy-xhs.md') };
}

function snapshot(directory, candidateId, artifact) {
  requireThat(/^[a-f0-9]{64}$/.test(artifact.sha256), '附件版本无效', 409);
  return safeFile(directory, `candidates/${candidateId}/${artifact.sha256}`);
}

export function publishingMaterials(task, directory, candidateId) {
  const { cover, video, copy } = delivery(task, candidateId);
  if (!copy) return {title:'', content:'', raw_copy:'', cover, video};
  const bytes = fs.readFileSync(snapshot(directory, candidateId, copy));
  requireThat(digest(bytes) === copy.sha256, '文案附件已变化，请重新生成', 409);
  return {...parseCopy(bytes.toString('utf8')), cover, video};
}

function ensureDirectory(directory) {
  try { fs.mkdirSync(directory, {mode:0o700}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  requireThat(fs.lstatSync(directory).isDirectory(), '发布材料目录无效', 409);
}

async function fileDigest(file) {
  const hash = createHash('sha256');
  for await (const bytes of fs.createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

export async function namedPublishingFile(task, directory, candidateId, sha256) {
  const { cover, video } = delivery(task, candidateId);
  const artifact = [cover, video].find(item => item && item.sha256 === sha256);
  requireThat(artifact, '找不到当前版本的封面或视频', 404);
  const source = snapshot(directory, candidateId, artifact);
  const output = path.join(directory, 'publishing');
  const version = path.join(output, candidateId);
  ensureDirectory(output);
  ensureDirectory(version);
  const target = path.join(version, path.basename(artifact.path));
  const existing = fs.lstatSync(target, {throwIfNoEntry:false});
  requireThat(!existing || existing.isFile(), '发布附件路径无效', 409);
  if (existing && await fileDigest(target) === sha256) return target;

  const temporary = path.join(version, `.${randomUUID()}.tmp`);
  try {
    await fs.promises.copyFile(source, temporary, fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL);
    requireThat(await fileDigest(temporary) === sha256, '附件已变化，请重新生成', 409);
    await fs.promises.rename(temporary, target);
  } finally {
    await fs.promises.rm(temporary, {force:true});
  }
  return target;
}

export async function revealPublishingFile(file) {
  const options = {timeout:5000, windowsHide:true};
  try {
    if (process.platform === 'darwin') await runCommand('/usr/bin/open', ['-R', file], options);
    else if (process.platform === 'win32') {
      const child = execFile('explorer.exe', [`/select,${file}`], {windowsHide:true});
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
    } else await runCommand('xdg-open', [path.dirname(file)], options);
  } catch {
    requireThat(false, '暂时无法打开文件夹，请重试', 503);
  }
}
