"""Check the current run's tools without installing packages or opening a browser."""

import json
import os
import subprocess
import sys


def run_tool(variable, default, *arguments):
    command = os.environ.get(variable) or default
    try:
        result = subprocess.run([command, *arguments], capture_output=True, text=True,
                                timeout=15, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        return "", str(error)
    return result.stdout, result.stderr.strip() if result.returncode else None


def main():
    errors = []
    supported_python = sys.version_info[:2] >= (3, 9)
    if not supported_python:
        errors.append("请使用容器已有的 Python 3.9 或更高版本。")
    pillow = False
    chinese_font = False
    try:
        from PIL import Image
    except ImportError:
        errors.append("当前 Python 缺少 Pillow。可在本次任务的虚拟环境安装。")
    else:
        pillow = hasattr(Image, "Resampling")
        if pillow:
            from render import font

            try:
                font(24).getmask("中文字幕")
                chinese_font = True
            except (OSError, ValueError) as error:
                errors.append(f"中文字体不可用：{error}")
        else:
            errors.append("请在当前任务的虚拟环境使用 Pillow 9.1 或更高版本。")

    encoders, error = run_tool("MXSTUDIO_FFMPEG", "ffmpeg", "-hide_banner", "-encoders")
    names = {parts[1] for line in encoders.splitlines() if len(parts := line.split()) >= 2}
    ffmpeg = error is None and "libx264" in names
    aac = error is None and "aac" in names
    if not ffmpeg:
        errors.append("请提供包含 libx264 的 FFmpeg，或将 MXSTUDIO_FFMPEG 指向实际可执行文件。")
    _, error = run_tool("MXSTUDIO_FFPROBE", "ffprobe", "-version")
    ffprobe = error is None
    if not ffprobe:
        errors.append("请提供 ffprobe，或将 MXSTUDIO_FFPROBE 指向实际可执行文件。")
    _, error = run_tool("MXSTUDIO_ESPEAK", "espeak-ng", "-q", "-v", "cmn", "你好")
    mandarin = error is None
    video = supported_python and pillow and chinese_font and ffmpeg and ffprobe
    report = {
        "ready_for_video": video,
        "ready_for_video_with_audio": video and aac,
        "local_mandarin_voice": mandarin,
        "errors": errors,
    }
    if video and not aac:
        report["errors"].append("当前 FFmpeg 缺少 AAC 编码器，可以生成无声成片。")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if video else 1


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.exit(main())
