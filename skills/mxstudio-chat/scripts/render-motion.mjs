#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { playbackRates, safeFile, validPathComponent } from '../runtime/motion/files.mjs';

const packageUrl = new URL('../runtime/motion/package.json', import.meta.url);
const require = createRequire(packageUrl);
const fontPackage = '@fontpkg/source-han-sans-sc-vf/SourceHanSansSC-VF.ttf.woff2';
const workspace = fs.realpathSync(process.cwd());
const ffmpeg = process.env.MXSTUDIO_FFMPEG || 'ffmpeg';
const ffprobe = process.env.MXSTUDIO_FFPROBE || 'ffprobe';
const usage = [
  '在当前任务目录执行，输入与输出路径相对任务目录。',
  'render-motion.mjs check',
  'render-motion.mjs plan <画幅> <清单.json> <成片.mp4> [--shot N] [--cover 封面.png] [--rate 倍速]',
  'render-motion.mjs project <场景工程目录> <成片.mp4> [--start 秒] [--duration 秒]',
  '  [--size 1080x1440] [--fps 24] [--audio 音轨.wav] [--cover 封面.png] [--rate 倍速]',
].join('\n');

function check(condition, message) {
  if (!condition) throw Error(message);
}

function tool(program, args, timeout = 15000) {
  const result = spawnSync(program, args, { encoding:'utf8', windowsHide:true, timeout });
  check(result.status === 0, `${program} 执行失败：${result.error?.message || result.stderr?.trim() || '未知错误'}`);
  return result.stdout;
}

async function ready() {
  const dependencies = {};
  const errors = [];
  for (const [name, resolve] of Object.entries({
    node: () => {
      check(Number(process.versions.node.split('.')[0]) >= 22, '需要 Node.js 22 或以上版本');
      return process.versions.node;
    },
    font: () => path.basename(require.resolve(fontPackage)),
    browser: async () => {
      const { openRenderBrowser } = await import('../runtime/motion/scene-renderer.mjs');
      const browser = await openRenderBrowser();
      try { return browser.version(); }
      finally { await browser.close(); }
    },
    ffmpeg: () => {
      const encoders = tool(ffmpeg, ['-hide_banner','-encoders']);
      check(/\blibx264\b/.test(encoders) && /\baac\b/.test(encoders), 'FFmpeg 需要 libx264 和 AAC 编码器');
      return ffmpeg;
    },
    ffprobe: () => {
      tool(ffprobe, ['-version']);
      return ffprobe;
    },
  })) {
    try { dependencies[name] = await resolve(); }
    catch (error) { errors.push({name, message:error.cause?.message || error.message}); }
  }
  console.log(JSON.stringify({ready_for_motion:errors.length === 0, dependencies, errors}, null, 2));
  if (errors.length) process.exitCode = 1;
}

function relative(name) {
  check(typeof name === 'string', '缺少任务目录内的文件路径');
  const normalized = (process.platform === 'win32' ? name.replaceAll('\\', '/') : name).replace(/^\.\//, '');
  check(!path.isAbsolute(normalized) && !normalized.includes('\\') &&
    normalized.length < 1024 && normalized.split('/').every(validPathComponent), '文件路径须位于当前任务目录');
  return normalized;
}

function directory(name, create = false) {
  if (name === '.') return workspace;
  let target = workspace;
  for (const part of relative(name).split('/')) {
    target = path.join(target, part);
    if (create) {
      try { fs.mkdirSync(target); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    check(fs.lstatSync(target).isDirectory(), '工程目录须为任务内普通目录，且不能使用符号链接');
  }
  return target;
}

function output(name, extension) {
  const local = relative(name);
  check(path.extname(local).toLowerCase() === extension, '输出扩展名需要为 ' + extension);
  const target = path.join(directory(path.posix.dirname(local), true), path.posix.basename(local));
  check(!fs.lstatSync(target, {throwIfNoEntry:false}), '输出已存在，请使用新的版本名：' + local);
  return target;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function number(value, {zero = false} = {}) {
  const parsed = Number(value);
  check(typeof value === 'string' && value.trim() && Number.isFinite(parsed) &&
    (zero ? parsed >= 0 : parsed > 0), '无效的时间或数字：' + value);
  return parsed;
}

function verifyAudio(audio, duration, fps) {
  check(/\.wav$/i.test(audio), '音轨须为 WAV');
  const seconds = Number(tool(ffprobe, ['-v','error','-protocol_whitelist','file,pipe','-f','wav',
    '-show_entries','format=duration','-of','default=nw=1:nk=1',audio]).trim());
  check(Number.isFinite(seconds) && seconds > 0 &&
    (duration === undefined || seconds <= duration + 1.5 / fps), '音轨不可播放或超出场景时长');
}

function sliceAudio(audio, temp, start, length) {
  const destination = path.join(temp, 'cut.wav');
  tool(ffmpeg, ['-v','error','-nostdin','-protocol_whitelist','file,pipe','-f','wav','-i',audio,
    '-af', `apad,atrim=start=${start}:duration=${length},asetpts=PTS-STARTPTS`,
    '-c:a','pcm_s16le',destination], 120000);
  return destination;
}

async function run() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') { console.log(usage); return; }
  if (command === 'check') { check(!args.length, usage); await ready(); return; }
  check(command === 'plan' || command === 'project', usage);
  const { values, positionals } = parseArgs({
    args, allowPositionals:true, options:{
      shot:{type:'string'}, cover:{type:'string'}, rate:{type:'string'}, start:{type:'string'},
      duration:{type:'string'}, size:{type:'string'}, fps:{type:'string'}, audio:{type:'string'},
    },
  });
  const fromPlan = command === 'plan';
  if (fromPlan) {
    check(positionals.length === 3 && !['start','duration','size','fps','audio'].some(key => key in values), usage);
  } else {
    check(positionals.length === 2 && values.shot === undefined, usage);
  }
  const rate = values.rate === undefined ? 1 : number(values.rate);
  check(playbackRates.includes(rate), '视频导出倍速应为 1、1.2、1.5 或 2');
  const { readMotionPlan, createMotionProject, motionRatios } = await import('../runtime/motion/motion-project.mjs');
  const { SceneRenderer } = await import('../runtime/motion/scene-renderer.mjs');
  const target = output(positionals.at(-1), '.mp4');
  const cover = values.cover === undefined ? null : output(values.cover, '.png');
  const temp = fs.mkdtempSync(path.join(path.dirname(target), '.mxstudio-render-'));
  const renderer = new SceneRenderer();
  try {
    let project, audio, config, audioStart = 0, rangeStart = 0, length;
    if (fromPlan) {
      const [format, manifest] = positionals;
      check(Object.hasOwn(motionRatios, format), '画幅应为 portrait_3_4、portrait、landscape 或 square');
      const plan = readMotionPlan(workspace, format, relative(manifest), null);
      const total = plan.shots.reduce((sum, shot) => sum + shot.seconds, 0);
      let shots = plan.shots;
      if (values.shot !== undefined) {
        const shot = number(values.shot);
        check(Number.isInteger(shot) && shot <= shots.length, '镜头编号应为清单中的整数编号，从 1 开始');
        audioStart = shots.slice(0, shot - 1).reduce((sum, item) => sum + item.seconds, 0);
        shots = [shots[shot - 1]];
        length = shots[0].seconds;
      }
      if (plan.audio) {
        audio = safeFile(workspace, plan.audio);
        verifyAudio(audio, total, plan.fps);
        if (plan.voice_sync !== undefined)
          check(createHash('sha256').update(fs.readFileSync(audio)).digest('hex') === plan.voice_sync?.audio_sha256,
            '音轨与清单绑定的 SHA-256 不一致');
      }
      project = path.join(temp, 'project');
      createMotionProject(project, workspace, plan, {start:audioStart, shots});
      config = readJson(path.join(project, 'editor.json'));
    } else {
      project = directory(positionals[0]);
      safeFile(project, 'index.html');
      const editor = fs.lstatSync(path.join(project, 'editor.json'), {throwIfNoEntry:false});
      config = editor ? readJson(safeFile(project, 'editor.json')) : {};
      if (values.size !== undefined) config.size = values.size;
      if (values.fps !== undefined) config.fps = number(values.fps);
      if (!config.size || !config.fps) throw Error('无 editor.json 的工程需提供 --size 和 --fps');
      const defaultAudio = 'audio/final.wav';
      if (values.audio !== undefined) audio = safeFile(workspace, relative(values.audio));
      else if (fs.lstatSync(path.join(project, defaultAudio), {throwIfNoEntry:false}))
        audio = safeFile(project, defaultAudio);
      if (audio) verifyAudio(audio, config.duration, config.fps);
      rangeStart = audioStart = values.start === undefined ? 0 : number(values.start, {zero:true});
      if (values.duration !== undefined) length = number(values.duration);
      else if (rangeStart > 0) {
        check(Number.isFinite(config.duration), '缺少工程时长，请为截取区间提供 --duration');
        length = config.duration - rangeStart;
      }
    }
    if (length !== undefined)
      check(length > 0 && (fromPlan || !Number.isFinite(config.duration) ||
        rangeStart + length <= config.duration + 1e-7), '导出区间超出原场景时长');
    if (audio && length !== undefined) audio = sliceAudio(audio, temp, audioStart, length);
    await renderer.validate(project, config);
    const staged = path.join(temp, 'result.mp4');
    await renderer.video(project, config, staged, audio, rate, {start:rangeStart, length});
    if (cover) {
      const coverTime = rangeStart + Math.min((length ?? config.duration ?? 0) / 2, 1);
      const coverTemp = fs.mkdtempSync(path.join(path.dirname(cover), '.mxstudio-cover-'));
      try {
        const png = path.join(coverTemp, 'cover.png');
        await renderer.poster(project, config, coverTime, png);
        fs.linkSync(png, cover);
        try { fs.linkSync(staged, target); }
        catch (error) {
          fs.unlinkSync(cover);
          throw error;
        }
      } finally { fs.rmSync(coverTemp, {recursive:true, force:true}); }
    } else {
      fs.linkSync(staged, target);
    }
    console.log(JSON.stringify({output:path.relative(workspace, target), size:config.size,
      fps:config.fps, playback_rate:rate, audio:!!audio,
      ...(cover ? {cover:path.relative(workspace, cover)} : {})}, null, 2));
  } finally {
    try { await renderer.close(); }
    finally { fs.rmSync(temp, {recursive:true, force:true}); }
  }
}

try { await run(); }
catch (error) {
  console.error(error.message);
  if (error.cause?.message) console.error(error.cause.message);
  process.exitCode = 1;
}
