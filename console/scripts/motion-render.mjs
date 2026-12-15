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
import { requiresReview, videoExportOnly } from "./task-plan.mjs";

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
    }
    await renderer.validate(snapshot, config);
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
  if (task.stage === 6 && task.video_flow !== 'mx-studio-short-preview') {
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
  for (const format of task.formats) {
    const previewRun = task.stage === 7 || (task.stage === 6 && task.video_flow === 'mx-studio-short-preview') ? task.run_id : approved?.preview_run;
    check(/^[a-f0-9-]{36}$/.test(previewRun || ""), "缺少已确认工程");
    const root = path.join(directory, "preview", previewRun, format);
    fs.mkdirSync(root, { recursive: true });
    const source = path.join(runDir, format);
    if (task.stage === 7 || (task.stage === 6 && task.video_flow === 'mx-studio-short-preview')) {
      const resultFile = path.join(runDir, "result.json");
      const submitted = fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, "utf8")).artifacts : [];
      const plans = [...new Set(submitted?.filter(file =>
        file.startsWith("motion/") && file.endsWith("/" + format + ".json")) || [])];
      check(plans.length === 1, "请在本轮附件中明确提交一份 " + format + " 最终分镜工程");
      const plan = readMotionPlan(workspace, format, plans[0], submitted);
      let audio;
      if (plan.audio) {
        audio = safeFile(workspace, normalizeArtifactPath(plan.audio));
        check(/\.wav$/i.test(plan.audio) && fs.statSync(audio).size <= 64 * 1024 * 1024,
          "需提供任务内的 WAV 混音");
      }
      if (task.stage === 7 && task.plan?.audio_mode === 'generate')
        check(audio && plan.voice_sync, '有声视频需要从本轮口播稿生成并绑定已对齐的配音');
      if (task.stage === 7 && task.plan?.audio_mode === 'silent')
        check(!audio, '本次任务选择无声制作');
      if (plan.voice_sync !== undefined) {
        const narration = readNarration(task, directory);
        check(sameNarration(plan.voice_sync, narration),
          "配音对应的口播版本已过期，请按本轮口播稿重新绑定");
        check(audio && digest(fs.readFileSync(audio)) === plan.voice_sync.audio_sha256,
          "配音文件与已绑定的音轨版本不符，请重新绑定");
      }
      let start = 0;
      for (const [i, shot] of plan.shots.entries()) {
        report(format + " · 正在渲染镜头 " + (i + 1) + "/" + plan.shots.length);
        const folder = path.join(source, "shot-" + (i + 1));
        createMotionProject(folder, workspace, plan, {start, shots:[shot]});
        if (audio) writeShotAudio(audio, folder, start, shot.seconds);
        start += shot.seconds;
        await publish(renderer, root, folder, 'scenes', shot.name, {shot:'s' + (i + 1), total:plan.shots.length});
        report(
          format + " · 镜头 " + (i + 1) + "/" + plan.shots.length + " 可预览",
        );
      }
      report(format + (task.stage === 6 ? " · 正在组装短段预览" : " · 正在组装整片预览"));
      const full = path.join(source, "film");
      createMotionProject(full, workspace, plan);
      if (audio) {
        fs.mkdirSync(path.join(full, "audio"), {recursive:true});
        fs.copyFileSync(audio, path.join(full, "audio/final.wav"));
      }
      revisions[format] = await publish(renderer, root, full, 'scenes', task.stage === 6 ? '代表短段' : '整片',
        {waiting:requiresReview(task), message:task.stage === 6 ? '短段已生成' : '整片镜头已完成'});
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
      } else {
        const out = path.join(runDir, "video-" + format + ".mp4");
        const audio = path.join(previous, "audio/final.wav");
        const playbackRate = task.decisions.find(decision => decision.stage === 8)?.playback_rate
          ?? (task.plan ? task.playback_rate : undefined) ?? 1;
        report("正在导出 " + format + " 版本 · " + playbackRate + "×");
        await renderer.video(previous, config, out, fs.existsSync(audio) ? safeFile(previous, 'audio/final.wav') : null, playbackRate);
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
    previewRun: task.stage === 7 || (task.stage === 6 && task.video_flow === 'mx-studio-short-preview') ? task.run_id : approved?.preview_run,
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
