// Task-local Motion worker. MX Studio authors continuous scenes; the workbench
// supplies the isolated player, captions, head library and confirmed exports.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { digest, readApprovedNarration, safeFile } from "./agent-store.mjs";
import { normalizeArtifactPath } from "./runtime-paths.mjs";
import { readMotionPlan, createMotionProject } from "./motion-project.mjs";

const consoleRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const scripts = path.resolve(
  consoleRoot,
  "../vendor/skills/motion-showreel/scripts",
);
function check(ok, message) {
  if (!ok) throw Error(message);
}
function native(script, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      process.execPath,
      [path.join(scripts, script), ...args],
      { cwd: consoleRoot, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
    );
    let err = "";
    proc.stderr.on("data", (b) => {
      err = (err + b).slice(-1500);
    });
    proc.once("error", reject);
    proc.once("close", (code, signal) =>
      code === 0 ? resolve() : reject(Error("Motion " + script + " 退出（" + (signal || code) + "）：" + err)),
    );
  });
}
function stillProject(folder, width, height, svg) {
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(path.join(folder, 'still.svg'), svg);
  fs.writeFileSync(path.join(folder, 'index.html'), `<!doctype html><meta charset="utf-8"><style>html,body,img{margin:0;width:100%;height:100%;display:block;background:white}</style><img src="still.svg"><script>window.DUR=1;window.render=()=>{};document.querySelector('img').decode().then(()=>window.READY=true)</script>`);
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
export async function renderMedia({
  task,
  workspace,
  directory,
  approved,
  report,
}) {
  const outputs = [];
  const revisions = {};
  const runDir = path.join(directory, "runs", task.run_id);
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
      await native("render.mjs", [
        folder,
        "--size",
        width + "x" + height,
        "--poster",
        "0",
        "--out",
        output,
      ]);
      outputs.push({ path: name, file: output, source: relative });
      report("已生成关键帧 " + (index + 1) + "/" + paths.length);
    }
    return { outputs, revisions };
  }
  for (const format of task.formats) {
    const previewRun = task.stage === 7 || (task.stage === 6 && task.video_flow === 'mx-studio-short-preview') ? task.run_id : approved?.preview_run;
    check(/^[a-f0-9-]{36}$/.test(previewRun || ""), "缺少已确认工程");
    const root = path.join(directory, "preview", previewRun, format);
    fs.mkdirSync(root, { recursive: true });
    const source = path.join(runDir, format);
    const publish = async (folder, options, config) => {
      // progress.mjs accepts only sources beneath its own project root.
      const local = "sources/" + task.run_id + "/" + path.basename(folder);
      const staged = path.join(root, local);
      fs.mkdirSync(path.dirname(staged), { recursive: true });
      await fs.promises.cp(folder, staged, { recursive: true });
      await native("progress.mjs", [
        root,
        ...options,
        "--publish",
        local,
        "--size",
        config.size,
        "--fps",
        String(config.fps),
      ]);
      const preview = JSON.parse(
        fs.readFileSync(
          path.join(root, ".showreel-progress/status.json"),
          "utf8",
        ),
      ).preview;
      return preview.id;
    };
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
      if (plan.voice_sync !== undefined) {
        const narration = readApprovedNarration(task, directory);
        check(narration && plan.voice_sync?.candidate_id === narration.candidate.candidate_id,
          "配音对应的口播版本已过期，请按当前确认稿重新绑定");
        check(audio && digest(fs.readFileSync(audio)) === plan.voice_sync.audio_sha256,
          "配音文件与已绑定的音轨版本不符，请重新绑定");
      }
      const config = { size: plan.width + "x" + plan.height, fps: plan.fps };
      let start = 0;
      for (const [i, shot] of plan.shots.entries()) {
        report(format + " · 正在渲染镜头 " + (i + 1) + "/" + plan.shots.length);
        const folder = path.join(source, "shot-" + (i + 1));
        createMotionProject(folder, workspace, plan, {start, shots:[shot]});
        start += shot.seconds;
        await publish(
          folder,
          [
            "--stage",
            "scenes",
            "--shot",
            "s" + (i + 1),
            "--total",
            String(plan.shots.length),
            "--name",
            shot.name,
          ],
          config,
        );
        report(
          format + " · 镜头 " + (i + 1) + "/" + plan.shots.length + " 可预览",
        );
      }
      report(format + (task.stage === 6 ? " · 正在组装短段预览" : " · 正在组装整片预览"));
      const full = path.join(source, "film");
      createMotionProject(full, workspace, plan);
      if (audio) {
        fs.mkdirSync(path.join(full, "audio"));
        fs.copyFileSync(audio, path.join(full, "audio/final.wav"));
      }
      revisions[format] = await publish(
        full,
        ["--stage", "scenes", "--name", task.stage === 6 ? "代表短段" : "整片",
          ...(task.stage === 6 ? ["--status", "waiting", "--message", "短段已生成，等待确认"] : [])],
        config,
      );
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
        revisions[format] = await publish(
          previous,
          [
            "--stage",
            "review",
            "--name",
            "整片预览",
            "--final",
            "--status",
            "waiting",
          ],
          config,
        );
      } else {
        const out = path.join(runDir, "video-" + format + ".mp4");
        const args = [
          previous,
          "--size",
          config.size,
          "--fps",
          String(config.fps),
          "--duration",
          String(config.duration),
          "--workers",
          "2",
          "--out",
          out,
        ];
        const audio = path.join(previous, "audio/final.wav");
        if (fs.existsSync(audio)) args.push("--audio", audio);
        report("正在导出已确认的 " + format + " 版本");
        await native("render.mjs", args);
        outputs.push({ path: path.basename(out), file: out });
        if (!outputs.some((f) => f.path === "cover.png")) {
          report("正在生成封面");
          const cover = path.join(runDir, "cover.png");
          await native("render.mjs", [
            previous,
            "--size",
            config.size,
            "--fps",
            String(config.fps),
            "--poster",
            String(Math.min(config.duration / 2, 1)),
            "--out",
            cover,
          ]);
          outputs.push({ path: "cover.png", file: cover });
        }
      }
    }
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
  const decision = task.decisions.find((d) => d.stage === task.stage - 1);
  const approved = task.candidates.find(
    (c) =>
      c.candidate_id === decision?.candidate_id &&
      c.sha256 === decision?.sha256,
  );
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
