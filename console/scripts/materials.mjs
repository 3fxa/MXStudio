import { hasMotionSample } from './task-plan.mjs';
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { unzipSync, zipSync } from "fflate";

export function imageType(file) {
  if (
    file.bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" &&
    /\.png$/i.test(file.path)
  )
    return "png";
  if (
    file.bytes.subarray(0, 3).toString("hex") === "ffd8ff" &&
    /\.jpe?g$/i.test(file.path)
  )
    return "jpg";
}

export function validateStage(task, choices, files, preview) {
  const pictures = files.filter(imageType);
  if ([2, 5].includes(task.stage) && choices.length < 3)
    throw Error("请提供至少三个可选方向");
  const uniquePictures = new Set(pictures.map((p) => p.sha256));
  if (
    task.stage === 5 &&
    (pictures.length !== choices.length ||
      uniquePictures.size !== choices.length)
  )
    throw Error("每个候选风格需要一张不同的参考图");
  if (task.stage === 6 && !hasMotionSample(task)) {
    const decision = task.decisions.find((d) => d.stage === 5);
    const style = task.candidates.find(
      (c) => c.candidate_id === decision?.candidate_id,
    );
    if (
      uniquePictures.size < 2 ||
      style?.artifacts.some((f) => uniquePictures.has(f.sha256))
    )
      throw Error("请生成至少两张不同的本片关键帧");
  }
  if ((task.stage === 6 && hasMotionSample(task)) || task.stage === 7 || task.stage === 8) {
    const stage = task.stage === 8 ? "review" : "scenes";
    const previouslyUsed = task.candidates.some(
      (c) => c.stage === task.stage && c.motion_revision === preview?.id,
    );
    if (
      preview?.stage !== stage ||
      (task.stage === 8 && !preview.final) ||
      previouslyUsed
    )
      throw Error("需要当前阶段新生成的 Motion 可播放预览版本");
  }
}

function requiredMembers(files, required, label) {
  return required.map((name) => {
    const matches = files.filter((f) => f.path === name);
    if (
      matches.length !== 1 ||
      !matches[0].bytes.length ||
      (name.endsWith(".md") && !matches[0].bytes.toString("utf8").trim())
    )
      throw Error(label + "缺少唯一有效的 " + name);
    return matches[0];
  });
}

function validateVideos(task, members) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mxstudio-videos-"));
  try {
    for (const member of members.filter(({ path }) => path.endsWith(".mp4")))
      fs.writeFileSync(path.join(directory, member.path), member.bytes);
    for (const format of task.formats) {
      const video = path.join(directory, "video-" + format + ".mp4");
      const probe = spawnSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-protocol_whitelist",
          "file,pipe",
          "-f",
          "mov",
          "-show_entries",
          "stream=codec_type,width,height:format=duration",
          "-of",
          "json",
          video,
        ],
        { encoding: "utf8", timeout: 15000, windowsHide: true },
      );
      if (probe.error?.code === "ENOENT")
        throw Error("需要安装 ffprobe 以检查成片");
      const info = probe.status === 0 && JSON.parse(probe.stdout);
      const { width, height } = info?.streams?.find(stream => stream.codec_type === "video") || {};
      const [w, h] = { portrait: [9, 16], portrait_3_4: [3, 4], landscape: [16, 9], square: [1, 1] }[
        format
      ];
      if (
        !width ||
        !height ||
        Math.abs(width / height - w / h) > 0.005 ||
        !(Number(info?.format?.duration) > 0)
      )
        throw Error("成片不可播放或画幅不符：" + format);
      if (task.plan?.audio_mode === "generate" && !info.streams.some(stream => stream.codec_type === "audio"))
        throw Error("成片缺少配音轨：" + format);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const videoFiles = task => task.formats.map(format => `video-${format}.mp4`);

// Package exactly the validated snapshot bytes, never the mutable workspace or a model-supplied archive.
export function createMaterials(task, files) {
  const cover = files.find(file => /^cover\.(png|jpe?g)$/i.test(file.path) && imageType(file));
  if (!cover) throw Error("材料包缺少有效封面");
  const names = [...videoFiles(task), cover.path, ...task.platforms.map(platform => `copy-${platform}.md`)];
  const members = requiredMembers(files, names, "材料包");
  validateVideos(task, members);
  const entries = Object.fromEntries(members.map(({ path, bytes }) => [path, bytes]));
  return { path: "MXStudio.zip", bytes: zipSync(entries, { level: 0 }), members };
}

export function validateVideoDelivery(task, files) {
  const members = requiredMembers(files, [...videoFiles(task), "MXStudio-project.zip"], "视频交付");
  const entries = new Set();
  try {
    unzipSync(members.at(-1).bytes, {filter(entry) {
      if (entry.originalSize > 0) entries.add(entry.name);
      return false;
    }});
  } catch {
    throw Error("可编辑工程 ZIP 无法读取");
  }
  const sources = [...entries].filter(name => name.startsWith("source/"));
  if (!entries.has("narration.md") || !sources.some(name => /\.m?js$/i.test(name)) || task.formats.some(format =>
    !sources.some(name => name.endsWith(`/${format}.json`)) ||
    ["index.html", "editor.json", "scene.json"].some(file => !entries.has(`preview/${format}/${file}`))))
    throw Error("可编辑工程 ZIP 缺少工程入口或配置");
  validateVideos(task, members);
}
