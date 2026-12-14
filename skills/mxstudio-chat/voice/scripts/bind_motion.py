#!/usr/bin/env python3
"""Bind a confirmed voice bundle to an MXStudio v2 Motion plan in a Chat workspace."""
import argparse
from itertools import groupby
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import wave

from timing import VoiceError, audio_info, file_hash, match_time, validate_request, validate_words
from voice_sync import read


def workspace_path(workspace, value):
    relative = Path(value)
    if relative.is_absolute() or not relative.parts or '..' in relative.parts:
        raise VoiceError('请使用本次任务工作区的相对路径')
    current = workspace
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise VoiceError('工作区路径不接受符号链接：' + str(value))
    return current


def check_timeline(request, alignment, captions, events, duration):
    lines = request['lines']
    ids = [line['line_id'] for line in lines]
    if [row['line_id'] for row in alignment['lines']] != ids:
        raise VoiceError('对齐记录未逐句覆盖确认稿')
    groups = [(key, list(rows)) for key, rows in groupby(captions, key=lambda row: row['line_id'])]
    if [key for key, _ in groups] != ids:
        raise VoiceError('字幕缺句、重复或顺序与确认稿不一致')

    aligned_words = {}
    previous_end = 0
    for line, aligned, (_, rows) in zip(lines, alignment['lines'], groups):
        if aligned['spoken_text'] != line['spoken_text']:
            raise VoiceError('对齐文本与确认口播不一致')
        words = validate_words(line['spoken_text'], aligned['words'], duration)
        aligned_words[line['line_id']] = (line['spoken_text'], words, aligned['audio_sha256'])
        if ''.join(row['text'] for row in rows) != line['display_text']:
            raise VoiceError('字幕未完整覆盖确认稿的显示文字：' + line['line_id'])
        for row in rows:
            start, end = row['start'], row['end']
            if (row['speaker'] != line['speaker'] or not row['text'].strip()
                    or not all(type(n) in (int, float) and math.isfinite(n) for n in (start, end))
                    or not previous_end <= start < end <= duration + .001
                    or start < words[0]['start'] - .001 or end > words[-1]['end'] + .001):
                raise VoiceError('字幕角色或时间与实际对齐段落不符：' + line['line_id'])
            previous_end = end

    confirmed = {cue['cue_id']: cue for cue in request.get('cues', [])}
    if len(events) != len(confirmed) or {event['cue_id'] for event in events} != set(confirmed):
        raise VoiceError('动作列表与确认稿不一致，请检查遗漏或重复的 cue_id')
    for event in events:
        cue = confirmed[event['cue_id']]
        if (any(event.get(key) != value for key, value in cue.items())
                or event.get('edge', 'end') != cue.get('edge', 'end')
                or event.get('occurrence') != cue.get('occurrence')):
            raise VoiceError('动作与确认稿的匹配条件不一致：' + cue['cue_id'])
        text, words, segment_hash = aligned_words[cue['line_id']]
        start, end = match_time(text, words, cue['match'], cue.get('occurrence'))
        expected = start if cue.get('edge', 'end') == 'start' else end
        if (event['audio_sha256'] != segment_hash or type(event['time']) not in (int, float)
                or not math.isclose(event['time'], expected, rel_tol=0, abs_tol=.001)):
            raise VoiceError('动作时间或音轨与实际对齐结果不一致：' + cue['cue_id'])


def bind_motion(workspace, request_file, bundle_dir, plan_file, output_file):
    workspace = Path(workspace).resolve(strict=True)
    request = validate_request(read(workspace_path(workspace, request_file)))
    plan = read(workspace_path(workspace, plan_file))
    output = workspace_path(workspace, output_file)
    if output.exists():
        raise VoiceError('目标已存在，请使用另一个工程版本文件名')
    bundle = Path(bundle_dir)
    audio = workspace_path(workspace, bundle / 'voice.wav')
    manifest, alignment, captions, cues, script = [
        read(workspace_path(workspace, bundle / name)) for name in
        ('manifest.json', 'alignment.json', 'captions.json', 'cue-events.json', 'script.json')
    ]
    if any(meta.get('status') != 'aligned_needs_review' for meta in (manifest, alignment)):
        raise VoiceError('音频尚未对齐，无法绑定临时字幕')
    if request != script or manifest.get('script_sha256') != request['script_sha256']:
        raise VoiceError('音频版本与当前确认稿不一致')
    sha = file_hash(audio)
    if any(meta.get('audio_sha256') != sha for meta in (manifest, alignment, captions, cues)):
        raise VoiceError('字幕、对齐或动作时间来自不同音轨')

    fps = plan.get('fps')
    if plan.get('schema_version') != 2 or plan.get('engine') != 'mx-studio' or type(fps) is not int or not 1 <= fps <= 60:
        raise VoiceError('请提供有效的 MXStudio v2 场景清单和帧率')
    lengths = [shot['seconds'] for shot in plan['shots']]
    if not lengths or any(type(s) not in (int, float) or not math.isfinite(s) or s <= 0
                          or abs(s * fps - round(s * fps)) > .001 for s in lengths):
        raise VoiceError('镜头时长须是正数并对齐帧边界')
    duration = audio_info(audio)['duration']
    if not duration - .001 <= sum(lengths) <= duration + 1 / fps + .001:
        raise VoiceError('请先把镜头总时长对齐到实际音轨，最多留一帧余量')
    check_timeline(request, alignment, captions['captions'], cues['events'], duration)

    offset = 0
    for shot, length in zip(plan['shots'], lengths):
        end = offset + length
        shot['captions'] = []
        for row in captions['captions']:
            start = round(max(row['start'], offset) - offset, 6)
            stop = round(min(row['end'], end) - offset, 6)
            if start < stop:
                shot['captions'].append([start, stop, row['text']])
        offset = end
    plan['audio'] = audio.relative_to(workspace).as_posix()
    plan['voice_sync'] = {'schema_version': 1, 'audio_sha256': sha,
                          'script_sha256': request['script_sha256'],
                          'method': alignment.get('method'), 'granularity': alignment.get('granularity'),
                          'events': cues['events'], 'reviewed': False}
    output.parent.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', dir=output.parent, encoding='utf-8', delete=False) as stream:
            temp = Path(stream.name)
            json.dump(plan, stream, indent=2, ensure_ascii=False)
            stream.write('\n')
        os.link(temp, output)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)
    return {'plan': str(output.relative_to(workspace)), 'duration': duration,
            'audio_sha256': sha, 'status': 'needs_review'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workspace', default='.')
    for name in ('request', 'bundle', 'plan', 'out'):
        parser.add_argument('--' + name, required=True)
    args = parser.parse_args()
    try:
        data = bind_motion(args.workspace, args.request, args.bundle, args.plan, args.out)
        print(json.dumps({'ok': True, 'data': data}, ensure_ascii=False))
    except (OSError, ValueError, TypeError, KeyError, EOFError, wave.Error) as err:
        print(json.dumps({'ok': False, 'error': str(err)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)


if __name__ == '__main__':
    main()
