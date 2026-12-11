"""Render one UTF-8 sentence per line using local eSpeak NG and record audio boundaries."""

import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import wave


def narrate(source, output, voice, speed):
    lines = [line.strip() for line in source.read_text(encoding="utf-8-sig").splitlines() if line.strip()]
    if not lines:
        raise ValueError("稿件为空。请提供每行一句的 UTF-8 纯文本。")
    if output.exists():
        raise FileExistsError(f"输出目录已存在，请选择新版本：{output}")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".voice-", dir=output.parent) as temporary:
        temporary = Path(temporary)
        bundle = temporary / "bundle"
        bundle.mkdir()
        segment = temporary / "line.wav"
        cues = []
        frames = 0
        with ExitStack() as files:
            for text in lines:
                subprocess.run([os.environ.get("MXSTUDIO_ESPEAK") or "espeak-ng",
                                "-b", "1", "-v", voice, "-s", str(speed),
                                "-w", str(segment), "--stdin"], input=(text + "\n").encode(),
                               check=True)
                with wave.open(str(segment), "rb") as part:
                    params = part.getparams()[:3]
                    if not cues:
                        track = files.enter_context(wave.open(str(bundle / "narration.wav"), "wb"))
                        track.setparams(part.getparams())
                    elif params != track.getparams()[:3]:
                        raise ValueError("各句音频的采样格式不一致。")
                    count = part.getnframes()
                    if count == 0:
                        raise ValueError(f"没有生成可用的录音：{text}")
                    track.writeframesraw(part.readframes(count))
                    rate = part.getframerate()
                    cues.append({"text": text, "start": frames / rate, "end": (frames + count) / rate})
                    frames += count
        timing = {"engine": "espeak-ng", "voice": voice, "sample_rate": rate,
                  "duration": frames / rate, "cues": cues}
        (bundle / "timing.json").write_text(json.dumps(timing, ensure_ascii=False, indent=2) + "\n",
                                             encoding="utf-8")
        bundle.rename(output)
    return timing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="每行一句的口播文本")
    parser.add_argument("output", type=Path, help="新的音频版本目录")
    parser.add_argument("--voice", default="cmn", help="eSpeak NG 音色，默认普通话 cmn")
    parser.add_argument("--speed", type=int, default=165, help="eSpeak NG 语速，建议先试听")
    args = parser.parse_args()
    if not 80 <= args.speed <= 450:
        parser.error("--speed 应在 80–450 之间")
    try:
        timing = narrate(args.source, args.output, args.voice, args.speed)
    except (ValueError, OSError, wave.Error, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
    print(f"{args.output / 'narration.wav'} · {timing['duration']:.3f} 秒 · {len(timing['cues'])} 句")


if __name__ == "__main__":
    main()
