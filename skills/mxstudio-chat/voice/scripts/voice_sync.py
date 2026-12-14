#!/usr/bin/env python3
"""Portable voice-sync CLI. Models/user voices live outside the distributed Skill."""
import argparse
import array
from contextlib import contextmanager
import json
import math
import os
from pathlib import Path
import platform
import re
from difflib import SequenceMatcher
import shutil
import subprocess
import sys
import tempfile
import uuid
import wave
import zipfile

from timing import VoiceError, audio_info, deliver, digest, file_hash, identifier, norm, validate_request

ROOT = Path(__file__).resolve().parent.parent
CATALOG = json.loads((ROOT / 'catalog.json').read_text(encoding='utf-8'))
SPECS = {'mlx': ['mlx-audio==0.6.5'], 'torch': ['qwen-tts==0.1.1'], 'align': ['qwen-asr==0.0.6', 'torch']}


def ffmpeg():
    return os.environ.get('MXSTUDIO_FFMPEG') or 'ffmpeg'


def data_home():
    if os.environ.get('VOICE_SYNC_DATA_DIR'):
        return Path(os.environ['VOICE_SYNC_DATA_DIR']).expanduser().resolve()
    if sys.platform == 'win32':
        base = Path(os.environ.get('LOCALAPPDATA', str(Path.home() / 'AppData/Local')))
    elif sys.platform == 'darwin':
        base = Path.home() / 'Library/Application Support'
    else:
        base = Path(os.environ.get('XDG_DATA_HOME', str(Path.home() / '.local/share')))
    return base / 'lecture-voice-sync'


def dump(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    os.replace(temporary, path)


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def run(command):
    result = subprocess.run([str(x) for x in command], capture_output=True, text=True)
    if result.returncode:
        raise VoiceError(result.stderr[-3500:] or result.stdout[-3500:] or 'Command failed')
    return result.stdout


def runtime(engine, explicit=None):
    if explicit:
        found = shutil.which(explicit) or (explicit if Path(explicit).is_file() else None)
        if not found:
            raise VoiceError('Runtime Python not found: ' + explicit)
        return os.path.abspath(found)
    folder = data_home() / 'runtimes' / engine
    python = folder / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    if (folder / '.installing').exists() and not (folder / 'voice-sync-installed.json').is_file():
        raise VoiceError(f'Incomplete {engine} runtime; retry setup --engine {engine} --install')
    if not python.is_file():
        raise VoiceError(f'Missing {engine} runtime; run setup --engine {engine}, then --install')
    # Preserve the venv executable path: resolving a POSIX venv symlink loses isolation.
    return str(python)


def worker(python, job):
    result = subprocess.run([python, str(ROOT / 'scripts/worker.py')], input=json.dumps(job),
                            capture_output=True, text=True, encoding='utf-8',
                            env={**os.environ, 'PYTHONIOENCODING': 'utf-8'})
    try:
        reply = json.loads(result.stdout)
    except ValueError:
        raise VoiceError('Worker did not return JSON: ' + result.stderr[-2000:]) from None
    if result.returncode or not reply.get('ok'):
        raise VoiceError(reply.get('error', 'Worker failed') + '\n' + result.stderr[-1200:])
    return reply['data']


def receipt(key):
    if key not in CATALOG['models']:
        raise VoiceError('Unknown model key: ' + key)
    path = data_home() / 'models' / (key + '.json')
    if not path.is_file():
        raise VoiceError('Model not prepared; use download --model ' + key + ' or import-model')
    info = read(path)
    model = Path(info['path'])
    if not (model / 'config.json').is_file() or not list(model.glob('*.safetensors')):
        raise VoiceError('Model files missing or incomplete: ' + key)
    if file_hash(model / 'config.json') != info['config_sha256']:
        raise VoiceError('Model config changed; import again: ' + key)
    return info


def model_summary(info):
    return {k: info[k] for k in ('repo_id', 'revision', 'config_sha256')}


def profile(voice_id):
    identifier(voice_id)
    for voice in CATALOG['voices']:
        if voice['voice_id'] == voice_id:
            result = dict(voice)
            if result['kind'] == 'clone':
                reference = ROOT / result['reference_file']
                if not reference.is_file() or file_hash(reference) != result['reference_sha256']:
                    raise VoiceError('Bundled voice reference missing or changed: ' + voice_id)
                result['reference_audio'] = str(reference.resolve())
            return result
    path = data_home() / 'voices' / voice_id / 'profile.json'
    if not path.is_file():
        raise VoiceError('Unknown voice: ' + voice_id)
    voice = read(path)
    if file_hash(voice['reference_audio']) != voice['reference_sha256']:
        raise VoiceError('Voice reference changed; register a new voice version')
    return voice


def synthesis_voice(voice, raw):
    """Restore a bundled lossless clip inside this run. Engines always receive WAV."""
    expected = voice.get('reference_wav_sha256')
    if not expected:
        return voice
    folder = raw / 'references'
    folder.mkdir(exist_ok=True)
    target = folder / (voice['voice_id'] + '.wav')
    if not target.exists():
        run([ffmpeg(), '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-i', voice['reference_audio'],
             '-fflags', '+bitexact', '-c:a', 'pcm_s16le', target])
        if file_hash(target) != expected:
            raise VoiceError('Bundled WAV reference failed verification: ' + voice['voice_id'])
    return {**voice, 'reference_audio': str(target), 'reference_sha256': expected}


def transcribe_profile(voice, python, device='cpu'):
    if voice.get('reference_text'):
        return voice
    model = receipt('asr')
    output = worker(python, {'action': 'transcribe', 'model': model['path'],
                             'audio': voice['reference_audio'], 'device': device})
    voice = {**voice, 'reference_text': output['text'], 'transcription_status': 'automatic_needs_review',
             'transcriber': model_summary(model)}
    dump(data_home() / 'voices' / voice['voice_id'] / 'profile.json', voice)
    return voice


def normalize(source, target, rate=1.0):
    if not shutil.which(ffmpeg()):
        raise VoiceError('Install FFmpeg on PATH or set MXSTUDIO_FFMPEG to the executable')
    if not math.isfinite(rate) or not .5 <= rate <= 2:
        raise VoiceError('Rate must be between 0.5 and 2.0')
    args = [ffmpeg(), '-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file,pipe', '-i', source]
    if rate != 1:
        args += ['-af', 'atempo=' + str(rate)]
    run(args + ['-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', target])
    audio_info(target)


def prepare(args):
    source = Path(args.source)
    if source.suffix.lower() == '.json':
        request = read(source)
        validate_request(request)
    else:
        content = source.read_text(encoding='utf-8-sig')
        if any(marker in content for marker in ('$$', '```', '【画面')):
            raise VoiceError('Source mixes narration and production notes; supply confirmed structured JSON')
        # A heading ends at its newline, even without a blank line before prose.
        # Keep a paragraph boundary so the next speaker label is parsed independently.
        content = '\n'.join(
            '' if re.fullmatch(r' {0,3}#{1,6}(?:[ \t]+.*)?', line) else line
            for line in content.splitlines())
        lines, occurrences = [], {}
        for paragraph in re.split(r'\n\s*\n', content.strip()):
            paragraph = paragraph.strip()
            if not paragraph:
                continue
            speaker = 'narrator'
            match = re.match(r'^(旁白|曦曦|narrator|xixi)[：:]\s*', paragraph)
            if match:
                speaker = 'xixi' if match[1] in ('曦曦', 'xixi') else 'narrator'
                paragraph = paragraph[match.end():]
            text = re.sub(r'\s*\n\s*', ' ', paragraph)
            if not text:
                continue
            key = digest(text)[:12]
            occurrences[key] = occurrences.get(key, 0) + 1
            lines.append({'line_id': 'l_' + key + '_' + str(occurrences[key]), 'speaker': speaker,
                          'display_text': text, 'spoken_text': text, 'language': 'Chinese', 'lang_code': 'zh'})
        request = {'schema_version': 1, 'script_id': args.script_id, 'revision': args.revision,
                   'confirmed': args.confirmed, 'source_sha256': file_hash(source),
                   'script_sha256': digest(lines), 'lines': lines,
                   'voices': {'narrator': args.narrator, 'xixi': args.character}, 'cues': []}
        validate_request(request)
    if Path(args.out).exists():
        raise VoiceError('Request output exists; choose a new revision filename')
    dump(args.out, request)
    return {'request': str(Path(args.out).resolve()), 'lines': len(request['lines'])}


def register(args):
    identifier(args.voice_id)
    if any(v['voice_id'] == args.voice_id for v in CATALOG['voices']):
        raise VoiceError('Custom voices cannot replace preset IDs')
    source = Path(args.audio).resolve()
    if not source.is_file() or source.stat().st_size > 50 * 1024 * 1024:
        raise VoiceError('Reference must be a local audio file no larger than 50 MB')
    folder = data_home() / 'voices' / args.voice_id
    if folder.exists():
        raise VoiceError('Voice ID exists; register a new version ID instead of replacing it')
    folder.mkdir(parents=True)
    target = folder / 'reference.wav'
    try:
        normalize(source, target)
        with wave.open(str(target), 'rb') as w:
            length = w.getnframes() / w.getframerate()
            samples = array.array('h', w.readframes(w.getnframes()))
            if sys.byteorder != 'little':
                samples.byteswap()
        rms = math.sqrt(sum(x * x for x in samples) / len(samples)) / 32768
        clipped = sum(abs(x) >= 32760 for x in samples) / len(samples)
        if not 3 <= length <= 120 or rms < .002 or clipped > .02:
            raise VoiceError('Reference failed length/silence/clipping checks; use 3–120 s of clear single-speaker audio')
        text = Path(args.transcript).read_text(encoding='utf-8-sig').strip() if args.transcript else None
        voice = {'schema_version': 1, 'voice_id': args.voice_id, 'name': args.name,
                 'kind': 'clone', 'reference_audio': str(target), 'reference_sha256': file_hash(target),
                 'reference_text': text, 'transcription_status': 'provided' if text else 'needs_transcription',
                 'duration': length, 'audition_status': 'not_generated'}
        dump(folder / 'profile.json', voice)
    except Exception:
        shutil.rmtree(folder)
        raise
    if not text:
        try:
            voice = transcribe_profile(voice, runtime('align', args.align_python), args.device)
        except VoiceError as exc:
            return {'voice_id': args.voice_id, 'status': 'needs_transcription',
                    'reference_saved': True, 'next_step': str(exc)}
    return {'voice_id': args.voice_id, 'status': 'ready_for_audition',
            'transcription_status': voice['transcription_status']}


def align_segments(request, segments, python, device):
    info = receipt('align')
    lines = [{**x, 'audio': str(segments[x['line_id']])} for x in request['lines']]
    aligned = worker(python, {'action': 'align', 'model': info['path'], 'lines': lines, 'device': device})
    for row in aligned['lines']:
        row['audio_sha256'] = file_hash(segments[row['line_id']])
    return aligned, model_summary(info)


def export_mp3(folder):
    run([ffmpeg(), '-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file,pipe', '-i', folder / 'voice.wav',
         '-codec:a', 'libmp3lame', '-q:a', '2', folder / 'voice.mp3'])
    manifest = read(folder / 'manifest.json')
    manifest['files'].append('voice.mp3')
    dump(folder / 'manifest.json', manifest)


def finish(folder, output):
    if output.exists():
        raise VoiceError('Output appeared during execution; refusing to replace a version')
    os.rename(folder, output)


def render(args):
    if not math.isfinite(args.rate) or not .5 <= args.rate <= 2:
        raise VoiceError('Rate must be between 0.5 and 2.0')
    if not math.isfinite(args.pause) or not 0 <= args.pause <= 3 or args.max_chars < 1:
        raise VoiceError('Invalid pause or caption width')
    request = validate_request(read(args.input))
    backend = args.backend
    if backend == 'auto':
        backend = 'mlx' if sys.platform == 'darwin' and platform.machine() in ('arm64', 'aarch64') else 'torch'
    python = runtime(backend, args.python)
    align_python = None if args.audio_only else runtime('align', args.align_python)
    if not args.audio_only:
        receipt('align')  # Check alignment prerequisites before expensive TTS.
    voices = {role: profile(value) for role, value in request['voices'].items()
              if role in {line['speaker'] for line in request['lines']}}
    for role, voice in voices.items():
        if voice['kind'] == 'clone' and not voice.get('reference_text'):
            voices[role] = transcribe_profile(voice, runtime('align', args.align_python), args.align_device)
    models = {kind: receipt(backend + '-' + kind) for kind in
              {'preset' if v['kind'] == 'preset' else 'clone' for v in voices.values()}}
    output = Path(args.out).resolve()
    if output.exists():
        raise VoiceError('Output exists; choose a new version directory')
    output.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix='.' + output.name + '-', dir=output.parent))
    segment_dir, raw = stage / 'segments', stage / 'raw'
    segment_dir.mkdir()
    raw.mkdir()
    old = read(Path(args.reuse) / 'segments.json')['lines'] if args.reuse else []
    old_by_key = {x.get('generation_key'): x for x in old if x.get('generation_key')}
    lines, segments, groups = [], {}, {}
    runtime_info = worker(python, {'action': 'doctor'})
    try:
        for line in request['lines']:
            voice = voices[line['speaker']]
            kind = 'preset' if voice['kind'] == 'preset' else 'clone'
            # Runtime versions and voice reference hashes invalidate reuse after changes.
            key = digest({'spoken_text': line['spoken_text'], 'voice': voice,
                          'model': model_summary(models[kind]), 'backend': backend,
                          'runtime': runtime_info, 'device': args.device,
                          'rate': args.rate, 'language': line.get('language', 'Chinese'),
                          'lang_code': line.get('lang_code', 'zh')})
            current = {**line, 'generation_key': key}
            lines.append(current)
            target = segment_dir / (line['line_id'] + '.wav')
            cached = old_by_key.get(key)
            if cached:
                cached_path = (Path(args.reuse) / cached['audio_file']).resolve()
                if not cached_path.is_relative_to(Path(args.reuse).resolve()) or file_hash(cached_path) != cached['audio_sha256']:
                    raise VoiceError('Reuse bundle contains changed audio or an invalid path')
                shutil.copy2(cached_path, target)
                segments[line['line_id']] = target
            else:
                groups.setdefault(kind, []).append({**line, 'voice': synthesis_voice(voice, raw)})
        for kind, group in groups.items():
            print(f'Generating {len(group)} {kind} blocks', file=sys.stderr, flush=True)
            result = worker(python, {'action': 'tts', 'backend': backend, 'model': models[kind]['path'],
                                     'lines': group, 'device': args.device, 'output_dir': str(raw)})
            expected = {x['line_id'] for x in group}
            if len(result['lines']) != len(expected) or {x['line_id'] for x in result['lines']} != expected:
                raise VoiceError('TTS output does not match the requested blocks')
            for item in result['lines']:
                target = segment_dir / (item['line_id'] + '.wav')
                normalize(item['audio'], target, args.rate)
                segments[item['line_id']] = target
        # Bind generation metadata without changing the confirmed script fingerprint.
        aligned, align_model = (None, None) if args.audio_only else align_segments(request, segments, align_python, args.align_device)
        result = deliver(request, segments, aligned, stage, pause=args.pause, max_chars=args.max_chars,
                         provenance={'backend': backend, 'models': {k: model_summary(v) for k, v in models.items()},
                                     'aligner': align_model, 'speech_rate': args.rate,
                                     'rate_method': 'ffmpeg-atempo' if args.rate != 1 else 'native',
                                     'audio_content_review': 'pending'})
        segment_rows = read(stage / 'segments.json')
        for row, line in zip(segment_rows['lines'], lines):
            row['generation_key'] = line['generation_key']
        dump(stage / 'segments.json', segment_rows)
        if args.mp3:
            export_mp3(stage)
        shutil.rmtree(raw)
        finish(stage, output)
        return {**result, 'output': str(output), 'reused_blocks': len(request['lines']) - sum(map(len, groups.values()))}
    except Exception:
        print('Incomplete work retained at: ' + str(stage), file=sys.stderr)
        raise


def align_existing(args):
    source, output = Path(args.bundle).resolve(), Path(args.out).resolve()
    request = validate_request(read(source / 'script.json'))
    if output.exists():
        raise VoiceError('Output exists; choose a new aligned version')
    rows = read(source / 'segments.json')['lines']
    if len(rows) != len(request['lines']):
        raise VoiceError('Bundle block count differs from script')
    output.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix='.' + output.name + '-', dir=output.parent))
    (stage / 'segments').mkdir()
    segments = {}
    try:
        for row in rows:
            identifier(row['line_id'])
            path = (source / row['audio_file']).resolve()
            if not path.is_relative_to(source) or file_hash(path) != row['audio_sha256']:
                raise VoiceError('Bundle audio is missing, changed or outside the bundle')
            target = stage / 'segments' / (row['line_id'] + '.wav')
            shutil.copy2(path, target)
            segments[row['line_id']] = target
        if args.timestamps:
            aligned, summary = read(args.timestamps), {'source': 'external_timestamps'}
        else:
            aligned, summary = align_segments(request, segments, runtime('align', args.align_python), args.device)
        provenance = read(source / 'manifest.json').get('provenance', {})
        result = deliver(request, segments, aligned, stage, pause=args.pause, max_chars=args.max_chars,
                         provenance={**provenance, 'aligner': summary})
        # Preserve per-block generation identities when adding alignment to an audio-only bundle.
        old_keys = {row['line_id']: row.get('generation_key') for row in rows}
        updated_rows = read(stage / 'segments.json')
        for row in updated_rows['lines']:
            if old_keys.get(row['line_id']):
                row['generation_key'] = old_keys[row['line_id']]
        dump(stage / 'segments.json', updated_rows)
        export_mp3(stage)
        finish(stage, output)
        return {**result, 'output': str(output)}
    except Exception:
        print('Incomplete work retained at: ' + str(stage), file=sys.stderr)
        raise


@contextmanager
def installation_lock(folder):
    # OS releases the lock if setup is interrupted. Keep the same inode across retries.
    folder.parent.mkdir(parents=True, exist_ok=True)
    with folder.with_suffix('.install.lock').open('a+b') as lock:
        try:
            if os.name == 'nt':
                import msvcrt
                if lock.tell() == 0:
                    lock.write(b'\0')
                    lock.flush()
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise VoiceError(f'Cannot lock {folder} for setup: {error}') from error
        yield


def setup(args):
    if args.engine == 'mlx' and not (sys.platform == 'darwin' and platform.machine() in ('arm64', 'aarch64')):
        raise VoiceError('MLX backend requires an Apple Silicon Mac')
    creator = args.python or next((shutil.which(x) for x in ('python3.12', 'python3.11', 'python3.13') if shutil.which(x)), sys.executable)
    version = json.loads(run([creator, '-c', 'import sys,json;print(json.dumps(list(sys.version_info[:2])))']))
    if not (version[0] == 3 and 11 <= version[1] <= 13):
        raise VoiceError('Use Python 3.11–3.13 for the model environment; --python selects it')
    folder = data_home() / 'runtimes' / args.engine
    python = folder / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    packages = SPECS[args.engine]
    plan = {'runtime': str(folder), 'packages': packages, 'requires_ffmpeg': True,
            'installs_models': False, 'executed': args.install}
    if not args.install:
        return plan
    with installation_lock(folder):
        receipt = folder / 'voice-sync-installed.json'
        progress = folder / '.installing'
        if receipt.is_file():
            if python.is_file() and read(receipt).get('packages') == packages:
                return {**plan, 'executed': False, 'already_installed': True}
            raise VoiceError('Installed runtime has changed; select a new VOICE_SYNC_DATA_DIR')
        folder.mkdir(exist_ok=True)
        config = folder / 'pyvenv.cfg'
        if not progress.exists() and not config.is_file() and any(folder.iterdir()):
            raise VoiceError(f'Refusing to install into an unrecognized directory: {folder}')
        progress.touch()
        if config.is_file() and python.is_file():
            # Reuse the original interpreter when retrying a partially installed venv.
            run([python, '-m', 'ensurepip', '--upgrade'])
        else:
            run([creator, '-m', 'venv', folder])
        run([python, '-m', 'pip', 'install', '--no-cache-dir', *packages])
        dump(receipt, {'schema_version': 1, **plan,
                       'resolved_packages': run([python, '-m', 'pip', 'freeze']).splitlines()})
        progress.unlink()
    return plan


def check_audio(args):
    source = Path(args.bundle).resolve()
    request = validate_request(read(source / 'script.json'))
    rows = read(source / 'segments.json')['lines']
    for row in rows:
        audio = (source / row['audio_file']).resolve()
        if not audio.is_relative_to(source) or file_hash(audio) != row['audio_sha256']:
            raise VoiceError('Audio changed before content check')
        row['audio'] = str(audio)
    result = worker(runtime('mlx', args.python), {'action': 'check_audio_mlx',
                    'model': str(Path(args.model_path).resolve()), 'lines': rows})
    if len(result['lines']) != len(request['lines']) or {x['line_id'] for x in result['lines']} != {x['line_id'] for x in request['lines']}:
        raise VoiceError('Content check did not return each source block exactly once')
    reference = {x['line_id']: x['spoken_text'] for x in request['lines']}
    for line in result['lines']:
        expected, actual = norm(reference[line['line_id']]), norm(line['recognized_text'])
        line['expected_text'] = reference[line['line_id']]
        line['normalized_match'] = expected == actual
        line['text_similarity'] = SequenceMatcher(None, expected, actual).ratio()
    result['schema_version'] = 1
    result['audio_sha256'] = file_hash(source / 'voice.wav')
    result['status'] = 'needs_listening_review'
    output = Path(args.out).resolve()
    if output.exists():
        raise VoiceError('Content report exists; choose a new report filename')
    dump(output, result)
    return {'report': str(output), 'normalized_matches': sum(x['normalized_match'] for x in result['lines']),
            'blocks': len(result['lines']), 'provides_timestamps': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('voices')
    p = sub.add_parser('doctor')
    p.add_argument('--engine', choices=['mlx', 'torch', 'align'], default='mlx' if sys.platform == 'darwin' and platform.machine() == 'arm64' else 'torch')
    p.add_argument('--python')
    p = sub.add_parser('setup')
    p.add_argument('--engine', choices=SPECS, required=True)
    p.add_argument('--python')
    p.add_argument('--install', action='store_true')
    p = sub.add_parser('download')
    p.add_argument('--model', choices=CATALOG['models'], required=True)
    p.add_argument('--python')
    p.add_argument('--revision', default='main')
    p = sub.add_parser('import-model')
    p.add_argument('--model', choices=CATALOG['models'], required=True)
    p.add_argument('--path', required=True)
    p.add_argument('--revision', required=True)
    p = sub.add_parser('prepare')
    p.add_argument('--source', required=True)
    p.add_argument('--out', required=True)
    p.add_argument('--script-id', default='narration')
    p.add_argument('--revision', default='1')
    p.add_argument('--confirmed', action='store_true')
    p.add_argument('--narrator', default='serena')
    p.add_argument('--character', default='vivian')
    p = sub.add_parser('register')
    p.add_argument('--voice-id', required=True)
    p.add_argument('--name', required=True)
    p.add_argument('--audio', required=True)
    p.add_argument('--transcript', help='Optional UTF-8 reference transcript file')
    p.add_argument('--align-python')
    p.add_argument('--device', default='auto')
    p = sub.add_parser('render')
    p.add_argument('--input', required=True)
    p.add_argument('--out', required=True)
    p.add_argument('--backend', choices=['auto', 'mlx', 'torch'], default='auto')
    p.add_argument('--python')
    p.add_argument('--align-python')
    p.add_argument('--device', default='auto')
    p.add_argument('--align-device', default='auto')
    p.add_argument('--audio-only', action='store_true')
    p.add_argument('--no-mp3', dest='mp3', action='store_false', default=True)
    p.add_argument('--reuse', help='Reuse matching audio from an existing version bundle')
    p.add_argument('--rate', type=float, default=1)
    p.add_argument('--pause', type=float, default=.2)
    p.add_argument('--max-chars', type=int, default=22)
    p = sub.add_parser('align')
    p.add_argument('--bundle', required=True)
    p.add_argument('--out', required=True)
    p.add_argument('--align-python')
    p.add_argument('--timestamps', help='Existing trusted per-block local timestamps with audio hashes')
    p.add_argument('--device', default='auto')
    p.add_argument('--pause', type=float, default=.2)
    p.add_argument('--max-chars', type=int, default=22)
    p = sub.add_parser('check-audio')
    p.add_argument('--bundle', required=True)
    p.add_argument('--model-path', required=True, help='Existing local MLX ASR snapshot; no download')
    p.add_argument('--python')
    p.add_argument('--out', required=True)
    p = sub.add_parser('package')
    p.add_argument('--out', required=True)
    args = parser.parse_args()
    if args.command == 'voices':
        custom = [read(p) for p in sorted((data_home() / 'voices').glob('*/profile.json'))]
        return {'schema_version': 1, 'presets': CATALOG['voices'],
                'custom': [{k: v[k] for k in ('voice_id', 'name', 'kind', 'audition_status', 'transcription_status')}
                           for v in custom], 'unlimited_custom_slots': True}
    if args.command == 'doctor':
        try:
            result = worker(runtime(args.engine, args.python), {'action': 'doctor'})
        except VoiceError as exc:
            result = {'error': str(exc)}
        models = []
        for key in CATALOG['models']:
            try:
                info = receipt(key)
                models.append({'model': key, 'prepared': True, **model_summary(info)})
            except VoiceError as exc:
                models.append({'model': key, 'prepared': False, 'reason': str(exc)})
        return {'schema_version': 1, 'system': platform.system(), 'machine': platform.machine(),
                'ffmpeg': bool(shutil.which(ffmpeg())), 'data_dir': str(data_home()),
                'engine': args.engine, 'runtime': result, 'models': models, 'gpu_inference_tested': False,
                'capability_check': 'dependency_metadata_only'}
    if args.command in ('download', 'import-model'):
        engine = args.model.split('-')[0] if '-' in args.model else 'align'
        if args.command == 'download':
            candidates = []
            model_folder = 'models--' + CATALOG['models'][args.model].replace('/', '--')
            hubs = [Path(os.environ.get('HF_HUB_CACHE', str(Path.home() / '.cache/huggingface/hub'))),
                    Path(os.environ.get('HF_HOME', str(Path.home() / '.cache/huggingface'))) / 'hub',
                    data_home() / 'models/hub']
            for hub in hubs:
                folder = hub / model_folder
                if args.revision == 'main':
                    ref = folder / 'refs/main'
                    revision = ref.read_text().strip() if ref.is_file() else None
                    snapshots = [folder / 'snapshots' / revision] if revision and re.fullmatch(r'[0-9a-f]{40}', revision) else list((folder / 'snapshots').glob('*'))
                    if len(snapshots) != 1:
                        continue
                elif re.fullmatch(r'[0-9a-f]{40}', args.revision):
                    snapshots = [folder / 'snapshots' / args.revision]
                else:
                    continue
                for snapshot in snapshots:
                    weights = list(snapshot.glob('*.safetensors'))
                    if not (snapshot / 'config.json').is_file() or not weights or any(not x.is_file() or x.stat().st_size == 0 for x in weights):
                        continue
                    index = snapshot / 'model.safetensors.index.json'
                    if index.is_file() and any(not (snapshot / x).is_file() for x in set(read(index).get('weight_map', {}).values())):
                        continue
                    candidates.append({'repo_id': CATALOG['models'][args.model], 'revision': snapshot.name,
                                       'path': str(snapshot.absolute()), 'reused_local_cache': True})
            if candidates:
                result = candidates[0]
            else:
                result = worker(runtime(engine, args.python), {'action': 'download', 'repo_id': CATALOG['models'][args.model],
                           'revision': args.revision, 'cache_dir': str(data_home() / 'models/hub')})
        else:
            result = {'repo_id': CATALOG['models'][args.model], 'revision': args.revision,
                      'path': str(Path(args.path).expanduser().resolve())}
        folder = Path(result['path'])
        if not (folder / 'config.json').is_file() or not list(folder.glob('*.safetensors')):
            raise VoiceError('Model directory must have config.json and safetensors weights')
        result['config_sha256'] = file_hash(folder / 'config.json')
        dump(data_home() / 'models' / (args.model + '.json'), result)
        return {'model': args.model, **result}
    if args.command == 'package':
        output = Path(args.out).resolve()
        if output.exists():
            raise VoiceError('Package already exists')
        output.parent.mkdir(parents=True, exist_ok=True)
        files = ['standalone-skill.md', 'README.md', 'LICENSE', 'catalog.json', 'scripts/voice_sync.py',
                 'scripts/timing.py', 'scripts/worker.py', 'scripts/bind_motion.py',
                 'assets/qinghe/reference.flac', 'assets/qinghe/reference.txt']
        with zipfile.ZipFile(output, 'x', zipfile.ZIP_DEFLATED) as archive:
            for relative in files:
                archive.write(ROOT / relative, 'voice-sync/' + ('SKILL.md' if relative == 'standalone-skill.md' else relative))
        return {'archive': str(output), 'files': len(files), 'includes_models': False, 'includes_private_user_voices': False,
                'bundled_voice_ids': ['qinghe']}
    return {'prepare': prepare, 'register': register, 'setup': setup, 'render': render, 'align': align_existing, 'check-audio': check_audio}[args.command](args)


if __name__ == '__main__':
    try:
        print(json.dumps({'ok': True, 'data': main()}, ensure_ascii=False, indent=2))
    except (VoiceError, OSError, KeyError, ValueError) as exc:
        print(json.dumps({'ok': False, 'error': str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
