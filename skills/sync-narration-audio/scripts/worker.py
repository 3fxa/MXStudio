#!/usr/bin/env python3
"""Dependency-isolated model worker. No model inference on import; JSON on stdout."""
import contextlib
import importlib.metadata
import json
import os
from pathlib import Path
import sys


def device_and_dtype(torch, requested):
    device = requested
    if device == 'auto':
        device = 'cuda:0' if torch.cuda.is_available() else 'cpu'
    if device != 'cpu' and not device.startswith('cuda'):
        raise ValueError('Use cpu or cuda:N; MPS is not certified for these workers')
    if device.startswith('cuda') and not torch.cuda.is_available():
        raise ValueError('CUDA requested but unavailable; check the installed PyTorch build and GPU driver')
    dtype = torch.bfloat16 if device.startswith('cuda') and torch.cuda.is_bf16_supported() else torch.float32
    return device, dtype


def run(job):
    action = job["action"]
    if action == "doctor":
        packages = {}
        for name in ("mlx-audio", "qwen-tts", "qwen-asr", "torch", "huggingface-hub"):
            try:
                packages[name] = importlib.metadata.version(name)
            except importlib.metadata.PackageNotFoundError:
                packages[name] = None
        return {"python": sys.version.split()[0], "packages": packages}
    if action == "download":
        from huggingface_hub import HfApi, snapshot_download
        revision = HfApi().model_info(job["repo_id"], revision=job["revision"]).sha
        folder = snapshot_download(job["repo_id"], revision=revision, cache_dir=job["cache_dir"])
        return {"repo_id": job["repo_id"], "revision": revision, "path": str(Path(folder).resolve())}
    if action == "tts" and job["backend"] == "mlx":
        from mlx_audio.tts.generate import generate_audio
        from mlx_audio.tts.utils import load_model
        model = load_model(job["model"])
        for line in job["lines"]:
            voice = line["voice"]
            args = {"voice": voice["speaker"]} if voice["kind"] == "preset" else {
                "ref_audio": voice["reference_audio"], "ref_text": voice["reference_text"]}
            generate_audio(text=line["spoken_text"], model=model,
                           lang_code=line.get("lang_code", "zh"),
                           output_path=job["output_dir"], file_prefix=line["line_id"],
                           audio_format="wav", join_audio=True, play=False,
                           verbose=False, max_tokens=2048, **args)
            files = sorted(Path(job["output_dir"]).glob(line["line_id"] + "*.wav"))
            if len(files) != 1:
                raise ValueError(f"Expected one joined WAV for {line['line_id']}; found {len(files)}")
            line["audio"] = str(files[0].resolve())
        return {"lines": [{"line_id": x["line_id"], "audio": x["audio"]} for x in job["lines"]]}
    if action == "tts":
        import soundfile as sf
        import torch
        from qwen_tts import Qwen3TTSModel
        device, dtype = device_and_dtype(torch, job.get("device", "auto"))
        model = Qwen3TTSModel.from_pretrained(job["model"], device_map=device, dtype=dtype)
        outputs = []
        for line in job["lines"]:
            voice = line["voice"]
            args = {"text": line["spoken_text"], "language": line.get("language", "Chinese")}
            if voice["kind"] == "preset":
                wavs, sr = model.generate_custom_voice(speaker=voice["speaker"], **args)
            else:
                wavs, sr = model.generate_voice_clone(ref_audio=voice["reference_audio"],
                                                    ref_text=voice["reference_text"], **args)
            audio = Path(job["output_dir"]) / (line["line_id"] + ".wav")
            sf.write(str(audio), wavs[0], sr)
            outputs.append({"line_id": line["line_id"], "audio": str(audio.resolve())})
        return {"lines": outputs}
    if action == "check_audio_mlx":
        from mlx_audio.stt.utils import load_model
        model = load_model(job["model"])
        output = []
        for line in job["lines"]:
            result = model.generate(audio=line["audio"], language="Chinese", max_tokens=512, verbose=False)
            output.append({"line_id": line["line_id"], "recognized_text": result.text})
        return {"lines": output, "method": "mlx-qwen3-asr-content-check", "provides_timestamps": False}
    if action in ("align", "transcribe"):
        import torch
        device, dtype = device_and_dtype(torch, job.get("device", "auto"))
        if action == "transcribe":
            from qwen_asr import Qwen3ASRModel
            model = Qwen3ASRModel.from_pretrained(job["model"], dtype=dtype, device_map=device)
            result = model.transcribe(audio=job["audio"], language="Chinese")
            if not result or not result[0].text.strip():
                raise ValueError("Reference transcription is empty")
            return {"text": result[0].text.strip()}
        from qwen_asr import Qwen3ForcedAligner
        model = Qwen3ForcedAligner.from_pretrained(job["model"], dtype=dtype, device_map=device)
        output = []
        for line in job["lines"]:
            aligned = model.align(audio=line["audio"], text=line["spoken_text"],
                                  language=line.get("language", "Chinese"))
            # Normalize the official result objects; do not invent confidence values.
            words = [{"text": x.text, "start": float(x.start_time), "end": float(x.end_time)}
                     for x in aligned[0]]
            output.append({"line_id": line["line_id"], "words": words})
        return {"lines": output, "method": "qwen3-forced-aligner"}
    raise ValueError("Unsupported worker action")


if __name__ == "__main__":
    try:
        job = json.load(sys.stdin)
        if job["action"] not in ("download", "doctor"):
            os.environ["HF_HUB_OFFLINE"] = "1"
            os.environ["TRANSFORMERS_OFFLINE"] = "1"
        with contextlib.redirect_stdout(sys.stderr):
            result = run(job)
        print(json.dumps({"ok": True, "data": result}, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        sys.exit(1)
