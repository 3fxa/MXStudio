// Task-local Motion worker. MX Studio authors continuous scenes; the workbench
// supplies the isolated player, captions, head library and confirmed exports.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { zipSync } from "fflate";
import { SceneRenderer } from "./scene-renderer.mjs";
import { updateProgress } from "../../vendor/motion-showreel/scripts/lib/editor-progress.mjs";
import { digest, readNarration, safeFile, selectedCandidate } from "./agent-store.mjs";
import { normalizeArtifactPath } from "./runtime-paths.mjs";
import { readMotionPlan, createMotionProject } from "./motion-project.mjs";
import { hasMotionSample, keyShotFlow, requiresReview, videoExportOnly } from "./task-plan.mjs";
import { readMotionNarration } from "./voice-context.mjs";
import { approvedBoard, parseBoard, resolveBoard } from "./storyboard.mjs";
import { narrationCues } from "./storyboard-cues.mjs";

function check(ok, message) {
  if (!ok) throw Error(message);
}

// The viewer consumes an immutable revision after MX Studio has validated it.
async function publish(renderer, root, source, stage, name, options = {}) {
  const id = Date.now() + '-' + randomBytes(4).toString('hex');
  const directory = '.showreel-progress/revisions/' + id + '/project';
  const snapshot = path.join(root, directory);
  fs.mkdirSync(path.dirname(snapshot), {recursive:true});
  try {
    fs.cpSync(source, snapshot, {
      recursive:true, mode:fs.constants.COPYFILE_FICLONE,
      filter(file) {
        if (path.basename(file) === '.showreel-editor') return false;
        const stat = fs.lstatSync(file);
        check(stat.isDirectory() || stat.isFile(), '工程快照包含不支持的文件');
        return true;
      },
    });
    const {size, fps, duration} = JSON.parse(fs.readFileSync(safeFile(snapshot, 'editor.json'), 'utf8'));
    const config = {size, fps, duration};
    if (fs.existsSync(path.join(snapshot, 'audio/final.wav'))) {
      const audioFile = safeFile(snapshot, 'audio/final.wav');
      const probe = spawnSync('ffprobe', ['-v','error','-protocol_whitelist','file,pipe','-f','wav',
        '-show_entries','format=duration','-of','default=nw=1:nk=1',audioFile],
        {encoding:'utf8', windowsHide:true, timeout:15000});
      const seconds = Number(probe.stdout?.trim());
      check(probe.status === 0 && seconds > 0 && seconds <= duration + 1.5 / fps,
        '混音不可播放或超出画面时长，请按确认稿对齐音画');
      if (options.requireSync)
        check(duration - seconds <= 1 / fps + .001, '配音结束过早，请按本轮音轨重新对齐镜头');
    }
    const samples = await renderer.validate(snapshot, config, {checkCaptions:options.checkCaptions});
    options.onSamples?.(samples);
    const at = new Date().toISOString();
    const preview = {id, directory, options:config, stage, name, shot:options.shot || null,
      final:!!options.final, publishedAt:at};
    const file = path.join(root, '.showreel-progress/status.json');
    const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    const shots = (state.shots || []).filter(s => !options.shot || s.id !== options.shot);
    if (options.shot) shots.push({id:options.shot, name, preview, updatedAt:at});
    const status = options.shot ? (shots.length === options.total ? 'ready' : 'running')
      : options.waiting === false ? 'ready' : 'waiting';
    updateProgress(root, {stage, status, reopen:status === 'waiting',
      message:options.message || name, ...(options.shot ? {done:shots.length, total:options.total} : {})},
      {preview, previews:[...(state.previews || []), preview], shots});
    return id;
  } catch (error) {
    fs.rmSync(path.dirname(snapshot), {recursive:true, force:true});
    updateProgress(root, {stage, status:'failed', message:String(error.message).slice(0,500)});
    throw error;
  }
}
function writeShotAudio(audio, folder, start, duration) {
  const destination = path.join(folder, 'audio');
  fs.mkdirSync(destination, {recursive:true});
  // The shot player starts at zero, while narration and scene logic share the full-film clock.
  const result = spawnSync('ffmpeg', ['-v','error','-nostdin','-y','-protocol_whitelist','file,pipe',
    '-f','wav','-i',audio,'-af', 'apad,atrim=start=' + start + ':duration=' + duration + ',asetpts=PTS-STARTPTS',
    '-c:a','pcm_s16le',path.join(destination,'final.wav')],
    {encoding:'utf8', windowsHide:true, timeout:120000});
  check(result.status === 0, '镜头音轨截取失败：' + (result.error?.message || result.stderr?.slice(-1000)));
}

function stillProject(folder, width, height, svg) {
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(path.join(folder, 'still.svg'), svg);
  fs.writeFileSync(path.join(folder, 'index.html'), `<!doctype html><meta charset="utf-8"><style>html,body,img{margin:0;width:100%;height:100%;display:block;background:white}</style><img src="still.svg"><script>window.READY=false;window.DUR=1;window.render=()=>{};document.querySelector('img').decode().then(()=>window.READY=true)</script>`);
}
function checkedRevision(root, id) {
  check(/^\d+-[a-f0-9]{8}$/.test(id || ""), "缺少已确认的视频版本");
  return path.dirname(
    safeFile(
      root,
      ".showreel-progress/revisions/" + id + "/project/index.html",
    ),
  );
}

function sameNarration(sync, narration) {
  if (!sync || !narration) return false;
  if (sync.artifact_id) return sync.artifact_id === narration.artifact.artifact_id
    && sync.artifact_version === narration.artifact.version && sync.source_sha256 === narration.artifact.sha256;
  return Boolean(narration.candidate && sync.candidate_id === narration.candidate.candidate_id);
}

function archiveProject(task, directory, runDir, projects) {
  const narration = readNarration(task, directory);
  const authored = selectedCandidate(task, 7);
  check(narration && authored, '缺少视频工程或对应的口播稿');
  const entries = Object.create(null);
  entries['narration.md'] = narration.bytes;
  entries['README.md'] = Buffer.from(
    '# MXStudio 视频工程\n\n`source/` 保存已导出版本的 MXStudio 制作文件，包含动画清单、场景代码、素材和时间轴。'
    + '编辑后可在 `source/` 目录中运行 `node <MXStudio目录>/console/scripts/render-draft-frames.mjs <画幅> <清单相对路径>` 检查实际渲染。\n\n'
    + '`preview/<画幅>/` 是导出所用的渲染快照。场景代码和素材位于 `assets/content/`，'
    + '时间轴配置为 `scene.json`，有声版本的音轨位于 `audio/final.wav`。继续使用这条任务返修整片时，在工作台预览中提交修改意见。\n',
  );
  for (const file of authored.artifacts) {
    const relative = normalizeArtifactPath(file.path);
    const bytes = fs.readFileSync(safeFile(directory, `candidates/${authored.candidate_id}/${file.sha256}`));
    check(digest(bytes) === file.sha256, '动画工程附件发生变化');
    entries['source/' + relative] = bytes;
  }
  // Resolve sample references before leaving the task store. Keep the actual
  // submission intact so editors can still see exactly what Luna authored.
  if (task.video_flow === keyShotFlow && entries['source/storyboard.json']) {
    const board = parseBoard(entries['source/storyboard.json']);
    const approved = approvedBoard(task, directory);
    const {shots} = resolveBoard(board, narrationCues(narration.bytes.toString('utf8')), true, approved);
    const expanded = {...board, theme:board.theme ?? approved?.theme, fps:board.fps ?? approved?.fps ?? 24,
      shots:shots.map(({replace, ...shot}) => shot)};
    entries['storyboard.resolved.json'] = Buffer.from(JSON.stringify(expanded,null,2));
    entries['README.md'] = Buffer.concat([entries['README.md'], Buffer.from(
      '\n根目录的 `storyboard.resolved.json` 已展开所有关键镜头，模块和配音路径相对于 `source/`。'
      + '移到新任务时，按新任务口播版本重新绑定声音。原始提交保留在 `source/storyboard.json`。\n')]);
  }
  for (const [format, project] of projects)
    for (const entry of fs.readdirSync(project, {recursive:true, withFileTypes:true})) {
      if (entry.isDirectory()) continue;
      const relative = path.relative(project, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
      entries[`preview/${format}/${relative}`] = fs.readFileSync(safeFile(project, relative));
    }
  const name = 'MXStudio-project.zip';
  const file = path.join(runDir, name);
  fs.writeFileSync(file, zipSync(entries, {level:1}));
  return {path:name, file};
}

async function renderCover(renderer, project, config, runDir, report) {
  report('正在生成封面');
  const file = path.join(runDir, 'cover.png');
  await renderer.poster(project, config, Math.min(config.duration / 2, 1), file);
  return {path:'cover.png', file};
}

function exportedVideos(task, directory, previewRun, report) {
  const exported = selectedCandidate(task, 9);
  check(exported?.preview_run === previewRun, '缺少与整片预览对应的已导出视频');
  report('正在读取已导出的视频');
  return task.formats.map(format => {
    const name = `video-${format}.mp4`;
    const artifact = exported.artifacts.find(item => item.path === name);
    check(/^[a-f0-9]{64}$/.test(artifact?.sha256 || ''), '缺少已导出的视频：' + format);
    const file = safeFile(directory, `candidates/${exported.candidate_id}/${artifact.sha256}`);
    check(digest(fs.readFileSync(file)) === artifact.sha256, '已导出的视频发生变化：' + format);
    return {path:name, file};
  });
}

export async function renderMedia(input) {
  const renderer = new SceneRenderer();
  try { return await renderStages(input, renderer); }
  finally { await renderer.close(); }
}
async function renderStages({
  task,
  workspace,
  directory,
  approved,
  report,
}, renderer) {
  const outputs = [];
  const revisions = {};
  const videoOnly = videoExportOnly(task);
  const projects = new Map();
  const runDir = path.join(directory, "runs", task.run_id);
  fs.mkdirSync(runDir, { recursive:true });
  const keyFlow = task.video_flow === keyShotFlow;
  const previewStage = task.stage === 6 && hasMotionSample(task);
  const authoring = task.stage === 7 || previewStage;
  const reviewFormats = [], reviewFrames = [];
  if (task.stage === 6 && !previewStage) {
    const paths = JSON.parse(
      fs.readFileSync(path.join(runDir, "stills.json"), "utf8"),
    );
    check(
      Array.isArray(paths) && paths.length >= 1 && paths.length <= 12,
      "需要 1–12 张待转换的 SVG",
    );
    const [width, height] = {
      portrait: [720, 1280],
      portrait_3_4: [720, 960],
      landscape: [1280, 720],
      square: [960, 960],
    }[task.formats[0]];
    for (const [index, relative] of paths.entries()) {
      const file = safeFile(workspace, relative);
      check(fs.statSync(file).size < 2_000_000, "分镜 SVG 过大");
      const svg = fs.readFileSync(file, "utf8");
      check(/<svg\b/i.test(svg), "需要 SVG 图层");
      const folder = path.join(runDir, "still-" + index);
      stillProject(folder, width, height, svg);
      const name = "keyframe-" + String(index + 1).padStart(2, "0") + ".png";
      const output = path.join(runDir, name);
      report("正在渲染关键帧 " + (index + 1) + "/" + paths.length);
      await renderer.poster(folder, {size:width + 'x' + height, fps:1, duration:1}, 0, output);
      outputs.push({ path: name, file: output, source: relative });
      report("已生成关键帧 " + (index + 1) + "/" + paths.length);
    }
    return { outputs, revisions };
  }
  if (task.stage === 10) {
    const format = task.formats[0];
    const previewRun = approved?.preview_run;
    check(/^[a-f0-9-]{36}$/.test(previewRun || ''), '缺少成片对应的预览工程');
    outputs.push(...exportedVideos(task, directory, previewRun, report));
    const root = path.join(directory, 'preview', previewRun, format);
    const project = checkedRevision(root, approved.motion_revisions?.[format]);
    const config = JSON.parse(fs.readFileSync(safeFile(project, 'editor.json'), 'utf8'));
    outputs.push(await renderCover(renderer, project, config, runDir, report));
    return {outputs, revisions, previewRun};
  }
  const previewRun = authoring ? task.run_id : approved?.preview_run;
  for (const format of task.formats) {
    check(/^[a-f0-9-]{36}$/.test(previewRun || ""), "缺少已确认工程");
    const root = path.join(directory, "preview", previewRun, format);
    fs.mkdirSync(root, { recursive: true });
    const source = path.join(runDir, format);
    if (authoring) {
      const sample = keyFlow && task.stage === 7 && selectedCandidate(task, 6);
      const characterRoot = !sample ? undefined : path.join(checkedRevision(
        path.join(directory, 'preview', sample.preview_run, format), sample.motion_revisions[format]),
        'assets/xixi');
      const resultFile = path.join(runDir, "result.json");
      const submitted = fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, "utf8")).artifacts : [];
      const plans = [...new Set(submitted?.filter(file =>
        file.startsWith("motion/") && file.endsWith("/" + format + ".json")) || [])];
      check(plans.length === 1, "请在本轮附件中明确提交一份 " + format + " 最终分镜工程");
      const plan = readMotionPlan(workspace, format, plans[0], submitted, {keyShots:keyFlow && previewStage});
      let audio;
      if (plan.audio) {
        audio = safeFile(workspace, normalizeArtifactPath(plan.audio));
        check(/\.wav$/i.test(plan.audio) && fs.statSync(audio).size <= 64 * 1024 * 1024,
          "需提供任务内的 WAV 混音");
      }
      const audioMode = task.stage === 7 || keyFlow ? task.plan?.audio_mode : undefined;
      if (audioMode === 'silent')
        check(!audio, '本次任务选择无声制作');
      if (audioMode === 'generate' || (keyFlow && audio))
        check(audio && plan.voice_sync, '有声视频需要从本轮口播稿生成并绑定已对齐的配音');
      if (plan.voice_sync !== undefined) {
        const narration = readMotionNarration(task, directory, workspace, submitted);
        check((!keyFlow || plan.voice_sync?.artifact_id) && sameNarration(plan.voice_sync, narration),
          "配音对应的口播版本已过期，请按本轮口播稿重新绑定");
        check(audio && digest(fs.readFileSync(audio)) === plan.voice_sync.audio_sha256,
          "配音文件与已绑定的音轨版本不符，请重新绑定");
      }
      let start = 0;
      const fingerprints = new Set(), warnings = [];
      for (const [i, shot] of plan.shots.entries()) {
        report(format + " · 正在渲染镜头 " + (i + 1) + "/" + plan.shots.length);
        const folder = path.join(source, "shot-" + (i + 1));
        createMotionProject(folder, workspace, plan, {start, shots:[shot], characterRoot});
        if (audio) writeShotAudio(audio, folder, start, shot.seconds);
        const id = 's' + (i + 1);
        await publish(renderer, root, folder, 'scenes', shot.name, {
          shot:id, total:plan.shots.length,
          onSamples(samples) {
            if (!keyFlow) return;
            const hashes = samples.map(sample => digest(sample.image));
            if (new Set(hashes).size === 1) warnings.push(id + ' 在抽样时刻画面相同，请复核动态效果');
            if (previewStage) {
              const fingerprint = hashes.join('');
              check(!fingerprints.has(fingerprint), '关键镜头抽样画面完全重复，请为三个镜头分别制作动画');
              fingerprints.add(fingerprint);
            }
            // Check the result of each key animation as well as the intermediate state.
            const middle = samples.find(sample => sample.t === shot.seconds / 2);
            for (const sample of previewStage ? [middle, samples.at(-1)] : [middle]) {
              const file = 'review/' + format + '/' + id + (sample === middle ? '' : '-end') + '.png';
              fs.mkdirSync(path.dirname(path.join(runDir, file)), {recursive:true});
              fs.writeFileSync(path.join(runDir, file), sample.image);
              reviewFrames.push({format, shot:shot.id ?? id, position:id, name:shot.name,
                start_seconds:start, end_seconds:start + shot.seconds, time_seconds:start + sample.t,
                path:'runs/' + task.run_id + '/' + file});
            }
          },
        });
        start += shot.seconds;
        report(
          format + " · 镜头 " + (i + 1) + "/" + plan.shots.length + " 可预览",
        );
      }
      const title = previewStage ? (keyFlow ? '三个关键镜头' : '代表短段') : '整片';
      report(format + ' · 正在组装' + title + '预览');
      const full = path.join(source, "film");
      createMotionProject(full, workspace, plan, {characterRoot});
      if (audio) {
        fs.mkdirSync(path.join(full, "audio"), {recursive:true});
        fs.copyFileSync(audio, path.join(full, "audio/final.wav"));
      }
      revisions[format] = await publish(renderer, root, full, 'scenes', title,
        {waiting:requiresReview(task), requireSync:keyFlow && !!audio, checkCaptions:keyFlow,
          message:previewStage ? title + '已生成' : '整片镜头已完成'});
      if (keyFlow) {
        const captions = plan.shots.reduce((count, shot) => count + shot.captions.length, 0);
        if (!captions) warnings.push('未提供字幕，请复核是否符合本次要求');
        const checks = ['镜头时间轴', ...(captions ? ['字幕时段','字幕安全区'] : []),
          audio ? (plan.voice_sync ? '音轨绑定' : '音轨时长') : '无声设置',
          '逐镜渲染', previewStage ? '关键镜头组装' : '整片渲染'];
        reviewFormats.push({format, shots:plan.shots.length, duration_seconds:start, captions, audio:!!audio, checks, warnings});
      }
    } else {
      const previous = checkedRevision(
        root,
        approved?.motion_revisions?.[format],
      );
      const config = JSON.parse(
        fs.readFileSync(path.join(previous, "editor.json"), "utf8"),
      );
      if (task.stage === 8) {
        report(format + " · 正在生成审片预览");
        revisions[format] = await publish(renderer, root, previous, 'review', '整片预览',
          {final:true, waiting:requiresReview(task)});
        const verified = approved?.review_report?.formats?.find(item => item.format === format);
        if (keyFlow && verified) reviewFormats.push({...verified, checks:[...verified.checks, '审片预览复验']});
      } else {
        const out = path.join(runDir, "video-" + format + ".mp4");
        const audio = path.join(previous, "audio/final.wav");
        const playbackRate = task.decisions.find(decision => decision.stage === 8)?.playback_rate
          ?? (task.plan ? task.playback_rate : undefined) ?? 1;
        report("正在导出 " + format + " 版本 · " + playbackRate + "×");
        await renderer.video(previous, config, out, fs.existsSync(audio) ? safeFile(previous, 'audio/final.wav') : null,
          playbackRate, percent => report(format + ' · MP4 已渲染 ' + percent + '%'));
        outputs.push({ path: path.basename(out), file: out });
        if (videoOnly) projects.set(format, previous);
        else if (!outputs.some(f => f.path === 'cover.png'))
          outputs.push(await renderCover(renderer, previous, config, runDir, report));
      }
    }
  }
  if (videoOnly) {
    report('正在打包可编辑工程');
    outputs.push(archiveProject(task, directory, runDir, projects));
  }
  return {
    outputs,
    revisions,
    previewRun,
    ...(reviewFormats.length && {review_report:{schema_version:1, formats:reviewFormats}}),
    ...(reviewFrames.length && {review_frames:reviewFrames}),
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [directory, id, submitted] = process.argv.slice(2);
  check(!submitted || submitted === '--submitted', '无效的渲染输入');
  const task = JSON.parse(
    fs.readFileSync(path.join(directory, "task.json"), "utf8"),
  );
  check(task.status === "running" && task.run_id === id, "已过期的渲染任务");
  const approved = task.stage === 8 ? selectedCandidate(task, 7)
    : task.stage >= 9 ? selectedCandidate(task, 8) : undefined;
  const result = await renderMedia({
    task,
    workspace: submitted ? path.join(directory, 'runs', id, 'submission', 'files') : path.join(directory, "workspace"),
    directory,
    approved,
    report: (message) => console.log(JSON.stringify({ message })),
  });
  fs.writeFileSync(
    path.join(directory, "runs", id, "media.json"),
    JSON.stringify(result),
  );
}
