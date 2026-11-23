"""Read public Bilibili captions or transcribe a course with a local CPU model."""

import argparse
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.error import URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


SAMPLE_RATE = 16000
MAX_SECONDS = 7200
MAX_MEDIA_BYTES = 128 * 1024 * 1024
API = "https://api.bilibili.com"
CDN_DOMAINS = ("bilibili.com", "bilivideo.com", "bilivideo.cn", "hdslb.com")


def checked_url(url):
    if url.startswith("//"):
        url = "https:" + url
    elif url.startswith("http://"):
        url = "https://" + url[7:]
    parsed = urlsplit(url)
    host = parsed.hostname or ""
    if (
        parsed.scheme != "https"
        or parsed.username is not None
        or parsed.port not in (None, 443)
        or not any(host == domain or host.endswith("." + domain) for domain in CDN_DOMAINS)
    ):
        raise ValueError("来源返回了无法识别的 B 站资源地址。")
    return url


class BilibiliRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, checked_url(newurl))


def get(url, referer):
    request = Request(checked_url(url), headers={"User-Agent": "Mozilla/5.0", "Referer": referer})
    return build_opener(BilibiliRedirects()).open(request, timeout=25)


def get_json(url, referer):
    limit = 8 * 1024 * 1024
    with get(url, referer) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError("接口返回的数据超出大小限制。")
    return json.loads(data)


def api_data(endpoint, referer, **params):
    response = get_json(f"{API}{endpoint}?{urlencode(params)}", referer)
    if not isinstance(response, dict) or response.get("code") != 0:
        code = response.get("code") if isinstance(response, dict) else None
        raise ValueError(f"B 站接口 {endpoint} 未返回可用数据（code={code}）。")
    return response["data"]


def bilibili_source(link):
    parsed = urlsplit(link)
    match = re.fullmatch(r"/video/(BV[0-9A-Za-z]{10})/?", parsed.path)
    if (
        not match
        or parsed.scheme not in ("http", "https")
        or parsed.hostname not in ("bilibili.com", "www.bilibili.com", "m.bilibili.com")
        or parsed.username is not None
        or parsed.port not in (None, 80, 443)
    ):
        raise ValueError("请输入完整 B 站 BV 视频链接；短链请先展开，分集可用 ?p=2。")
    values = parse_qs(parsed.query, keep_blank_values=True).get("p", ["1"])
    if len(values) != 1 or not re.fullmatch(r"[1-9][0-9]{0,5}", values[0]):
        raise ValueError("B 站分 P 参数无效。")
    bvid, part = match[1], int(values[0])
    canonical = f"https://www.bilibili.com/video/{bvid}/?p={part}"
    video = api_data("/x/web-interface/view", canonical, bvid=bvid)
    page = next((item for item in video["pages"] if item["page"] == part), None)
    if video.get("bvid") != bvid or page is None or int(page["cid"]) <= 0:
        raise ValueError("未能核对 BV 号和对应分 P。")
    return {
        "url": canonical, "bvid": bvid, "cid": int(page["cid"]), "part": part,
        "title": video["title"], "part_title": page["part"],
        "duration_seconds": float(page["duration"]),
    }


def timed_segments(rows, duration):
    segments = []
    for start, end, text in rows:
        if not isinstance(text, str) or not text.strip():
            continue
        start, end = float(start), float(end)
        if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end <= duration + 1):
            raise ValueError("发现越界时间戳，未生成字幕。")
        start_ms, end_ms = round(start * 1000), round(end * 1000)
        end_ms = min(end_ms, round(duration * 1000))
        if end_ms > start_ms:
            segments.append({"start_ms": start_ms, "end_ms": end_ms, "text": text.strip()})
    if not segments:
        raise ValueError("没有识别到可用的带时间文本。")
    return sorted(segments, key=lambda segment: (segment["start_ms"], segment["end_ms"]))


def public_subtitles(source):
    try:
        player = api_data("/x/player/v2", source["url"], bvid=source["bvid"], cid=source["cid"])
        tracks = sorted(
            player.get("subtitle", {}).get("subtitles", []),
            key=lambda track: not str(track.get("lan", "")).startswith(("zh", "ai-zh")),
        )
        for track in tracks:
            if not track.get("subtitle_url"):
                continue
            try:
                rows = get_json(track["subtitle_url"], source["url"])["body"]
                segments = timed_segments(
                    ((r["from"], r["to"], r["content"]) for r in rows), source["duration_seconds"]
                )
                return segments, track.get("lan")
            except (OSError, URLError, ValueError, TypeError, KeyError):
                continue
    except (OSError, URLError, ValueError, TypeError, KeyError):
        pass
    return None


def download_audio(source, target):
    payload = api_data(
        "/x/player/playurl", source["url"], bvid=source["bvid"], cid=source["cid"], fnval=16
    )
    dash = payload.get("dash") or {}
    tracks = dash.get("audio") or []
    if not tracks or abs(float(dash.get("duration", 0)) - source["duration_seconds"]) > 2:
        raise ValueError("没有可核对的公开音轨；可提供本机音视频文件继续。")
    stream = min(tracks, key=lambda track: int(track.get("bandwidth", 0)))
    with get(stream.get("baseUrl") or stream["base_url"], source["url"]) as response:
        with target.open("wb") as output:
            size = 0
            while chunk := response.read(256 * 1024):
                size += len(chunk)
                if size > MAX_MEDIA_BYTES:
                    raise ValueError("音轨超出 128 MiB；建议先提取所需片段。")
                output.write(chunk)


def transcribe(audio, model_dir, ffmpeg, language, temp_dir):
    try:
        import numpy as np
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise ValueError("当前 Python 没有可用的 Faster Whisper；请查看转写配置说明。") from exc

    # Decode to PCM outside PyAV so the ASR reader does not depend on its FFmpeg build.
    pcm = temp_dir / "audio.pcm"
    try:
        subprocess.run(
            [ffmpeg, "-nostdin", "-v", "error", "-y", "-i", str(audio), "-map", "0:a:0",
             "-t", str(MAX_SECONDS + 1), "-ac", "1", "-ar", str(SAMPLE_RATE),
             "-f", "s16le", str(pcm)],
            check=True, stdin=subprocess.DEVNULL, timeout=240,
        )
    except FileNotFoundError as exc:
        raise ValueError("找不到 FFmpeg，请将它加入 PATH 或设置 XIXI_FFMPEG。") from exc
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise ValueError("FFmpeg 未能读取有效音轨。") from exc
    duration = pcm.stat().st_size / (2 * SAMPLE_RATE)
    if not 0 < duration <= MAX_SECONDS:
        raise ValueError("音轨为空或超过两小时，请先分段。")
    samples = np.fromfile(pcm, dtype="<i2").astype(np.float32) / 32768.0
    threads = min(8, os.cpu_count() or 4)
    model = WhisperModel(str(model_dir), device="cpu", compute_type="int8",
                         cpu_threads=threads, local_files_only=True)
    segments, info = model.transcribe(
        samples, language=None if language == "auto" else language, beam_size=2,
        vad_filter=True, condition_on_previous_text=False,
    )

    def rows():
        next_update = 60
        for segment in segments:
            if segment.end >= next_update:
                print(f"已转写至 {segment.end / 60:.1f} 分钟", file=sys.stderr, flush=True)
                next_update = segment.end + 60
            yield segment.start, segment.end, segment.text

    return timed_segments(rows(), duration), duration, info.language


def srt_time(ms):
    seconds, ms = divmod(ms, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d},{ms:03d}"


def write_outputs(directory, source, method, language, segments):
    directory.mkdir(parents=True, exist_ok=False)
    subtitle = "".join(
        f"{i}\n{srt_time(row['start_ms'])} --> {srt_time(row['end_ms'])}\n{row['text']}\n\n"
        for i, row in enumerate(segments, 1)
    )
    (directory / "course-transcript.srt").write_text(subtitle, encoding="utf-8", newline="\n")
    result = {
        "schema_version": 1, "source": source, "method": method, "language": language,
        "timing": "segment", "human_verified": False, "segments": segments,
    }
    (directory / "course-transcript.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )


def main():
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    input_source = parser.add_mutually_exclusive_group(required=True)
    input_source.add_argument("--bilibili", help="Bilibili video URL with optional ?p=N")
    input_source.add_argument("--media", type=Path, help="Local audio or video file")
    parser.add_argument("--out", required=True, type=Path, help="New output directory")
    parser.add_argument("--model", default=os.getenv("XIXI_ASR_MODEL"), type=Path,
                        help="Existing Faster Whisper model folder")
    parser.add_argument("--ffmpeg", default=os.getenv("XIXI_FFMPEG") or "ffmpeg")
    parser.add_argument("--language", default="zh", help="ASR language; use auto for detection")
    options = parser.parse_args()

    try:
        if options.out.exists():
            raise ValueError("输出目录已存在。请使用新的目录，避免覆盖旧转写。")
        source = bilibili_source(options.bilibili) if options.bilibili else {"file": options.media.name}
        captions = public_subtitles(source) if options.bilibili else None
        if captions:
            segments, language = captions
            method = "bilibili_subtitle"
        else:
            if not options.model or not all((options.model / name).is_file() for name in ("model.bin", "config.json", "tokenizer.json")):
                raise ValueError("没有拿到可用字幕。请配置本地 Faster Whisper 模型目录（XIXI_ASR_MODEL 或 --model）。")
            if options.media and not options.media.is_file():
                raise ValueError("找不到本机音视频文件。")
            if source.get("duration_seconds", 0) > MAX_SECONDS:
                raise ValueError("课程超过两小时，请先分段转写。")
            with tempfile.TemporaryDirectory(prefix="xixi-asr-") as directory:
                temp_dir = Path(directory)
                audio = options.media.resolve() if options.media else temp_dir / "audio.m4a"
                if options.bilibili:
                    print("未取得公开字幕，正在读取该分 P 的音轨", file=sys.stderr, flush=True)
                    download_audio(source, audio)
                segments, duration, language = transcribe(
                    audio, options.model, options.ffmpeg, options.language, temp_dir,
                )
            if options.bilibili and abs(duration - source["duration_seconds"]) > 2:
                raise ValueError("实际音轨时长与选定分 P 不符，未输出转写。")
            source["audio_duration_seconds"] = round(duration, 3)
            method = "faster_whisper_cpu"
        write_outputs(options.out, source, method, language, segments)
    except (OSError, ValueError, RuntimeError, KeyError, TypeError) as exc:
        print(f"课程转写失败：{exc}", file=sys.stderr)
        return 1
    print(json.dumps({"method": method, "segments": len(segments), "output": str(options.out)},
                     ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
