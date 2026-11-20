import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { zipSync } from "fflate";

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
  if (
    task.stage === 4 &&
    !files.some(
      (f) => f.path === "narration.md" && f.bytes.toString("utf8").trim(),
    )
  )
    throw Error("请提交可审阅的 narration.md 稿件");
  if ([2, 5].includes(task.stage) && choices.length < 3)
    throw Error("请提供至少三个可选方向");
  const uniquePictures = new Set(pictures.map((p) => p.sha256));
  if (
    task.stage === 5 &&
    (pictures.length !== choices.length ||
      uniquePictures.size !== choices.length)
  )
    throw Error("每个候选风格需要一张不同的参考图");
  if (task.stage === 6) {
    const decision = task.decisions.find((d) => d.stage === 5);
    const style = task.candidates.find(
      (c) => c.candidate_id === decision?.candidate_id,
    );
    if (
      uniquePictures.size < 2 ||
      style?.artifacts.some((f) => uniquePictures.has(f.sha256))
    )
      throw Error("请按选定风格生成至少两张不同的本片关键帧");
  }
  if (task.stage === 7 || task.stage === 8) {
    const stage = task.stage === 7 ? "scenes" : "review";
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

// Package exactly the validated snapshot bytes, never the mutable workspace or a model-supplied archive.
export function createMaterials(task, files) {
  const required = [
    "narration.md",
    ...task.platforms.map((p) => "copy-" + p + ".md"),
    ...task.formats.map((f) => "video-" + f + ".mp4"),
  ];
  const cover = files.find(
    (f) => /^cover\.(png|jpe?g)$/i.test(f.path) && imageType(f),
  );
  if (!cover) throw Error("材料包缺少有效封面");
  required.push(cover.path);
  const members = required.map((name) => {
    const matches = files.filter((f) => f.path === name);
    if (
      matches.length !== 1 ||
      !matches[0].bytes.length ||
      (name.endsWith(".md") && !matches[0].bytes.toString("utf8").trim())
    )
      throw Error("材料包缺少唯一有效的 " + name);
    return matches[0];
  });
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "mxstudio-materials-"),
  );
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
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=width,height:format=duration",
          "-of",
          "json",
          video,
        ],
        { encoding: "utf8", timeout: 15000, windowsHide: true },
      );
      if (probe.error?.code === "ENOENT")
        throw Error("需要安装 ffprobe 以检查成片");
      const info = probe.status === 0 && JSON.parse(probe.stdout);
      const { width, height } = info?.streams?.[0] || {};
      const [w, h] = { portrait: [9, 16], landscape: [16, 9], square: [1, 1] }[
        format
      ];
      if (
        !width ||
        !height ||
        Math.abs(width / height - w / h) > 0.005 ||
        !(Number(info?.format?.duration) > 0)
      )
        throw Error("成片不可播放或画幅不符：" + format);
    }
    const entries = Object.fromEntries(members.map(({ path, bytes }) => [path, bytes]));
    return { path: "MXStudio.zip", bytes: zipSync(entries, { level: 0 }) };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
