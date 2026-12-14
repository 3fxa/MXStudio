#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { safeFile } from '../runtime/motion/files.mjs';

const workspace = fs.realpathSync(process.cwd());
const ffmpeg = process.env.MXSTUDIO_FFMPEG || 'ffmpeg';
const ffprobe = process.env.MXSTUDIO_FFPROBE || 'ffprobe';

function inspect(video, times) {
  const info = JSON.parse(execFileSync(ffprobe, [
    '-v', 'error', '-show_entries',
    'stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,duration:format=duration',
    '-of', 'json', video,
  ], { encoding: 'utf8' }));
  const stream = info.streams.find(item => item.codec_type === 'video');
  if (!stream) throw Error('文件中没有视频轨。');
  const duration = Number(stream.duration ?? info.format.duration);
  const [numerator, denominator] = stream.avg_frame_rate.split('/').map(Number);
  const fps = numerator / denominator;
  if (!(Number.isFinite(fps) && fps > 0)) throw Error('无法读取成片帧率。');
  if (!times.length || !times.every(t => t.trim() && Number.isFinite(Number(t)) && Number(t) >= 0 && Number(t) < duration)) {
    throw Error(`请提供实际 MP4 中的抽帧秒数，范围为 0 至 ${duration} 秒（不含终点）。`);
  }
  const common = ['-nostdin', '-v', 'error', '-xerror'];
  execFileSync(ffmpeg, [...common, '-i', video, '-map', '0:v:0', '-map', '0:a?', '-f', 'null', '-']);
  const dir = fs.mkdtempSync(path.join(path.dirname(video), 'review-'));
  try {
    const frames = [];
    for (const seconds of new Set(times.map(Number))) {
      const file = path.join(dir, `frame-${seconds}s.png`);
      // Seek to the frame containing the requested instant, including inside the last frame.
      const frameTime = Math.floor(seconds * fps + 1e-8) / fps;
      execFileSync(ffmpeg, [...common, '-ss', frameTime.toFixed(8), '-i', video,
        '-map', '0:v:0', '-frames:v', '1', file]);
      if (!fs.statSync(file).size) throw Error('未能抽取画面：' + seconds);
      frames.push({ seconds, file: path.relative(workspace, file) });
    }
    return { ...info, frames };
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

function publish(video) {
  const dir = path.join(workspace, 'output');
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.lstatSync(dir).isDirectory()) throw Error('output 须为任务内的输出目录。');
  const target = path.join(dir, path.basename(video));
  const stage = fs.mkdtempSync(path.join(dir, '.publish-'));
  const ready = path.join(stage, 'reviewed.mp4');
  try {
    // Stage on the destination volume so readers see a completed file on publication.
    fs.copyFileSync(video, ready);
    try {
      fs.linkSync(ready, target);
    } catch (error) {
      if (!['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS'].includes(error.code)) throw error;
      fs.copyFileSync(ready, target, fs.constants.COPYFILE_EXCL);
    }
    return { output: path.relative(workspace, target), bytes: fs.statSync(target).size };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

try {
  const [command, name, ...times] = process.argv.slice(2);
  if (!name || path.extname(name).toLowerCase() !== '.mp4' ||
      !(command === 'inspect' || (command === 'publish' && !times.length))) {
    throw Error('用法：review-video.mjs inspect <任务内.mp4> <秒数...> 或 publish <审核过的.mp4>');
  }
  const video = safeFile(workspace, name.split(path.sep).join('/').replace(/^\.\//, ''));
  const result = command === 'inspect' ? inspect(video, times) : publish(video);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.code === 'EEXIST' ? '交付位置已有同名文件，请使用新版本名。' : error.message);
  process.exitCode = 1;
}
