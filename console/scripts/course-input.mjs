import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

export function courseUrl(request) {
  const match = request.match(
    /https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/(BV[a-zA-Z0-9]+|av\d+)(?:\/)?(?:\?[^\s<>]*)?/i,
  );
  if (!match) return null;
  const result = new URL("https://www.bilibili.com/video/" + match[1]);
  const page = new URL(match[0]).searchParams.get("p")?.match(/^\d+/)?.[0];
  if (page) result.searchParams.set("p", page);
  return result.href;
}

export async function readCourse(request, runDirectory, signal) {
  const url = courseUrl(request);
  if (!url) return "";
  const destination = path.join(runDirectory, "course");
  fs.mkdirSync(destination, { recursive: true });
  const code = await new Promise((resolve) => {
    const proc = spawn(
      "yt-dlp",
      [
        "--ignore-config",
        "--no-playlist",
        "--skip-download",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        "zh.*,ai-zh.*",
        "--sub-format",
        "srt/vtt/best",
        "--socket-timeout",
        "12",
        "--retries",
        "1",
        "-o",
        path.join(destination, "course.%(ext)s"),
        "--",
        url,
      ],
      { stdio: "ignore", signal, timeout: 60000 },
    );
    proc.once("error", () => resolve(null));
    proc.once("close", resolve);
  });
  if (code === 0) {
    const subtitles = fs
      .readdirSync(destination)
      .filter((name) => /^course\.[\w.-]+\.(srt|vtt|json|ttml)$/i.test(name));
    if (subtitles.length)
      return (
        "已取得公开字幕。来源 " +
        url +
        "。读取本轮目录中的字幕文件作为课程资料：" +
        JSON.stringify(subtitles.map((name) => path.join(destination, name)))
      );
  }
  return (
    "未取得该链接的公开中文字幕：" +
    url +
    "。使用用户已提供的原文或附件；如果只有链接，返回 blocked，请用户补充字幕或课程原文。"
  );
}
