#!/usr/bin/env python3
"""Versioned narration and real-audio adapters for MXStudio."""
import argparse
import json
import math
from pathlib import Path
import sys
from types import SimpleNamespace

from voice_sync import prepare, read, dump
from timing import VoiceError, file_hash, audio_info, identifier, workbench_artifact_binding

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
    p = sub.add_parser('prepare')
    p.add_argument('--context', required=True)
    p.add_argument('--out', required=True)
    p.add_argument('--voice', '--narrator', dest='narrator', metavar='VOICE',
                   default=DEFAULT_WORKBENCH_VOICE)
    p.add_argument('--character', help=argparse.SUPPRESS)
    p = sub.add_parser('bind-motion')
    for name in ('workspace', 'context', 'bundle', 'plan', 'out'):
        p.add_argument('--' + name, required=True)
    args = parser.parse_args()
    return {'prepare': prepare_workbench, 'bind-motion': bind_motion}[args.command](args)


if __name__ == '__main__':
    try:
        print(json.dumps({'ok': True, 'data': main()}, ensure_ascii=False, indent=2))
    except (VoiceError, OSError, KeyError, ValueError) as exc:
        print(json.dumps({'ok': False, 'error': str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
