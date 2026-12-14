"""Render a trusted Pillow scene and its timed captions to MP4 or a single PNG."""
import argparse
import hashlib
import json
import math
import os
from functools import lru_cache
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    sys.exit("当前 Python 缺少 Pillow。使用本次任务的虚拟环境安装后再运行。")


ASSETS = Path(__file__).resolve().parents[1]


@lru_cache(maxsize=64)
def font(size, bold=False):
    """Use the system default font, falling back to Pillow's built-in font."""
    noto = "NotoSansCJK-Bold.ttc" if bold else "NotoSansCJK-Regular.ttc"
    windows_fonts = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    for file, index in [
        (Path("/usr/share/fonts/opentype/noto") / noto, 2),
        (Path("/System/Library/Fonts/Hiragino Sans GB.ttc"), int(bold)),
        (windows_fonts / ("msyhbd.ttc" if bold else "msyh.ttc"), 0),
    ]:
        if file.is_file():
            return ImageFont.truetype(str(file), size, index=index)
    return ImageFont.load_default()


def local_file(directory, name):
    if not isinstance(name, str) or not name.strip() or Path(name).is_absolute():
        raise ValueError(f"请提供工程内的相对文件路径：{name!r}")
    file = (directory / name).resolve(strict=True)
    if not file.is_relative_to(directory) or not file.is_file():
        raise ValueError(f"文件须位于工程目录内：{name}")
    return file


def number(value):
    return type(value) in (float, int) and math.isfinite(value)


def timeline(plan, fps):
    """Keep shot-relative caption times and integral shot lengths from MXStudio."""
    if not isinstance(plan["shots"], list) or not plan["shots"]:
        raise ValueError("shots 至少需要一个镜头。")
    frame_count = 0
    cues = []
    for shot in plan["shots"]:
        seconds = shot["seconds"]
        if not number(seconds) or seconds <= 0 or abs(seconds * fps - round(seconds * fps)) > 1e-6:
            raise ValueError("每个镜头的 seconds 应为正数，且 seconds × fps 应为整数。")
        if not isinstance(shot["captions"], list):
            raise ValueError("每镜用 captions 数组保存字幕，无字幕时填 []。")
        previous_end = 0
        for start, end, text in shot["captions"]:
            if (not number(start) or not number(end) or not previous_end <= start < end <= seconds
                    or not isinstance(text, str) or not text.strip()):
                raise ValueError(f"字幕须按时间顺序落在本镜内：{[start, end, text]}")
            first = math.ceil(start * fps - 1e-8)
            stop = math.ceil(end * fps - 1e-8)
            if stop <= first:
                raise ValueError(f"字幕未覆盖任何一帧：{text}")
            cues.append((frame_count + first, frame_count + stop, text.strip()))
            previous_end = end
        frame_count += round(seconds * fps)
    return frame_count, cues


@lru_cache(maxsize=32)
def subtitle_patch(text, width, height):
    # Reserve the bottom of the canvas for the caption; wrap by actual font width.
    size = max(10, round(min(width, height) * 0.043))
    face = font(size)
    max_width = width * 0.85
    lines = []
    for paragraph in text.splitlines():
        line = ""
        for char in paragraph:
            if line and face.getlength(line + char) > max_width:
                lines.append(line.rstrip())
                line = ""
            line += char
        if line.strip():
            lines.append(line.strip())
    spacing = round(size * 1.36)
    vertical_pad = max(3, size // 3)
    box_height = spacing * len(lines) + 2 * vertical_pad
    if box_height > height * 0.17:
        raise ValueError(f"这条字幕在当前画幅中过长，请拆分时间段：{text}")
    box_width = math.ceil(max(face.getlength(line) for line in lines)) + size
    patch = Image.new("RGBA", (box_width, box_height))
    draw = ImageDraw.Draw(patch)
    draw.rounded_rectangle((0, 0, box_width - 1, box_height - 1), radius=size // 3, fill=(18, 29, 40, 232))
    for index, line in enumerate(lines):
        center = vertical_pad + spacing * (index + 0.5)
        draw.text((box_width / 2, center), line, font=face, fill="white", anchor="mm")
    return patch


def probe(file):
    args = [os.environ.get("MXSTUDIO_FFPROBE") or "ffprobe", "-v", "error",
            "-protocol_whitelist", "file,pipe", "-show_entries",
            "stream=codec_type,codec_name,pix_fmt,duration,width,height,nb_frames:format=duration",
            "-of", "json", str(file)]
    return json.loads(subprocess.check_output(args))


def encode(plan_file, output, frame_time=None, *, with_audio=False):
    plan = json.loads(plan_file.read_text(encoding="utf-8-sig"))
    width, height, fps = plan["width"], plan["height"], plan["fps"]
    if not all(type(n) is int and 64 <= n <= 4096 and n % 2 == 0 for n in (width, height)):
        raise ValueError("width 和 height 须为 64–4096 范围内的偶数。")
    if type(fps) is not int or not 1 <= fps <= 60:
        raise ValueError("fps 须为 1–60 范围内的整数。")
    total_frames, cues = timeline(plan, fps)
    duration = total_frames / fps
    extension = ".png" if frame_time is not None else ".mp4"
    if output.suffix.lower() != extension:
        raise ValueError(f"输出文件需要 {extension} 后缀。")
    if frame_time is not None and not 0 <= frame_time < duration:
        raise ValueError("关键帧时间须从 0 开始并小于工程时长。")
    if output.exists():
        raise FileExistsError(f"交付文件已存在，请使用新版本名：{output}")

    scene = local_file(plan_file.parent, plan["scene"])
    if scene.suffix.lower() != ".py":
        raise ValueError("scene 需要指向编写的 Python 场景文件。")
    # The scene is the agent's trusted Python code, with its own local asset paths.
    sys.path.insert(0, str(scene.parent))
    render = runpy.run_path(str(scene), init_globals={"MXSTUDIO_ASSETS": ASSETS}).get("render")
    if not callable(render):
        raise ValueError("场景需要定义 render(t, width, height, font)。")

    cue = 0

    def draw_frame(index):
        nonlocal cue
        frame = render(index / fps, width, height, font)
        if not isinstance(frame, Image.Image) or frame.mode != "RGB" or frame.size != (width, height):
            raise ValueError(f"第 {index} 帧须为 {width}×{height} 的 Pillow RGB 图像。")
        while cue < len(cues) and index >= cues[cue][1]:
            cue += 1
        if cue < len(cues) and index >= cues[cue][0]:
            patch = subtitle_patch(cues[cue][2], width, height)
            frame = frame.copy()
            frame.paste(patch, ((width - patch.width) // 2, height - patch.height - round(height * 0.025)), patch)
        return frame

    if frame_time is not None:
        index = min(int(frame_time * fps), total_frames - 1)
        output.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=output.parent, prefix=".mxstudio-render-") as work:
            staged = Path(work) / "frame.png"
            draw_frame(index).save(staged)
            os.link(staged, output)
        return {"output": str(output), "width": width, "height": height, "seconds": index / fps}

    audio_args = []
    if with_audio:
        if not plan.get("audio"):
            raise ValueError("清单未指定已有音轨。")
        audio = local_file(plan_file.parent, plan["audio"])
        meta = probe(audio)
        track = next((s for s in meta["streams"] if s["codec_type"] == "audio"), None)
        if not track:
            raise ValueError("audio 文件没有音频流。")
        spoken = float(track.get("duration") or meta["format"]["duration"])
        if spoken > duration + 0.001:
            raise ValueError(f"音轨长 {spoken:.3f}s，镜头共 {duration:.3f}s；请按录音延长画面。")
        audio_args = ["-protocol_whitelist", "file,pipe", "-i", str(audio),
                      "-map", "0:v:0", "-map", "1:a:0", "-af", "apad",
                      "-c:a", "aac", "-b:a", "160k", "-t", f"{duration:.9f}"]

    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent, prefix=".mxstudio-render-") as work:
        encoded = Path(work) / "video.mp4"
        args = [os.environ.get("MXSTUDIO_FFMPEG") or "ffmpeg",
                "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "rawvideo",
                "-pixel_format", "rgb24", "-video_size", f"{width}x{height}", "-framerate", str(fps),
                "-i", "pipe:0", *audio_args, "-c:v", "libx264", "-crf", "19", "-preset", "veryfast",
                "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(encoded)]
        with subprocess.Popen(args, stdin=subprocess.PIPE) as encoder:
            try:
                for index in range(total_frames):
                    frame = draw_frame(index)
                    encoder.stdin.write(frame.tobytes())
                encoder.stdin.close()
                if encoder.wait() != 0:
                    raise ValueError("FFmpeg 编码失败，请查看其错误输出。")
            finally:
                if encoder.poll() is None:
                    encoder.kill()

        media = probe(encoded)
        video = next(s for s in media["streams"] if s["codec_type"] == "video")
        sound = next((s for s in media["streams"] if s["codec_type"] == "audio"), None)
        if (video["codec_name"] != "h264" or video["pix_fmt"] != "yuv420p" or int(video["nb_frames"]) != total_frames
                or (video["width"], video["height"]) != (width, height) or bool(audio_args) != bool(sound)):
            raise ValueError("编码后的规格与清单不一致。")
        if sound and (sound["codec_name"] != "aac" or abs(float(sound["duration"]) - duration) > 0.05):
            raise ValueError("编码后的音轨规格或时长与清单不一致。")
        digest = hashlib.sha256()
        with encoded.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        # Publish atomically only after verification, even if two jobs chose the same name.
        os.link(encoded, output)
    return {"output": str(output), "width": width, "height": height, "fps": fps, "frames": total_frames,
            "video_seconds": float(video["duration"]), "video_codec": video["codec_name"],
            "audio_seconds": float(sound["duration"]) if sound else None, "sha256": digest.hexdigest()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="film.json 工程清单")
    parser.add_argument("output", type=Path, help="视频 .mp4 或关键帧 .png 的新路径")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--frame", type=float, metavar="秒", help="只导出指定全片时间的 PNG")
    mode.add_argument("--with-audio", action="store_true", help="使用清单已有音轨，默认导出无音轨视频")
    args = parser.parse_args()
    try:
        report = encode(args.manifest.resolve(), args.output.absolute(), args.frame, with_audio=args.with_audio)
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"渲染失败：{exc}\n")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    main()
