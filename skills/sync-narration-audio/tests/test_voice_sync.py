"""Offline engineering tests: tones and fixed timestamps, NOT TTS or voice quality tests."""
import array
import contextlib
import copy
import io
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
import timing
import voice_sync as cli


def tone(path, seconds, amplitude=2400):
    samples = array.array('h', (round(amplitude * math.sin(i * 2 * math.pi * 220 / 48000))
                               for i in range(round(seconds * 48000))))
    if sys.byteorder != 'little':
        samples.byteswap()
    with wave.open(str(path), 'wb') as w:
        w.setparams((1, 2, 48000, 0, 'NONE', 'not compressed'))
        w.writeframes(samples.tobytes())


def request():
    lines = [
        {'line_id': 'a', 'speaker': 'narrator', 'display_text': '先看输入。', 'spoken_text': '先看输入。'},
        {'line_id': 'b', 'speaker': 'xixi', 'display_text': '再看结果。', 'spoken_text': '再看结果。'}]
    return {'schema_version': 1, 'script_id': 'fixture', 'revision': '1', 'confirmed': True,
            'lines': lines, 'script_sha256': timing.digest(lines),
            'voices': {'narrator': 'serena', 'xixi': 'vivian'},
            'cues': [{'cue_id': 'result', 'line_id': 'b', 'match': '结果', 'edge': 'end'}]}


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='voice-sync-test-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.segments = {}
        for key, duration in [('a', 1), ('b', 2)]:
            self.segments[key] = self.root / (key + '.wav')
            tone(self.segments[key], duration)
        self.alignment = {'schema_version': 1, 'method': 'fixed-test-timestamps', 'lines': [
            {'line_id': 'a', 'audio_sha256': timing.file_hash(self.segments['a']), 'words': [
                {'text': '先看', 'start': .1, 'end': .35}, {'text': '输入', 'start': .45, 'end': .8}]},
            {'line_id': 'b', 'audio_sha256': timing.file_hash(self.segments['b']), 'words': [
                {'text': '再看', 'start': .2, 'end': .55}, {'text': '结果', 'start': .9, 'end': 1.6}]}]}

    def test_real_sample_offsets_and_cue_land_on_end(self):
        out = self.root / 'bundle'
        result = timing.deliver(request(), self.segments, self.alignment, out)
        self.assertAlmostEqual(result['duration'], 3.2)
        self.assertAlmostEqual(timing.audio_info(out / 'voice.wav')['duration'], 3.2)
        event = cli.read(out / 'cue-events.json')['events'][0]
        self.assertAlmostEqual(event['time'], 2.8)  # 1s block + .2s gap + 1.6s local end.
        caps = cli.read(out / 'captions.json')['captions']
        self.assertAlmostEqual(caps[1]['start'], 1.4)
        self.assertEqual(''.join(c['text'] for c in caps), '先看输入。再看结果。')

    def test_audio_only_never_fabricates_subtitles(self):
        out = self.root / 'audio-only'
        result = timing.deliver(request(), self.segments, None, out)
        self.assertEqual(result['status'], 'needs_alignment')
        self.assertFalse((out / 'captions.srt').exists())
        self.assertEqual(cli.read(out / 'cue-events.json')['events'], [])

    def test_changed_audio_invalidates_old_alignment(self):
        tone(self.segments['a'], 1, amplitude=3400)
        with self.assertRaisesRegex(timing.VoiceError, 'different audio'):
            timing.deliver(request(), self.segments, self.alignment, self.root / 'invalid')

    def test_changed_script_requires_new_confirmation_hash(self):
        r = request()
        r['lines'][0]['spoken_text'] = '这句话改了。'
        with self.assertRaisesRegex(timing.VoiceError, 'changed after confirmation'):
            timing.validate_request(r)
        r = request()
        r['confirmed'] = False
        with self.assertRaisesRegex(timing.VoiceError, 'confirmed'):
            timing.validate_request(r)

    def test_missing_words_nonfinite_times_and_overlaps_rejected(self):
        for words in ([{'text': '先看', 'start': .1, 'end': .3}],
                      [{'text': '先看输入', 'start': float('nan'), 'end': .8}],
                      [{'text': '先看', 'start': .1, 'end': .6}, {'text': '输入', 'start': .5, 'end': .8}]):
            with self.assertRaises(timing.VoiceError):
                timing.validate_words('先看输入。', words, 1)

    def test_repeated_keyword_needs_occurrence(self):
        words = timing.validate_words('我爱我', [
            {'text': '我', 'start': 0, 'end': .2}, {'text': '爱', 'start': .3, 'end': .5},
            {'text': '我', 'start': .6, 'end': .8}], 1)
        with self.assertRaisesRegex(timing.VoiceError, 'ambiguous'):
            timing.match_time('我爱我', words, '我')
        self.assertEqual(timing.match_time('我爱我', words, '我', 2), (.6, .8))

    def test_caption_splitting_keeps_punctuation_and_actual_boundaries(self):
        words = timing.validate_words('先看输入，再看结果。', [
            {'text': '先看', 'start': 0, 'end': .2}, {'text': '输入', 'start': .3, 'end': .5},
            {'text': '再看', 'start': .7, 'end': .9}, {'text': '结果', 'start': 1, 'end': 1.2}], 2)
        line = {'display_text': '先看输入，再看结果。', 'spoken_text': '先看输入，再看结果。'}
        caps = timing.make_captions(line, words, 6)
        self.assertEqual([x['text'] for x in caps], ['先看输入，', '再看结果。'])
        self.assertEqual([(x['start'], x['end']) for x in caps], [(0, .5), (.7, 1.2)])

    def test_reading_mapping_is_explicit(self):
        words = timing.validate_words('读取句首符', [{'text': '读取', 'start': .1, 'end': .4},
                                               {'text': '句首符', 'start': .5, 'end': .9}], 1)
        line = {'display_text': '读取 BOS', 'spoken_text': '读取句首符'}
        with self.assertRaisesRegex(timing.VoiceError, 'caption_spans'):
            timing.make_captions(line, words)
        line['caption_spans'] = [{'text': '读取 BOS', 'spoken_match': '读取句首符'}]
        self.assertEqual(timing.make_captions(line, words)[0]['end'], .9)

    @unittest.skipUnless(shutil.which('ffmpeg'), 'FFmpeg unavailable')
    def test_atempo_changes_real_duration_before_alignment(self):
        output = self.root / 'faster.wav'
        cli.normalize(self.segments['b'], output, 1.25)
        self.assertTrue(1.5 < timing.audio_info(output)['duration'] < 1.7)

    def test_register_two_and_more_user_voices_without_preset_changes(self):
        sample = self.root / 'reference.wav'
        tone(sample, 3.5)
        transcript = self.root / 'reference.txt'
        transcript.write_text('测试参考文字，不是真人样本。', encoding='utf-8')
        with patch.dict(os.environ, {'VOICE_SYNC_DATA_DIR': str(self.root / 'private')}):
            for index in range(3):
                args = type('Args', (), dict(voice_id=f'custom-{index}', name='测试样本', audio=str(sample),
                                            transcript=str(transcript), align_python=None, device='cpu'))()
                result = cli.register(args)
                self.assertEqual(result['status'], 'ready_for_audition')
            self.assertEqual(len(list((cli.data_home() / 'voices').glob('*/profile.json'))), 3)
            self.assertEqual(len(cli.CATALOG['voices']), 5)
            self.assertEqual(cli.profile('custom-1')['reference_text'], transcript.read_text())
            with self.assertRaisesRegex(timing.VoiceError, 'exists'):
                cli.register(args)

    def test_existing_model_cache_is_reused_without_runtime_or_network(self):
        hub = self.root / 'hub'
        revision = 'a' * 40
        model = hub / 'models--mlx-community--Qwen3-TTS-12Hz-0.6B-CustomVoice-bf16'
        snapshot = model / 'snapshots' / revision
        snapshot.mkdir(parents=True)
        (snapshot / 'config.json').write_text('{}')
        (snapshot / 'model.safetensors').write_bytes(b'test-fixture-only')
        with patch.dict(os.environ, {'HF_HUB_CACHE': str(hub),
                                     'VOICE_SYNC_DATA_DIR': str(self.root / 'new-app-cache')}), \
                patch.object(sys, 'argv', ['voice_sync.py', 'download', '--model', 'mlx-preset']), \
                patch.object(cli, 'worker', side_effect=AssertionError('Unexpected network worker')):
            result = cli.main()
            self.assertTrue(result['reused_local_cache'])
            self.assertEqual(result['revision'], revision)
            self.assertEqual(cli.receipt('mlx-preset')['path'], str(snapshot))

    def test_directory_traversal_voice_id_is_rejected(self):
        with self.assertRaises(timing.VoiceError):
            timing.identifier('../outside')

    def test_voice_profile_rejects_changed_reference(self):
        sample = self.root / 'reference.wav'
        tone(sample, 3.5)
        transcript = self.root / 'reference.txt'
        transcript.write_text('测试。', encoding='utf-8')
        with patch.dict(os.environ, {'VOICE_SYNC_DATA_DIR': str(self.root / 'private')}):
            args = type('Args', (), dict(voice_id='custom', name='测试', audio=str(sample), transcript=str(transcript)))()
            cli.register(args)
            voice = cli.profile('custom')
            tone(Path(voice['reference_audio']), 3.5, amplitude=4000)
            with self.assertRaisesRegex(timing.VoiceError, 'reference changed'):
                cli.profile('custom')

    def test_preparing_a_file_preserves_roles_and_stable_ids(self):
        source = self.root / 'script.md'
        source.write_text('# 标题\n\n旁白：先看输入。\n\n曦曦：再看结果。', encoding='utf-8')
        args = type('Args', (), dict(source=str(source), out=str(self.root / 'r1.json'), script_id='fixture',
                                    revision='1', confirmed=True, narrator='serena', character='vivian'))()
        cli.prepare(args)
        r1 = cli.read(args.out)
        source.write_text('新的一段。\n\n旁白：先看输入。\n\n曦曦：再看结果。', encoding='utf-8')
        args.out = str(self.root / 'r2.json')
        cli.prepare(args)
        r2 = cli.read(args.out)
        self.assertEqual(r1['lines'][1]['speaker'], 'xixi')
        self.assertEqual([x['line_id'] for x in r1['lines']], [x['line_id'] for x in r2['lines'][1:]])

    def test_markdown_headings_do_not_discard_following_narration(self):
        cases = [
            ('# 开场\n旁白：先看输入是怎么进来的。\n\n接着看结果。',
             [('narrator', '先看输入是怎么进来的。'), ('narrator', '接着看结果。')]),
            ('\ufeff# 开场\r\n旁白：先看输入。\r\n## 提醒\r\n曦曦：再看结果。',
             [('narrator', '先看输入。'), ('xixi', '再看结果。')]),
            ('###\n#hashtag不是标题。\n\n旁白：保留正文里的 # 符号。',
             [('narrator', '#hashtag不是标题。'), ('narrator', '保留正文里的 # 符号。')]),
        ]
        for index, (content, expected) in enumerate(cases):
            with self.subTest(index=index):
                source = self.root / f'heading-{index}.md'
                source.write_text(content, encoding='utf-8')
                args = type('Args', (), dict(source=str(source), out=str(self.root / f'heading-{index}.json'),
                                            script_id='fixture', revision='1', confirmed=True,
                                            narrator='serena', character='vivian'))()
                cli.prepare(args)
                lines = cli.read(args.out)['lines']
                self.assertEqual([(line['speaker'], line['display_text']) for line in lines], expected)
                self.assertEqual([line['spoken_text'] for line in lines], [text for _, text in expected])

    def test_package_is_self_contained_and_excludes_personal_material(self):
        import zipfile
        output = self.root / 'skill.zip'
        r = subprocess.run([sys.executable, str(SCRIPTS / 'voice_sync.py'), 'package', '--out', str(output)],
                           capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        with zipfile.ZipFile(output) as archive:
            names = archive.namelist()
            self.assertIn(b'\nname: voice-sync\n', archive.read('voice-sync/SKILL.md'))
            self.assertIn('voice-sync/scripts/worker.py', names)
            self.assertIn('voice-sync/catalog.json', names)
            self.assertFalse(any('source-narration' in x or 'sample-script' in x or '/runs/' in x for x in names))
            self.assertEqual([x for x in names if x.endswith(('.wav', '.flac'))], ['voice-sync/assets/qinghe/reference.flac'])
            archive.extractall(self.root / 'isolated')
        r = subprocess.run([sys.executable, str(self.root / 'isolated/voice-sync/scripts/voice_sync.py'), 'voices'],
                           capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(len(json.loads(r.stdout)['data']['presets']), 5)


class OrchestrationTests(unittest.TestCase):
    def test_worker_exchanges_chinese_json_under_a_windows_code_page(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            scripts = root / 'scripts'
            scripts.mkdir()
            (scripts / 'worker.py').write_text(
                'import json, sys\n'
                'print(json.dumps({"ok": True, "data": json.load(sys.stdin)}, ensure_ascii=False))\n',
                encoding='utf-8')
            source = root / '课程资料.json'
            source.write_text('{"path":"中文目录/口播稿"}', encoding='utf-8-sig')
            with patch.object(cli, 'ROOT', root), patch.dict(os.environ, PYTHONIOENCODING='cp936'):
                self.assertEqual(cli.worker(sys.executable, cli.read(source)), {'path': '中文目录/口播稿'})

    """Fake model worker writes tones; test reuse, final offsets and delivery contracts only."""
    @unittest.skipUnless(shutil.which('ffmpeg'), 'FFmpeg unavailable')
    def test_local_rewrite_reuses_other_audio_and_realigns_global_clock(self):
        with tempfile.TemporaryDirectory(prefix='voice-sync-orchestration-') as directory:
            root = Path(directory)
            source = root / 'request.json'
            cli.dump(source, request())
            calls = []

            def fake_worker(python, job):
                if job['action'] == 'doctor':
                    return {'python': 'test', 'packages': {'fixture': '1'}}
                if job['action'] == 'tts':
                    calls.append([x['line_id'] for x in job['lines']])
                    result = []
                    for line in job['lines']:
                        audio = Path(job['output_dir']) / (line['line_id'] + '.wav')
                        tone(audio, 1)
                        result.append({'line_id': line['line_id'], 'audio': str(audio)})
                    return {'lines': result}
                if job['action'] == 'align':
                    return {'method': 'fixed-test-timestamps', 'lines': [
                        {'line_id': line['line_id'], 'words': [
                            {'text': line['spoken_text'], 'start': .1, 'end': .9}]}
                        for line in job['lines']]}
                raise AssertionError(job['action'])

            args = type('Args', (), dict(input=str(source), out=str(root / 'v1'), backend='torch',
                                        python=None, align_python=None, audio_only=False, device='cpu',
                                        align_device='cpu', reuse=None, rate=1, pause=.2, max_chars=22, mp3=False))()
            info = {'path': str(root), 'repo_id': 'test/model', 'revision': 'test-revision',
                    'config_sha256': 'fixture'}
            with patch.object(cli, 'runtime', return_value=sys.executable), \
                    patch.object(cli, 'receipt', return_value=info), \
                    patch.object(cli, 'worker', side_effect=fake_worker), \
                    contextlib.redirect_stderr(io.StringIO()):
                first = cli.render(args)
                self.assertEqual(first['reused_blocks'], 0)
                self.assertEqual(calls, [['a', 'b']])
                args.reuse, args.out, args.pause = str(root / 'v1'), str(root / 'v2'), .5
                second = cli.render(args)
                self.assertEqual(second['reused_blocks'], 2)
                self.assertEqual(calls, [['a', 'b']])
                self.assertAlmostEqual(cli.read(root / 'v2/cue-events.json')['events'][0]['time'], 2.4)
                r = request()
                r['lines'][0]['display_text'] = r['lines'][0]['spoken_text'] = '修改输入。'
                r['script_sha256'] = timing.digest(r['lines'])
                r['revision'] = '2'
                cli.dump(source, r)
                args.reuse, args.out = str(root / 'v2'), str(root / 'v3')
                third = cli.render(args)
                self.assertEqual(third['reused_blocks'], 1)
                self.assertEqual(calls[-1], ['a'])
                self.assertEqual(cli.read(root / 'v1/script.json')['revision'], '1')
                with self.assertRaisesRegex(timing.VoiceError, 'Output exists'):
                    cli.render(args)


if __name__ == '__main__':
    unittest.main()
