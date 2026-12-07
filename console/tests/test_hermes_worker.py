"""Run the real worker with an offline SDK fixture to verify final-file handoff."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


spec = importlib.util.spec_from_file_location(
    'mxstudio_worker', Path(__file__).resolve().parents[1] / 'scripts/hermes-worker.py')
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class FinalMotionHandoffTests(unittest.TestCase):
    def test_postprocessed_plan_remains_the_explicit_final_artifact(self):
        tools = {}

        def register(**tool):
            tools[tool['name']] = tool['handler']

        def write_file(arguments, **context):
            target = Path(arguments['path'])
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(arguments['content'], encoding='utf-8')
            return '{}'

        def generate(prompt, **context):
            self.assertEqual(prompt, 'Prepare a final film')
            self.assertIn(str(Path.cwd() / '_tmp'), context['system_message'])
            self.assertNotIn(prompt, context['system_message'])
            draft = {'format': 'portrait', 'width': 90, 'height': 160, 'fps': 1,
                     'scene': 'scene.js', 'assets': [],
                     'shots': [{'name': 'draft', 'seconds': 1, 'captions': []}]}
            saved = json.loads(tools['save_motion_plan'](draft))
            self.assertTrue(Path(saved['saved']).is_file())
            final = dict(draft, audio='voice.wav', voice_sync={'candidate_id': 'confirmed'})
            final['shots'] = [dict(draft['shots'][0], captions=[[0, 1, '已对齐字幕']])]
            Path('motion/portrait.json').write_text(json.dumps(final), encoding='utf-8')
            return {'final_response': json.dumps({'kind': 'candidate', 'summary': 'done',
                    'content': 'done', 'choices': [], 'artifacts': ['motion/portrait.json']})}

        agent = Mock(session_id='fixture', run_conversation=Mock(side_effect=generate))
        create_agent = Mock(return_value=agent)
        modules = {
            'hermes_bootstrap': SimpleNamespace(),
            'hermes_constants': SimpleNamespace(parse_reasoning_effort=lambda _: None),
            'hermes_cli.config': SimpleNamespace(load_config=lambda: {'model': {'default': 'fixture'},
                                                                   'agent': {'disabled_toolsets': ['cronjob']}}),
            'hermes_cli.env_loader': SimpleNamespace(load_hermes_dotenv=lambda **kwargs: None),
            'hermes_cli.runtime_provider': SimpleNamespace(resolve_runtime_provider=lambda **kwargs: {}),
            'agent.skill_utils': SimpleNamespace(parse_config_string_list=lambda items: items),
            'run_agent': SimpleNamespace(AIAgent=create_agent),
            'tools.file_tools': SimpleNamespace(_handle_write_file=write_file),
            'tools.registry': SimpleNamespace(registry=SimpleNamespace(register=register), tool_error=str),
        }
        request = {'prompt': 'Prepare a final film', 'motion_formats': ['portrait'], 'video_tools': True}
        events = io.StringIO()
        with tempfile.TemporaryDirectory() as directory, contextlib.chdir(directory):
            environment = {'HERMES_HOME': directory, 'MXSTUDIO_HERMES_LOCAL_URL': '',
                           'MXSTUDIO_HERMES_PERMISSIONS': 'workspace',
                           'XIXI_RUN_ID': '445a751c-62e8-4bca-a8b3-fc027fd8ba4c'}
            with patch.dict(sys.modules, modules), patch.dict(os.environ, environment), \
                    patch.object(sys, 'stdin', SimpleNamespace(buffer=io.BytesIO(json.dumps(request).encode()))), \
                    patch.object(sys, 'argv', ['hermes-worker.py']), \
                    patch.object(worker, 'events', events), \
                    patch.object(worker, 'observe_model_requests'):
                worker.main()
            result = next(event for event in map(json.loads, events.getvalue().splitlines())
                          if event['type'] == 'result')
            manifest = json.loads(result['text'])
            self.assertEqual(manifest['artifacts'], ['motion/portrait.json'])
            final = json.loads(Path(manifest['artifacts'][0]).read_text(encoding='utf-8'))
            self.assertEqual(final['audio'], 'voice.wav')
            self.assertEqual(final['shots'][0]['captions'], [[0, 1, '已对齐字幕']])
            self.assertIsNone(create_agent.call_args.kwargs['enabled_toolsets'])
            self.assertEqual(create_agent.call_args.kwargs['disabled_toolsets'], ['cronjob'])
            self.assertNotIn('skip_memory', create_agent.call_args.kwargs)
            self.assertNotIn('skip_context_files', create_agent.call_args.kwargs)
            agent.close.assert_called_once()


class ToolOutcomeTests(unittest.TestCase):
    def test_terminal_outcomes_do_not_expose_command_output_or_error(self):
        events = io.StringIO()
        with patch.object(worker, 'events', events):
            worker.tool_finished('a', 'terminal', {'command': 'SECRET_COMMAND'},
                json.dumps({'exit_code': 1, 'output': 'SECRET_OUTPUT', 'error': 'SECRET_ERROR'}))
            worker.tool_finished('b', 'terminal', {}, {'exit_code': 0, 'output': 'SECRET_OUTPUT'})
            worker.tool_finished('c', 'read_file', {}, {'error': 'SECRET_PATH'})
            worker.tool_finished('d', 'terminal', {}, 'SECRET_UNSTRUCTURED')
        rows = [json.loads(line) for line in events.getvalue().splitlines()]
        self.assertEqual([r['message'] for r in rows], [
            '本机制作工具已返回 · 退出码 1', '本机制作工具执行完成 · 退出码 0', '文件工具返回错误'])
        self.assertNotIn('SECRET', events.getvalue())


class WindowsFileTrackingTests(unittest.TestCase):
    def test_overwrite_baseline_detects_content_changes_with_preserved_mtime(self):
        tracking = SimpleNamespace(_file_version=None, _on_host=lambda path: True)
        file_tools = SimpleNamespace()
        modules = {'tools': SimpleNamespace(file_tools=file_tools, file_tools_read_tracking=tracking)}
        with patch.dict(sys.modules, modules), patch.object(sys, 'platform', 'win32'):
            worker.install_windows_file_tracking()
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'draft.txt'
            target.write_bytes(b'first draft\n')
            original = tracking._file_version(target)
            self.assertIsNotNone(original)
            self.assertEqual(original[:-1], tracking._file_metadata(target))
            stamp = target.stat()
            target.write_bytes(b'other draft\n')
            os.utime(target, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
            self.assertNotEqual(original, tracking._file_version(target))

    def test_concurrent_edit_cannot_be_recorded_as_a_full_read(self):
        import hashlib
        tracking = SimpleNamespace(_file_version=None, _on_host=lambda path: True)
        modules = {'tools': SimpleNamespace(file_tools=SimpleNamespace(), file_tools_read_tracking=tracking)}
        with patch.dict(sys.modules, modules), patch.object(sys, 'platform', 'win32'):
            worker.install_windows_file_tracking()
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'draft.txt'
            target.write_bytes(b'first draft\n')
            real_digest = hashlib.file_digest

            def edited_while_reading(source, algorithm):
                result = real_digest(source, algorithm)
                target.write_bytes(b'a different external draft\n')
                return result

            with patch.object(hashlib, 'file_digest', side_effect=edited_while_reading):
                self.assertIsNone(tracking._file_version(target))


if __name__ == '__main__':
    unittest.main()

class TraceLogTests(unittest.TestCase):
    def test_records_calls_redacts_secrets_and_reasoning(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'trace.jsonl'
            fake = 'sk-or-v1-' + 'a' * 40
            with patch.dict(os.environ, {'XIXI_TRACE_FILE': str(target)}), patch.object(worker, 'events', io.StringIO()):
                worker.trace('model_request', request={'messages': [{'role': 'user', 'content': '课程原文'}], 'api_key': fake})
                worker.tool_activity('call-1', 'terminal', {'command': 'echo hello', 'authorization': 'Bearer '+fake})
                worker.tool_finished('call-1', 'terminal', {}, json.dumps({'exit_code': 0, 'output': 'saved', 'api_key': fake}))
                worker.trace('model_response', response={'content': '答复', 'reasoning_content': '秘密推理'})
            raw = target.read_text(encoding='utf-8')
            rows = [json.loads(line) for line in raw.splitlines()]
            self.assertEqual([r['type'] for r in rows], ['model_request', 'tool_start', 'tool_end', 'model_response'])
            self.assertEqual(rows[0]['request']['messages'][0]['content'], '课程原文')
            self.assertEqual(rows[1]['arguments']['command'], 'echo hello')
            self.assertEqual(rows[2]['result']['output'], 'saved')
            self.assertNotIn(fake, raw)
            self.assertNotIn('秘密推理', raw)
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)
