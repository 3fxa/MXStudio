// Task-local Motion worker. Codex supplies artwork as SVG images and motion as data.
// Browsers load task SVGs in image mode and run only the bundled player and actor.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { safeFile } from "./agent-store.mjs";
import { normalizeArtifactPath } from "./runtime-paths.mjs";

const consoleRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const scripts = path.resolve(
  consoleRoot,
  "../vendor/skills/motion-showreel/scripts",
);
const characterSkill = path.resolve(consoleRoot, "../.agents/skills/xixi-motion");
const characterFiles = [
  "actor.js",
  "atlas.json",
  "assets/xixi-classroom.png",
  "assets/xixi-expression.png",
  "assets/xixi-teacher.png",
];
const characterVariants = ["explain", "remember", "inspire", "emphasize", "warn"];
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
    proc.once("close", (code) =>
      code === 0 ? resolve() : reject(Error("Motion 渲染失败：" + err)),
    );
  });
}
function readPlan(workspace, format) {
  const file = safeFile(workspace, "motion/" + format + ".json");
  check(fs.statSync(file).size < 8_000_000, "分镜文件过大");
  // Windows PowerShell may put a byte-order mark before UTF-8 JSON.
  const plan = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  const ratio = { portrait: 9 / 16, landscape: 16 / 9, square: 1 }[format];
  check(
    [plan.width, plan.height].every(
      (n) => Number.isInteger(n) && n >= 64 && n <= 1920 && n % 2 === 0,
    ) && Math.abs(plan.width / plan.height - ratio) < 0.005,
    "分镜画幅不符",
  );
  check(
    Number.isInteger(plan.fps) && plan.fps >= 1 && plan.fps <= 60,
    "帧率无效",
  );
  check(
    Array.isArray(plan.shots) &&
      plan.shots.length >= 1 &&
      plan.shots.length <= 60,
    "需要 1–60 个镜头",
  );
  let duration = 0;
  for (const shot of plan.shots) {
    check(
      typeof shot.name === "string" &&
        shot.name.length <= 160 &&
        Number.isFinite(shot.seconds) &&
        shot.seconds > 0 &&
        Math.abs(
          shot.seconds * plan.fps - Math.round(shot.seconds * plan.fps),
        ) < 0.001,
      "镜头时长须对齐帧",
    );
    duration += shot.seconds;
    check(
      Array.isArray(shot.layers) &&
        shot.layers.length > 0 &&
        shot.layers.length <= 40,
      "每镜需要 1–40 个图层",
    );
    for (const layer of shot.layers) {
      check(
        typeof layer.svg === "string" && /^\s*<svg\b/i.test(layer.svg),
        "图层需要完整 SVG",
      );
      for (const frame of [layer.from, layer.to])
        check(
          Array.isArray(frame) &&
            frame.length === 4 &&
            frame.every(Number.isFinite) &&
            frame[2] > 0 &&
            frame[3] >= 0 &&
            frame[3] <= 1,
          "图层变换为 [横移像素,纵移像素,缩放,透明度]",
        );
    }
    if (shot.character !== undefined) {
      const { variant, position, height } = shot.character ?? {};
      check(
        characterVariants.includes(variant) &&
          Array.isArray(position) && position.length === 2 &&
          position.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) &&
          Number.isFinite(height) && height > 0 && height <= position[1],
        "曦曦动作需要有效的 variant、归一化脚底坐标 position 和可见高度 height",
      );
    }
    if (shot.captions !== undefined) {
      check(Array.isArray(shot.captions) && shot.captions.length <= 120, "每镜最多 120 条字幕");
      let previousEnd = 0;
      for (const caption of shot.captions) {
        check(Array.isArray(caption) && caption.length === 3, "字幕格式为 [起点, 终点, 文本]");
        const [start, end, text] = caption;
        check(
          Number.isFinite(start) && Number.isFinite(end) &&
            start >= previousEnd && end > start && end <= shot.seconds &&
            typeof text === "string" && text.trim().length > 0 && text.length <= 160,
          "字幕须按顺序落在当前镜头内，且文本为 1–160 字",
        );
        previousEnd = end;
      }
    }
  }
  check(duration <= 1200, "视频时长超出限制");
  return plan;
}
function project(folder, plan, shots) {
  fs.mkdirSync(folder, { recursive: true });
  let time = 0;
  const timeline = shots.map((shot, i) => {
    const t0 = time;
    time += shot.seconds;
    return { id: "s" + (i + 1), t0, t1: time };
  });
  fs.writeFileSync(
    path.join(folder, "editor.json"),
    JSON.stringify({
      size: plan.width + "x" + plan.height,
      fps: plan.fps,
      duration: time,
      shots: timeline,
    }),
  );
  fs.writeFileSync(
    path.join(folder, "scene.json"),
    JSON.stringify({ width: plan.width, height: plan.height, shots }),
  );
  fs.copyFileSync(
    path.join(consoleRoot, "scripts/motion-player.html"),
    path.join(folder, "index.html"),
  );
  if (shots.some((shot) => shot.character)) {
    const character = path.join(folder, "xixi-motion");
    fs.mkdirSync(path.join(character, "assets"), { recursive: true });
    for (const file of characterFiles) {
      fs.copyFileSync(path.join(characterSkill, file), path.join(character, file));
    }
  }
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
  if (task.stage === 6) {
    const paths = JSON.parse(
      fs.readFileSync(path.join(runDir, "stills.json"), "utf8"),
    );
    check(
      Array.isArray(paths) && paths.length >= 2 && paths.length <= 12,
      "需要 2–12 张分镜 SVG",
    );
    const [width, height] = {
      portrait: [720, 1280],
      landscape: [1280, 720],
      square: [960, 960],
    }[task.formats[0]];
    for (const [index, relative] of paths.entries()) {
      const file = safeFile(workspace, relative);
      check(fs.statSync(file).size < 2_000_000, "分镜 SVG 过大");
      const svg = fs.readFileSync(file, "utf8");
      check(/<svg\b/i.test(svg), "需要 SVG 图层");
      const folder = path.join(runDir, "still-" + index);
      const position = [0, 0, 1, 1];
      project(folder, { width, height, fps: 1 }, [
        {
          name: "分镜",
          seconds: 1,
          layers: [{ svg, from: position, to: position }],
        },
      ]);
      const name = "keyframe-" + String(index + 1).padStart(2, "0") + ".png";
      const output = path.join(runDir, name);
      await native("render.mjs", [
        folder,
        "--size",
        width + "x" + height,
        "--poster",
        "0",
        "--out",
        output,
      ]);
      outputs.push({ path: name, file: output });
      report("已生成关键帧 " + (index + 1) + "/" + paths.length);
    }
    return { outputs, revisions };
  }
  for (const format of task.formats) {
    const previewRun = task.stage === 7 ? task.run_id : approved?.preview_run;
    check(/^[a-f0-9-]{36}$/.test(previewRun || ""), "缺少已确认工程");
    const root = path.join(directory, "preview", previewRun, format);
    fs.mkdirSync(root, { recursive: true });
    const source = path.join(runDir, format);
    const publish = async (folder, options, config) => {
      // progress.mjs accepts only sources beneath its own project root.
      const local = "sources/" + task.run_id + "/" + path.basename(folder);
      const staged = path.join(root, local);
      fs.mkdirSync(path.dirname(staged), { recursive: true });
      fs.cpSync(folder, staged, { recursive: true });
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
    if (task.stage === 7) {
      const plan = readPlan(workspace, format);
      const config = { size: plan.width + "x" + plan.height, fps: plan.fps };
      for (const [i, shot] of plan.shots.entries()) {
        const folder = path.join(source, "shot-" + (i + 1));
        project(folder, plan, [shot]);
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
      const full = path.join(source, "film");
      project(full, plan, plan.shots);
      if (plan.audio) {
        const audio = safeFile(workspace, normalizeArtifactPath(plan.audio));
        check(
          /\.wav$/i.test(plan.audio) &&
            fs.statSync(audio).size <= 64 * 1024 * 1024,
          "需提供任务内的 WAV 混音",
        );
        fs.mkdirSync(path.join(full, "audio"));
        fs.copyFileSync(audio, path.join(full, "audio/final.wav"));
      }
      revisions[format] = await publish(
        full,
        ["--stage", "scenes", "--name", "整片"],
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
    previewRun: task.stage === 7 ? task.run_id : approved?.preview_run,
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [directory, id] = process.argv.slice(2);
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
    workspace: path.join(directory, "workspace"),
    directory,
    approved,
    report: (message) => console.log(JSON.stringify({ message })),
  });
  fs.writeFileSync(
    path.join(directory, "runs", id, "media.json"),
    JSON.stringify(result),
  );
}
