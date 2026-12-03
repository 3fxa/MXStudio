"""Verify Hermes uses the confirmed dialogue without speaking editorial notes."""
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

with patch.object(sys, 'path', [str(Path(__file__).resolve().parents[1] / 'scripts'), *sys.path]):
    from hermes_voice import register_voice_tools, spoken_lines


class ConfirmedScriptTest(unittest.TestCase):
    def test_markdown_speaker_carries_across_paragraphs_and_notes_are_excluded(self):
        rows = spoken_lines('# 口播稿\n\n**曦曦：**\n\n为什么？\n\n再问一句。\n\n旁白：因为数据要搬运。\n\n---\n\n> **不朗读区**\n> 版本说明')
        self.assertEqual([(r['speaker'], r['spoken_text']) for r in rows],
                         [('xixi', '为什么？'), ('xixi', '再问一句。'), ('narrator', '因为数据要搬运。')])

    def test_hermes_uses_one_voice_for_both_roles(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / 'narration.md'
            source.write_text('旁白：先看输入。\n\n曦曦：再看结果。', encoding='utf-8')
            context = dict(task_id='task', run_id='run', revision=1,
                           candidate_id='candidate', candidate_sha256='candidate-hash', source_sha256='source-hash')
            registered = {}
            registry = SimpleNamespace(register=lambda **tool: registered.update({tool['name']: tool}))
            modules = {'tools.registry': SimpleNamespace(registry=registry, tool_error=lambda message: message)}

            with (patch.dict(sys.modules, modules), patch('hermes_voice.Path.cwd', return_value=root),
                  patch('hermes_voice.inside'), patch('hermes_voice.confirmed_input', return_value=(context, source)),
                  patch('hermes_voice.render') as render, patch('hermes_voice.read', return_value={'lines': []}),
                  patch('hermes_voice.align_existing', return_value={'duration': 2})):
                register_voice_tools('run', ['portrait_3_4'], lambda *args, **kwargs: None)
                tool = registered['synthesize_narration']
                self.assertEqual(tool['schema']['parameters']['required'], ['rate'])
                for args, voice in [({'rate': 1}, 'qinghe'), ({'rate': 1, 'voice': 'serena'}, 'serena')]:
                    self.assertEqual(json.loads(tool['handler'](args))['voice'], voice)
                    request = json.loads(render.call_args.args[0].input.read_text(encoding='utf-8'))
                    self.assertEqual(request['voices'], {'narrator': voice, 'xixi': voice})
                    self.assertEqual([line['speaker'] for line in request['lines']], ['narrator', 'xixi'])
