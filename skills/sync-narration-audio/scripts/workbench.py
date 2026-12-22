#!/usr/bin/env python3
"""Versioned narration and real-audio adapters for MXStudio."""
import argparse
import json
import math
from pathlib import Path
import re
import sys
import tempfile
import wave
from types import SimpleNamespace

from voice_sync import prepare, read, dump
from timing import VoiceError, file_hash, audio_info, identifier, workbench_artifact_binding, deliver, norm

DEFAULT_WORKBENCH_VOICE = 'qinghe'


def inside(root, relative):
    relative = Path(relative)
    if relative.is_absolute() or '..' in relative.parts:
        raise VoiceError('Expected a workspace-relative path')
    current = root
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise VoiceError('Symlinks are not accepted')
    if not current.is_file():
        raise VoiceError('Missing input file: ' + str(relative))
    return current


def bound_input(context_file):
    context_file = Path(context_file).resolve()
    context = read(context_file)
    if context.get('schema_version') != 1 or not (workbench_artifact_binding(context) or context.get('confirmed') is True):
        raise VoiceError('A workbench narration version is required')
    source = inside(context_file.parent, context['script_file'])
    if file_hash(source) != context['source_sha256']:
        raise VoiceError('Narration hash differs from snapshot')
    return context, source


def revise(args):
    """Bind a new motion draft without changing the read-only voice input."""
    context_file = Path(args.context).resolve()
    context, original = bound_input(context_file)
    run = context['run_id']
    if (context_file.parent.name != run or context_file.parent.parent.name != 'voice-input'
            or 'revision_target' not in context):
        raise VoiceError('Expected this video run’s voice-input context')
    workspace = context_file.parents[2]
    directory = Path('motion') / run
    target = context['revision_target']
    if args.excerpt:
        if 'excerpt_target' not in context:
            raise VoiceError('Only the key-shot run accepts an excerpt')
        target = context['excerpt_target']
        source = inside(workspace, directory / 'excerpt.md')
        draft = directory / 'narration.md'
        full = inside(workspace, draft) if (workspace / draft).exists() else original
        text = ''.join(full.read_text(encoding='utf-8').split())
        parts = re.split(r'\n\s*\n', source.read_text(encoding='utf-8').strip())
        if len(parts) != 3 or not all(''.join(part.split()) in text for part in parts):
            raise VoiceError('关键镜头须从本轮成片口播稿摘取三段原文，用空行分隔')
    else:
        source = inside(workspace, directory / 'narration.md')
    revised = {key: context[key] for key in ('schema_version', 'task_id', 'run_id', 'revision')}
    revised.update(confirmed=False, script_file=source.name, source_sha256=file_hash(source),
                   artifact_id=target['artifact_id'], artifact_version=target['version'])
    output = directory / 'context.json'
    dump(workspace / output, revised)
    return {'context': output.as_posix(), 'source_sha256': revised['source_sha256']}


def prepare_workbench(args):
    context, source = bound_input(args.context)
    identifier(args.narrator)
    if args.character is not None and args.character != args.narrator:
        raise VoiceError('工作台配音只使用一个音色，请用 --voice 选择整片音色')
    provenance = {key: context[key] for key in (
        'task_id', 'run_id', 'revision', 'candidate_id', 'candidate_sha256',
        'artifact_id', 'artifact_version', 'source_sha256') if key in context}
    return prepare(SimpleNamespace(source=str(source), out=args.out,
        script_id='workbench-' + context['task_id'], revision=str(context['revision']),
        confirmed=context.get('confirmed') is True, narrator=args.narrator, character=args.narrator),
        workbench=provenance)


def reuse(args):
    """Extract only complete, timestamped phrases. Never estimate a word boundary."""
    _, source = bound_input(args.context)
    audio = Path(args.audio)
    info = audio_info(audio)
    sha = file_hash(audio)
    data = read(args.timestamps)
    if isinstance(data, dict) and data.get('audio_sha256', sha) != sha:
        raise VoiceError('字幕时间戳不属于这份音频')
    cues = data.get('captions') if isinstance(data, dict) else data
    if not isinstance(cues, list) or not cues:
        raise VoiceError('请提供非空的原音字幕时间戳')
    end = 0
    positions, tokens, cuts = {0: 0}, [], [0]
    offset = 0
    for i, cue in enumerate(cues):
        if not isinstance(cue, dict) or not isinstance(cue.get('text'), str) or not norm(cue['text']):
            raise VoiceError('原音时间戳缺少台词')
        start, stop = cue.get('start'), cue.get('end')
        if (not all(type(t) in (float, int) and math.isfinite(t) for t in (start, stop))
                or not end <= start < stop <= info['duration'] + 1 / 48000):
            raise VoiceError('原音字幕时间戳越界或重叠')
        if i:
            cuts.append(round((end + start) * 24000))
        end = stop
        tokens.append(norm(cue['text']))
        offset += len(tokens[-1])
        positions[offset] = i + 1
    cuts.append(info['frames'])
    transcript = ''.join(tokens)
    excerpt = source.name == 'excerpt.md'
    output = Path(args.out)
    if output.exists():
        raise VoiceError('请选择未使用的配音包目录')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        stage = Path(temp)
        request_file = stage / 'request.json'
        prepare_workbench(SimpleNamespace(context=args.context, out=request_file, narrator='existing', character=None))
        request = read(request_file)
        if not excerpt and ''.join(norm(line['spoken_text']) for line in request['lines']) != transcript:
            raise VoiceError('成片口播与原音台词不符，请提供新版音轨')
        if excerpt and len(request['lines']) != 3:
            raise VoiceError('关键镜头须提供三段摘录')
        segments, rows, cursor = {}, [], 0
        folder = stage / 'bundle' / 'segments'
        folder.mkdir(parents=True)
        with wave.open(str(audio), 'rb') as wav:
            for line in request['lines']:
                text = norm(line['spoken_text'])
                matches = [a for a in positions if a >= cursor and a + len(text) in positions
                           and transcript.startswith(text, a)] if excerpt else [cursor]
                if len(matches) > 1:
                    raise VoiceError('原音中出现多次相同摘录，请选择更完整的片段')
                if not text or not matches or matches[0] + len(text) not in positions:
                    raise VoiceError('台词未匹配完整的原音字幕，请按句段边界取镜或重新对齐')
                start = positions[matches[0]]
                cursor = matches[0] + len(text)
                stop = positions[cursor]
                line_id = line['line_id']
                target = folder / (line_id + '.wav')
                wav.setpos(cuts[start])
                with wave.open(str(target), 'wb') as out:
                    out.setparams(wav.getparams())
                    out.writeframes(wav.readframes(cuts[stop] - cuts[start]))
                segments[line_id] = target
                origin = cuts[start] / 48000
                words = [{'text': cue['text'], 'start': max(0, cue['start'] - origin),
                          'end': min(cue['end'], cuts[stop] / 48000) - origin}
                         for cue in cues[start:stop]]
                rows.append({'line_id': line_id, 'audio_sha256': file_hash(target), 'words': words})
        aligned = {'method': 'recorded-caption-times', 'granularity': 'phrase', 'lines': rows}
        result = deliver(request, segments, aligned, stage / 'bundle', pause=0, max_chars=28,
                         provenance={'source_audio_sha256': sha, 'timestamps_sha256': file_hash(args.timestamps),
                                     'excerpt': excerpt})
        (stage / 'bundle').rename(output)
    return {**result, 'output': str(output), 'granularity': 'phrase'}


def bind_motion(args):
    workspace = Path(args.workspace).resolve()
    bundle = (workspace / args.bundle).resolve()
    if not bundle.is_relative_to(workspace):
        raise VoiceError('Audio bundle must be in this task workspace')
    manifest = read(inside(workspace, str(Path(args.bundle) / 'manifest.json')))
    alignment = read(inside(workspace, str(Path(args.bundle) / 'alignment.json')))
    audio = inside(workspace, str(Path(args.bundle) / 'voice.wav'))
    sha = file_hash(audio)
    if manifest.get('status') != 'aligned_needs_review' or alignment.get('status') != 'aligned_needs_review':
        raise VoiceError('Audio needs alignment; cannot bind provisional timestamps')
    if manifest.get('audio_sha256') != sha or alignment.get('audio_sha256') != sha:
        raise VoiceError('Alignment belongs to a different audio version')
    script = read(inside(workspace, str(Path(args.bundle) / 'script.json')))
    if manifest.get('script_sha256') != script.get('script_sha256'):
        raise VoiceError('Audio and script versions differ')
    context, _ = bound_input(inside(workspace, args.context))
    provenance = script.get('workbench', {})
    keys = ('artifact_id', 'artifact_version') if workbench_artifact_binding(context) else ('candidate_id', 'candidate_sha256')
    if any(not context.get(key) or provenance.get(key) != context[key] for key in ('task_id', 'source_sha256', *keys)):
        raise VoiceError('Audio was not generated from this bound workbench narration')
    captions = read(inside(workspace, str(Path(args.bundle) / 'captions.json')))
    events = read(inside(workspace, str(Path(args.bundle) / 'cue-events.json')))
    if any(data.get('audio_sha256') != sha for data in (captions, events)):
        raise VoiceError('Caption or cue version differs from audio')
    plan = read(inside(workspace, args.plan))
    fps = plan.get('fps')
    if type(fps) is not int or not 1 <= fps <= 60 or not plan.get('shots'):
        raise VoiceError('Motion plan needs shots and a valid fps')
    lengths = [shot['seconds'] for shot in plan['shots']]
    if any(not isinstance(n, (float, int)) or not math.isfinite(n) or n <= 0 or abs(n * fps - round(n * fps)) > .001 for n in lengths):
        raise VoiceError('Shot durations must be positive and frame-aligned')
    duration = audio_info(audio)['duration']
    total = sum(lengths)
    if total < duration - .001 or total - duration > 1 / fps + .001:
        raise VoiceError('Retime the shots to the actual audio first; adapter never scales animation or speech')
    last = 0
    for caption in captions['captions']:
        start, end = caption['start'], caption['end']
        if not all(isinstance(n, (int, float)) and math.isfinite(n) for n in (start, end)) or not last <= start < end <= duration + .001:
            raise VoiceError('Invalid or overlapping real-audio captions')
        last = end
    offset = 0
    for shot in plan['shots']:
        end = offset + shot['seconds']
        shot['captions'] = [[round(max(c['start'], offset) - offset, 6),
                             round(min(c['end'], end) - offset, 6), c['text']]
                            for c in captions['captions'] if c['end'] > offset and c['start'] < end]
        offset = end
    plan['audio'] = audio.relative_to(workspace).as_posix()
    plan['voice_sync'] = {'schema_version': 1, 'audio_sha256': sha,
        'script_sha256': manifest['script_sha256'],
        'method': alignment.get('method'), 'granularity': alignment.get('granularity'),
        'events': events['events'], 'reviewed': False}
    plan['voice_sync'].update({key: context[key] for key in (*keys, 'source_sha256')})
    output = workspace / args.out
    if Path(args.out).is_absolute() or '..' in Path(args.out).parts or output.exists():
        raise VoiceError('Choose a new workspace-relative output filename')
    # Parent may be absent, but an existing symlink must never escape the task.
    if not output.parent.resolve().is_relative_to(workspace):
        raise VoiceError('Output escapes workspace')
    dump(output, plan)
    return {'plan': args.out, 'duration': duration, 'audio_sha256': sha, 'status': 'needs_review'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('revise')
    p.add_argument('--context', required=True)
    p.add_argument('--excerpt', action='store_true')
    p = sub.add_parser('prepare')
    p.add_argument('--context', required=True)
    p.add_argument('--out', required=True)
    p.add_argument('--voice', '--narrator', dest='narrator', metavar='VOICE',
                   default=DEFAULT_WORKBENCH_VOICE)
    p.add_argument('--character', help=argparse.SUPPRESS)
    p = sub.add_parser('reuse')
    for name in ('context', 'audio', 'timestamps', 'out'):
        p.add_argument('--' + name, required=True)
    p = sub.add_parser('bind-motion')
    for name in ('workspace', 'context', 'bundle', 'plan', 'out'):
        p.add_argument('--' + name, required=True)
    args = parser.parse_args()
    return {'revise': revise, 'prepare': prepare_workbench, 'reuse': reuse, 'bind-motion': bind_motion}[args.command](args)


if __name__ == '__main__':
    try:
        print(json.dumps({'ok': True, 'data': main()}, ensure_ascii=False, indent=2))
    except (VoiceError, OSError, KeyError, ValueError, wave.Error) as exc:
        print(json.dumps({'ok': False, 'error': str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
