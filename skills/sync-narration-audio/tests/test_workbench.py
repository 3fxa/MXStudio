"""Offline fixtures validate version binding; these are not model quality tests."""
import json
import math
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import voice_sync as cli
import workbench
from timing import VoiceError, deliver, file_hash
from test_voice_sync import tone


class WorkbenchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        source = self.root / 'narration.md'
        source.write_text('旁白：先看输入。\n\n曦曦：再看结果。\n', encoding='utf-8')
        self.context = {'schema_version': 1, 'confirmed': True, 'task_id': 'fixture',
            'run_id': 'r1', 'revision': 2, 'candidate_id': 'c1', 'candidate_sha256': 'a' * 64,
            'script_file': 'narration.md', 'source_sha256': file_hash(source)}
        cli.dump(self.root / 'context.json', self.context)
        args = SimpleNamespace(context=self.root / 'context.json', out=self.root / 'request.json',
                               narrator=workbench.DEFAULT_WORKBENCH_VOICE, character=None)
        workbench.prepare_workbench(args)
        self.request = cli.read(args.out)
        segments, rows = {}, []
        for i, line in enumerate(self.request['lines']):
            audio = self.root / (line['line_id'] + '.wav')
            tone(audio, i + 1)
            segments[line['line_id']] = audio
            rows.append({'line_id': line['line_id'], 'audio_sha256': file_hash(audio),
                         'words': [{'text': line['spoken_text'], 'start': .1, 'end': i + .9}]})
        self.segments = segments
        self.timing = {'method': 'fixture', 'granularity': 'phrase', 'lines': rows}
        deliver(self.request, self.segments, self.timing, self.root / 'bundle')
        self.plan = {'fps': 60, 'width': 1080, 'height': 1920,
            'shots': [{'name': 'a', 'seconds': 1.6, 'layers': []}, {'name': 'b', 'seconds': 1.6, 'layers': []}]}
        cli.dump(self.root / 'plan.json', self.plan)
        self.args = SimpleNamespace(workspace=self.root, bundle='bundle', plan='plan.json',
                                    context='context.json', out='bound.json')

    def test_bind_actual_audio_subtitles_and_source_version(self):
        workbench.bind_motion(self.args)
        plan = cli.read(self.root / 'bound.json')
        self.assertEqual(plan['audio'], 'bundle/voice.wav')
        self.assertEqual(plan['voice_sync']['candidate_id'], 'c1')
        self.assertEqual(plan['voice_sync']['granularity'], 'phrase')
        self.assertEqual(plan['shots'][0]['captions'][0][2], '先看输入。')
        self.assertAlmostEqual(plan['shots'][1]['captions'][0][0], 0)
        self.assertAlmostEqual(plan['shots'][1]['captions'][0][1], 1.5)
        self.assertEqual(self.request['voices'], {'narrator': 'qinghe', 'xixi': 'qinghe'})
        self.assertEqual([line['speaker'] for line in self.request['lines']], ['narrator', 'xixi'])

    def test_changed_snapshot_is_rejected(self):
        (self.root / 'narration.md').write_text('改过的稿件', encoding='utf-8')
        with self.assertRaisesRegex(VoiceError, 'hash differs'):
            workbench.bind_motion(self.args)

    def test_video_edits_and_excerpts_bind_separate_versions(self):
        voice = self.root / 'voice-input/r1'
        voice.mkdir(parents=True)
        (voice / 'narration.md').write_bytes((self.root / 'narration.md').read_bytes())
        self.context.update(revision_target={'artifact_id': 'full', 'version': 3},
                            excerpt_target={'artifact_id': 'part', 'version': 1})
        cli.dump(voice / 'context.json', self.context)
        folder = self.root / 'motion/r1'
        folder.mkdir(parents=True)
        draft = folder / 'narration.md'
        draft.write_text('第一句。第二句。第三句。', encoding='utf-8')
        args = SimpleNamespace(context=voice / 'context.json', excerpt=False)
        output = self.root / workbench.revise(args)['context']
        revised, source = workbench.bound_input(output)
        self.assertEqual(source, draft.resolve())
        self.assertEqual(revised['artifact_id'], 'full')
        self.assertEqual(revised['artifact_version'], 3)
        self.assertFalse(revised['confirmed'])
        self.assertNotIn('candidate_id', revised)
        args.excerpt = True
        excerpt = folder / 'excerpt.md'
        excerpt.write_text('其他台词。\n\n第二句。\n\n第三句。', encoding='utf-8')
        with self.assertRaisesRegex(VoiceError, '三段原文'):
            workbench.revise(args)
        excerpt.write_text('第一句。\n\n第二句。\n\n第三句。', encoding='utf-8')
        workbench.revise(args)
        selected, source = workbench.bound_input(output)
        self.assertEqual(selected['artifact_id'], 'part')
        self.assertEqual(selected['artifact_version'], 1)
        self.assertEqual(source, excerpt.resolve())
        self.assertEqual(cli.read(args.context), self.context)
        excerpt.write_text('替换内容', encoding='utf-8')
        with self.assertRaisesRegex(VoiceError, 'hash differs'):
            workbench.bound_input(output)

    def test_reuse_matches_exact_measured_phrases_and_audio(self):
        folder = self.root / 'bundle'
        args = SimpleNamespace(context=self.root / 'context.json', audio=folder / 'voice.wav',
                               timestamps=folder / 'captions.json', out=self.root / 'reused')
        result = workbench.reuse(args)
        self.assertEqual(result['granularity'], 'phrase')
        self.assertEqual(result['audio_sha256'], file_hash(args.audio))
        self.assertEqual(cli.read(args.out / 'script.json')['voices']['narrator'], 'existing')
        self.assertEqual(cli.read(args.out / 'captions.json')['captions'],
                         cli.read(args.timestamps)['captions'])
        args.out = self.root / 'second'
        cues = cli.read(args.timestamps)
        cues['audio_sha256'] = 'f' * 64
        cli.dump(args.timestamps, cues)
        with self.assertRaisesRegex(VoiceError, '不属于'):
            workbench.reuse(args)
        cues['captions'][1]['text'] = '内容已经变化'
        cli.dump(args.timestamps, cues['captions'])
        with self.assertRaisesRegex(VoiceError, '台词不符'):
            workbench.reuse(args)
        self.assertFalse(args.out.exists())

    def test_three_disjoint_phrases_are_spliced_in_the_recorded_order(self):
        audio = self.root / 'voice.wav'
        tone(audio, 5)
        text = ['第一句', '略去', '第三句', '再次略去', '第五句']
        cues = [{'text': t, 'start': i + .1, 'end': i + .9} for i, t in enumerate(text)]
        cli.dump(self.root / 'times.json', cues)
        source = self.root / 'excerpt.md'
        source.write_text('第一句。\n\n第三句。\n\n第五句。', encoding='utf-8')
        self.context.update(script_file=source.name, source_sha256=file_hash(source),
                            confirmed=False, artifact_id='excerpt', artifact_version=2)
        cli.dump(self.root / 'context.json', self.context)
        args = SimpleNamespace(context=self.root / 'context.json', audio=audio,
                               timestamps=self.root / 'times.json', out=self.root / 'three')
        result = workbench.reuse(args)
        self.assertEqual(result['duration'], 3)
        captions = cli.read(args.out / 'captions.json')['captions']
        self.assertEqual([c['text'] for c in captions], [s + '。' for s in text[::2]])
        for i, c in enumerate(captions):
            self.assertAlmostEqual(c['start'], i + .1)
            self.assertAlmostEqual(c['end'], i + .9)
        args.out = self.root / 'changed'
        cues[0]['end'] = 1.7
        cli.dump(args.timestamps, cues)
        with self.assertRaisesRegex(VoiceError, '重叠'):
            workbench.reuse(args)

    def test_prepare_rejects_a_second_voice(self):
        args = SimpleNamespace(context=self.root / 'context.json', out=self.root / 'split.json',
                               narrator='qinghe', character='vivian')
        with self.assertRaisesRegex(VoiceError, '只使用一个音色'):
            workbench.prepare_workbench(args)
        self.assertFalse(args.out.exists())

    def test_other_approved_candidate_is_rejected(self):
        self.context['candidate_id'] = 'c2'
        cli.dump(self.root / 'context.json', self.context)
        with self.assertRaisesRegex(VoiceError, 'this bound'):
            workbench.bind_motion(self.args)

    def test_imported_version_binds_without_an_approval(self):
        del self.context['candidate_id'], self.context['candidate_sha256']
        self.context.update(confirmed=False, artifact_id='narration-fixture', artifact_version=1)
        cli.dump(self.root / 'context.json', self.context)
        args = SimpleNamespace(context=self.root / self.args.context, out=self.root / 'imported-request.json',
                               narrator=workbench.DEFAULT_WORKBENCH_VOICE, character=None)
        workbench.prepare_workbench(args)
        request = cli.read(args.out)
        self.assertFalse(request['confirmed'])
        self.assertNotIn('candidate_id', request['workbench'])
        deliver(request, self.segments, self.timing, self.root / 'imported')
        self.args.bundle = 'imported'
        workbench.bind_motion(self.args)
        sync = cli.read(self.root / 'bound.json')['voice_sync']
        self.assertEqual(sync['artifact_id'], self.context['artifact_id'])
        self.assertEqual(sync['artifact_version'], 1)
        self.assertEqual(sync['source_sha256'], self.context['source_sha256'])
        self.context['artifact_version'] = 2
        cli.dump(self.root / 'context.json', self.context)
        with self.assertRaisesRegex(VoiceError, 'this bound'):
            workbench.bind_motion(self.args)

    def test_wrong_audio_and_unaligned_bundle_are_rejected(self):
        tone(self.root / 'bundle/voice.wav', 3.2, amplitude=3500)
        with self.assertRaisesRegex(VoiceError, 'different audio'):
            workbench.bind_motion(self.args)
        manifest = cli.read(self.root / 'bundle/manifest.json')
        manifest['status'] = 'needs_alignment'
        cli.dump(self.root / 'bundle/manifest.json', manifest)
        with self.assertRaisesRegex(VoiceError, 'needs alignment'):
            workbench.bind_motion(self.args)

    def test_shots_are_not_silently_scaled(self):
        self.plan['shots'][1]['seconds'] = 4
        cli.dump(self.root / 'plan.json', self.plan)
        with self.assertRaisesRegex(VoiceError, 'Retime the shots'):
            workbench.bind_motion(self.args)

    def test_bundled_voice_can_load_without_personal_profile(self):
        voice = cli.profile('qinghe')
        self.assertEqual(voice['kind'], 'clone')
        self.assertEqual(file_hash(voice['reference_audio']), voice['reference_sha256'])
        self.assertTrue(voice['reference_text'])
        restored = cli.synthesis_voice(voice, self.root)
        self.assertEqual(Path(restored['reference_audio']).suffix, '.wav')
        self.assertEqual(file_hash(restored['reference_audio']), voice['reference_wav_sha256'])


if __name__ == '__main__':
    unittest.main()
