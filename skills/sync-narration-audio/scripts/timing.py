"""Audio-backed caption/cue delivery. Standard library; no proportional timestamps."""
import hashlib
import json
import math
from pathlib import Path
import re
import wave


class VoiceError(ValueError):
    pass


def digest(value):
    data = value if isinstance(value, bytes) else json.dumps(value, sort_keys=True, ensure_ascii=False).encode()
    return hashlib.sha256(data).hexdigest()


def file_hash(path):
    h = hashlib.sha256()
    with open(path, 'rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}', value):
        raise VoiceError('Identifiers must use 1–80 letters, digits, underscores or hyphens')
    return value


def workbench_artifact_binding(context):
    if not isinstance(context, dict):
        return False
    return (isinstance(context.get('artifact_id'), str) and bool(context['artifact_id'])
            and type(context.get('artifact_version')) is int and context['artifact_version'] > 0
            and bool(re.fullmatch(r'[a-f0-9]{64}', str(context.get('source_sha256')))))


def validate_request(request):
    workbench = request.get('workbench')
    bound = workbench_artifact_binding(workbench) and workbench['source_sha256'] == request.get('source_sha256')
    if request.get('schema_version') != 1 or not (request.get('confirmed') is True or bound):
        raise VoiceError('A confirmed script or a bound workbench artifact is required')
    identifier(request.get('script_id'))
    if not str(request.get('revision', '')).strip():
        raise VoiceError('Script revision is required')
    lines = request.get('lines')
    if not isinstance(lines, list) or not lines:
        raise VoiceError('No script lines')
    seen = set()
    for line in lines:
        line_id = identifier(line.get('line_id'))
        if line_id in seen:
            raise VoiceError('Duplicate line_id: ' + line_id)
        seen.add(line_id)
        for key in ('speaker', 'display_text', 'spoken_text'):
            if not isinstance(line.get(key), str) or not line[key].strip():
                raise VoiceError(line_id + ': missing ' + key)
        if line['speaker'] not in request.get('voices', {}):
            raise VoiceError('No voice selected for ' + line['speaker'])
    if request.get('script_sha256') != digest(lines):
        origin = 'confirmation' if request.get('confirmed') is True else 'binding'
        raise VoiceError('Script changed after ' + origin + '; prepare a new revision')
    cue_ids = set()
    for cue in request.get('cues', []):
        cid = identifier(cue.get('cue_id'))
        if cid in cue_ids or cue.get('line_id') not in seen:
            raise VoiceError('Duplicate cue or unknown source line: ' + cid)
        cue_ids.add(cid)
        if not cue.get('match') or cue.get('edge', 'end') not in ('start', 'end'):
            raise VoiceError('Cue needs match and edge=start/end')
    return request


def norm(text):
    return ''.join(c.casefold() for c in text if c.isalnum())


def audio_info(path):
    with wave.open(str(path), 'rb') as w:
        if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1, 2, 48000):
            raise VoiceError('Audio must be PCM16, mono, 48000 Hz: ' + str(path))
        if w.getnframes() <= 0:
            raise VoiceError('Empty audio')
        return {'duration': w.getnframes() / 48000, 'frames': w.getnframes()}


def validate_words(text, words, duration):
    normalized = norm(text)
    cursor = 0
    previous = 0.0
    mapped = []
    for word in words:
        token = norm(word.get('text', ''))
        start, end = word.get('start'), word.get('end')
        if not all(isinstance(x, (float, int)) and not isinstance(x, bool) and math.isfinite(x)
                   for x in (start, end)):
            raise VoiceError('Alignment contains invalid times')
        if start < previous - .001 or start < 0 or end <= start or end > duration + .001:
            raise VoiceError('Alignment is out of order or outside the real audio')
        previous = end
        if not token:
            continue
        if normalized[cursor:cursor + len(token)] != token:
            raise VoiceError('Alignment text differs from the known spoken text')
        mapped.append({**word, 'start': float(start), 'end': float(end),
                       'char_start': cursor, 'char_end': cursor + len(token)})
        cursor += len(token)
    if not mapped or cursor != len(normalized):
        raise VoiceError('Alignment does not cover all spoken text')
    return mapped


def match_time(text, words, match, occurrence=None):
    haystack, needle = norm(text), norm(match)
    if not needle:
        raise VoiceError('Empty spoken match')
    hits = [m.start() for m in re.finditer(re.escape(needle), haystack)]
    if not hits or (len(hits) > 1 and occurrence is None):
        raise VoiceError('Spoken match is absent or ambiguous; set occurrence explicitly: ' + match)
    occurrence = 1 if occurrence is None else occurrence
    if not isinstance(occurrence, int) or occurrence < 1 or occurrence > len(hits):
        raise VoiceError('Invalid spoken match occurrence')
    lo, hi = hits[occurrence - 1], hits[occurrence - 1] + len(needle)
    touched = [w for w in words if w['char_end'] > lo and w['char_start'] < hi]
    return touched[0]['start'], touched[-1]['end']


def make_captions(line, words, max_chars=22):
    display, spoken = line['display_text'], line['spoken_text']
    if display != spoken:
        spans = line.get('caption_spans')
        if not spans or ''.join(x.get('text', '') for x in spans) != display:
            raise VoiceError('Different display/spoken text needs caption_spans covering display_text')
        result = []
        previous = -1
        for span in spans:
            start, end = match_time(spoken, words, span['spoken_match'], span.get('occurrence'))
            if start < previous or len(span['text']) > max_chars:
                raise VoiceError('Caption spans overlap or exceed max_chars')
            previous = end
            result.append({'text': span['text'], 'start': start, 'end': end})
        return result
    # Map aligned normalized characters back to original text; preserve punctuation.
    positions = []
    for index, char in enumerate(spoken):
        if char.isalnum():
            positions.extend([index] * len(char.casefold()))
    result, group, group_start = [], [], 0
    for index, word in enumerate(words):
        end_index = positions[word['char_end']] if word['char_end'] < len(positions) else len(spoken)
        if len(spoken[group_start:end_index]) > max_chars and group:
            previous_word = group[-1]
            end = positions[previous_word['char_end']]
            result.append({'text': spoken[group_start:end], 'start': group[0]['start'],
                           'end': previous_word['end']})
            group, group_start = [], end
        if len(spoken[group_start:end_index]) > max_chars:
            raise VoiceError('One alignment token exceeds caption width; split source into shorter blocks')
        group.append(word)
        if index == len(words) - 1:
            result.append({'text': spoken[group_start:], 'start': group[0]['start'], 'end': word['end']})
    if ''.join(c['text'] for c in result) != display:
        raise VoiceError('Caption text coverage failed')
    return result


def srt_time(seconds):
    ms = round(seconds * 1000)
    hours, ms = divmod(ms, 3600000)
    minutes, ms = divmod(ms, 60000)
    sec, ms = divmod(ms, 1000)
    return f'{hours:02}:{minutes:02}:{sec:02},{ms:03}'


def deliver(request, segments, aligned, out, *, pause=.2, max_chars=22, provenance=None):
    """All segments are final normalized WAVs. Alignment is local to those exact files."""
    validate_request(request)
    if not math.isfinite(pause) or not 0 <= pause <= 3:
        raise VoiceError('Pause must be between 0 and 3 seconds')
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    line_rows, offset_frames = [], 0
    align_by_id = {x['line_id']: x for x in aligned.get('lines', [])} if aligned else {}
    if aligned and (len(align_by_id) != len(aligned.get('lines', [])) or set(align_by_id) != {x['line_id'] for x in request['lines']}):
        raise VoiceError('Alignment must contain each source line exactly once')
    captions, events, aligned_rows = [], [], []
    with wave.open(str(out / 'voice.wav'), 'wb') as master:
        master.setnchannels(1)
        master.setsampwidth(2)
        master.setframerate(48000)
        for index, line in enumerate(request['lines']):
            path = Path(segments[line['line_id']])
            info, sha = audio_info(path), file_hash(path)
            start = offset_frames / 48000
            row = {**line, 'audio_file': f"segments/{line['line_id']}.wav", 'audio_sha256': sha,
                   'start': start, 'end': start + info['duration'], 'duration': info['duration']}
            with wave.open(str(path), 'rb') as w:
                while block := w.readframes(48000):
                    master.writeframesraw(block)
            offset_frames += info['frames']
            if index < len(request['lines']) - 1:
                pad = round(pause * 48000)
                master.writeframesraw(b'\0\0' * pad)
                offset_frames += pad
            line_rows.append(row)
            if not aligned:
                continue
            a = align_by_id[line['line_id']]
            if a.get('audio_sha256') != sha:
                raise VoiceError('Alignment belongs to different audio: ' + line['line_id'])
            words = validate_words(line['spoken_text'], a['words'], info['duration'])
            aligned_rows.append({'line_id': line['line_id'], 'audio_sha256': sha,
                                 'spoken_text': line['spoken_text'],
                                 'words': [{k: v + start if k in ('start', 'end') else v
                                            for k, v in w.items()} for w in words]})
            for cap in make_captions(line, words, max_chars):
                captions.append({**cap, 'line_id': line['line_id'], 'speaker': line['speaker'],
                                 'start': cap['start'] + start, 'end': cap['end'] + start})
            for cue in (c for c in request.get('cues', []) if c['line_id'] == line['line_id']):
                a0, a1 = match_time(line['spoken_text'], words, cue['match'], cue.get('occurrence'))
                events.append({**cue, 'time': start + (a0 if cue.get('edge', 'end') == 'start' else a1),
                               'audio_sha256': sha})
    duration = offset_frames / 48000
    audio_sha = file_hash(out / 'voice.wav')
    dump = lambda name, value: (out / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    dump('script.json', request)
    dump('segments.json', {'schema_version': 1, 'lines': line_rows})
    dump('alignment.json', {'schema_version': 1, 'status': 'aligned_needs_review' if aligned else 'needs_alignment',
                            'audio_sha256': audio_sha, 'method': aligned.get('method') if aligned else None,
                            'granularity': aligned.get('granularity', 'token') if aligned else None,
                            'lines': aligned_rows})
    dump('captions.json', {'schema_version': 1, 'audio_sha256': audio_sha, 'captions': captions})
    dump('cue-events.json', {'schema_version': 1, 'audio_sha256': audio_sha, 'events': events,
                             'status': 'ready_for_review' if aligned else 'needs_alignment'})
    if aligned:
        (out / 'captions.srt').write_text('\n'.join(f"{i}\n{srt_time(c['start'])} --> {srt_time(c['end'])}\n{c['text']}\n" for i, c in enumerate(captions, 1)), encoding='utf-8')
    dump('manifest.json', {'schema_version': 1, 'status': 'aligned_needs_review' if aligned else 'needs_alignment',
                           'script_id': request['script_id'], 'script_revision': request['revision'],
                           'script_sha256': request['script_sha256'], 'audio_sha256': audio_sha,
                           'duration': duration, 'voices': request['voices'],
                           'provenance': provenance or {}, 'reviewed': False,
                           'files': ['voice.wav', 'script.json', 'segments.json', 'alignment.json', 'captions.json', 'cue-events.json'] + (['captions.srt'] if aligned else [])})
    return {'duration': duration, 'audio_sha256': audio_sha, 'status': 'aligned_needs_review' if aligned else 'needs_alignment'}
