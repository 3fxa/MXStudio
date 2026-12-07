import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { readBilibiliSubtitles } from "./bilibili-subtitles.mjs";
import { courseTranscriptPath, workflow } from "../public/production-workflow.mjs";

const subtitleTiming = /^[ \t]*(?:\d+:)?\d{2}:\d{2}[,.]\d{3}[ \t]+-->[ \t]+(?:\d+:)?\d{2}:\d{2}[,.]\d{3}/m;
const webVttHeader = /^\uFEFF?WEBVTT(?:[ \t][^\n]*)?$/m;
const subtitleFilename = /(?:^|\n)[^\n]+\.(?:srt|vtt|txt|md)[ \t]*$/i;

export function hasSubtitleCues(text) {
  return subtitleTiming.test(text);
}

export function approvedCourseTranscript(task) {
  if (task.workflow !== workflow) return;
  const decision = task.decisions?.find(item => item.stage === 1);
  if (!decision) return;
  const candidate = task.candidates?.find(item => item.stage === 1
    && item.candidate_id === decision.candidate_id && item.sha256 === decision.sha256);
  const artifact = candidate?.artifacts?.find(file => file.path === courseTranscriptPath(candidate.run_id));
  if (artifact) return { candidate, artifact };
}

export function courseRequestForStage(task) {
  const request = task.request || '';
  if (task.course_material !== undefined || task.stage <= 1 || !hasSubtitleCues(request) || !approvedCourseTranscript(task)) return request;

  let webVtt = false;
  const blocks = request.replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/);
  return blocks.map(block => {
    const header = block.search(webVttHeader);
    if (header >= 0) {
      webVtt = true;
      return block.slice(0, header).trimEnd().replace(subtitleFilename, '');
    }
    if (webVtt && /^(?:NOTE(?:[ \t][^\n]*)?|STYLE|REGION)(?:\n|$)/.test(block)) return '';
    const timing = block.search(subtitleTiming);
    if (timing < 0) {
      webVtt = false;
      return block;
    }
    const leading = block.slice(0, timing).split('\n').slice(0, -1);
    if (/^\s*\d+\s*$/.test(leading.at(-1) || '') || (webVtt && leading.length === 1)) leading.pop();
    return leading.join('\n').trimEnd().replace(subtitleFilename, '');
  }).map(block => block.trim()).filter(Boolean).join('\n\n');
}

export function courseSubtitleFiles(runDirectory) {
  const directory = path.join(runDirectory, 'course');
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && /^course\.[\w.-]+\.(srt|vtt|json|ttml)$/i.test(entry.name))
    .map(entry => entry.name).sort();
}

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

export async function readCourse(request, runDirectory, signal, { session, skipLogin = false, previousRunDirectory } = {}) {
  if (hasSubtitleCues(request)) return { context:'', hasSubtitles:true };
  const url = courseUrl(request);
  if (!url) return { context: "", hasSubtitles: false };
  const destination = path.join(runDirectory, "course");
  fs.mkdirSync(destination, { recursive: true });
  const previousSubtitles = previousRunDirectory ? courseSubtitleFiles(previousRunDirectory) : [];
  if (previousSubtitles.length) {
    const files = previousSubtitles.map(name => {
      const file = path.join(destination, name);
      fs.copyFileSync(path.join(previousRunDirectory, 'course', name), file);
      return file;
    });
    return { hasSubtitles: true, context: `沿用同一课程已取得的原始字幕。来源 ${url}。请读取带时间轴的字幕文件：${JSON.stringify(files)}` };
  }
  const credential = session?.credential();
  let result;
  try { result = await readBilibiliSubtitles(url, signal, { credential }); }
  catch { signal.throwIfAborted(); }
  const titleMetadata = result?.title ? 'B 站元数据中的课程名称为 ' + JSON.stringify(result.title) + '。' : '';
  if (result?.state === "found") {
    const file = path.join(destination, "course.zh.srt");
    fs.writeFileSync(file, result.srt);
    return { hasSubtitles: true, subtitleLabel: result.ai ? "B 站 AI 字幕" : "B 站字幕", context: titleMetadata + `已取得 B 站${result.ai ? " AI 生成" : ""}字幕。来源 ${url}，分 P ${result.part}，CID ${result.cid}。请读取带时间轴的字幕文件 ${file} 作为课程资料。` };
  }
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
    const subtitles = courseSubtitleFiles(runDirectory);
    if (subtitles.length)
      return { hasSubtitles: true, context: (
        titleMetadata + "已取得公开字幕。来源 " +
        url +
        "。读取本轮目录中的字幕文件作为课程资料：" +
        JSON.stringify(subtitles.map((name) => path.join(destination, name)))
      ) };
  }
  if (result?.state === "login_required") {
    if (credential) session.invalidate(credential);
    if (!skipLogin) return { loginRequired: true };
  }
  return { hasSubtitles: false, context: (
    titleMetadata + "未取得该链接的中文字幕：" +
    url +
    "。使用用户已提供的原文或附件；如果只有链接，返回 blocked，请用户补充字幕或课程原文。"
  ) };
}
