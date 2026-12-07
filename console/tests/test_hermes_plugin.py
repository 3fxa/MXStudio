"""Native plugin file transactions and metadata-only streaming regressions."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

SOURCE = Path(__file__).resolve().parents[2] / 'integrations/hermes/mxstudio'
def module(name):
    spec = importlib.util.spec_from_file_location('mxstudio_' + name, SOURCE / (name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result

native = module('task')

class ToolSchema(unittest.TestCase):
    def test_submit_declares_nested_result_fields_for_model_schema_validation(self):
        name = "mxstudio_schema_fixture"
        spec = importlib.util.spec_from_file_location(name, SOURCE / "__init__.py")
        plugin = importlib.util.module_from_spec(spec)
        with patch.dict("sys.modules", {
            name: plugin,
            "hermes_constants": SimpleNamespace(get_hermes_home=lambda: SOURCE),
            name + ".telemetry": SimpleNamespace(register_telemetry=lambda *_: None),
        }):
            spec.loader.exec_module(plugin)
            context = Mock()
            plugin.register(context)
        submit = next(call.kwargs for call in context.register_tool.call_args_list
                      if call.kwargs["name"] == "mxstudio_submit")
        result = submit["schema"]["parameters"]["properties"]["result"]
        self.assertEqual(result["required"], ["kind", "summary", "content", "choices", "artifacts"])
        for field in ["artifacts", "choices", "choice_details", "choice_tags", "choice_sources"]:
            self.assertEqual(result["properties"][field], {"type": "array", "items": {"type": "string"}})


class FileTransactions(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.task_id, self.run_id = str(uuid4()), str(uuid4())
        self.directory = self.root / 'tasks' / self.task_id
        self.workspace = self.directory / 'workspace'
        self.run = self.directory / 'runs' / self.run_id
        self.workspace.mkdir(parents=True)
        self.run.mkdir(parents=True)
        binding = self.root / 'hermes-plugin-runs' / (self.run_id + '.json')
        binding.parent.mkdir()
        self.state = dict(run_id=self.run_id, stage=4, revision=1, status='running')
        (self.directory / 'task.json').write_text(json.dumps(self.state))
        schema = dict(required=['kind','summary','content','choices','artifacts'], properties={
            **{k:dict(type='string') for k in ['kind','summary','content']},
            **{k:dict(type='array') for k in ['choices','artifacts']}})
        binding.write_text(json.dumps(dict(task_id=self.task_id,stage=4,revision=1,deadline=time.time()+30,
            schema=schema,required_artifacts=['narration.md'],formats=['landscape'])))
        self.task = native.Task(SimpleNamespace(get_config=lambda name:str(self.root)), 'mxstudio-'+self.run_id)

    def test_windows_newlines_complete_reads_and_repeated_edits(self):
        for newline in ['\n','\r\n']:
            file = self.workspace / 'narration.md'
            file.write_bytes(('中文'+newline+'second'+newline).encode())
            for index in range(3):
                read = self.task.read(dict(path='narration.md'))
                self.assertTrue(read['complete'])
                result = self.task.write(dict(path='narration.md',content=read['content']+'继续',expected_sha256=read['sha256']))
                self.assertEqual(result['sha256'],native.digest(file.read_bytes()))

    def test_partial_read_and_external_edit_cannot_overwrite(self):
        file = self.workspace / 'narration.md'
        file.write_text('original\ntext',encoding='utf-8')
        read = self.task.read(dict(path='narration.md',limit=2))
        self.assertFalse(read['complete'])
        with self.assertRaises(ValueError):
            self.task.write(dict(path='narration.md',content='bad',expected_sha256=read['sha256']))
        read = self.task.read(dict(path='narration.md'))
        stamp = file.stat()
        file.write_text('external\nedit',encoding='utf-8')
        os.utime(file,ns=(stamp.st_atime_ns,stamp.st_mtime_ns))
        with self.assertRaises(ValueError):
            self.task.write(dict(path='narration.md',content='bad',expected_sha256=read['sha256']))
        self.assertEqual(file.read_text(),'external\nedit')

    def test_submit_freezes_artifacts_and_drafts_and_closes_tools(self):
        file=self.workspace/'narration.md'
        file.write_text('first',encoding='utf-8')
        self.task.write(dict(path='narration.md',content='confirmed',expected_sha256=native.digest(b'first')))
        self.assertEqual((self.run/'drafts'/native.digest(b'first')).read_text(),'first')
        result=dict(kind='candidate',summary='done',content='done',choices=[],artifacts=['narration.md'])
        self.task.submit(result)
        file.write_text('external edit')
        self.assertEqual((self.run/'submission/files/narration.md').read_text(),'confirmed')
        with self.assertRaises(ValueError): self.task.write(dict(path='new.md',content='bad',expected_sha256=None))
        with self.assertRaises(ValueError): self.task.submit(result)

    def test_cancelled_or_stale_runs_and_escaping_paths_rejected(self):
        for path in ['../task.json',str(self.directory/'task.json')]:
            with self.assertRaises(ValueError): self.task.read(dict(path=path))
        self.state['revision']=2
        (self.directory/'task.json').write_text(json.dumps(self.state))
        with self.assertRaises(ValueError): self.task.write(dict(path='new.md',content='bad',expected_sha256=None))

    def test_inline_submit_saves_and_freezes_in_one_call(self):
        result = dict(kind='candidate',summary='done',content='done',choices=[],artifacts=['narration.md'])
        self.task.submit(result, [dict(path='narration.md',content='confirmed',expected_sha256=None)])
        self.assertEqual((self.workspace/'narration.md').read_text(), 'confirmed')
        self.assertEqual((self.run/'submission/files/narration.md').read_text(), 'confirmed')
        with self.assertRaises(ValueError): self.task.read(dict(path='narration.md'))

    def test_inline_conflict_or_missing_artifact_does_not_change_drafts(self):
        (self.workspace/'narration.md').write_text('external')
        result = dict(kind='candidate',summary='done',content='done',choices=[],artifacts=['new.md','narration.md'])
        pending = [dict(path='new.md',content='new',expected_sha256=None),
                   dict(path='narration.md',content='replacement',expected_sha256=None)]
        with self.assertRaisesRegex(ValueError, '文件已变化'): self.task.submit(result, pending)
        self.assertFalse((self.workspace/'new.md').exists())
        self.assertEqual((self.workspace/'narration.md').read_text(), 'external')
        result['artifacts'].append('missing.md')
        pending[-1]['expected_sha256'] = native.digest(b'external')
        with self.assertRaises(OSError): self.task.submit(result, pending)
        self.assertFalse((self.workspace/'new.md').exists())
        self.assertFalse((self.run/'submission/result.json').exists())

    def test_images_are_explicit_metadata_not_utf8_errors_or_claimed_vision(self):
        (self.workspace/'frame.png').write_bytes(b'\x89PNG\r\n\x1a\n' + b'fixture')
        result = self.task.read(dict(path='frame.png'))
        self.assertEqual(result['media_type'], 'image/png')
        self.assertFalse(result['complete'])
        self.assertIsNone(result['sha256'])
        self.assertIn('不提供图像理解', result['content'])
        (self.workspace/'voice.wav').write_bytes(b'RIFF\xff\x89')
        with self.assertRaisesRegex(ValueError, '不是UTF-8文本'):
            self.task.read(dict(path='voice.wav'))

    def test_scene_submit_requires_and_freezes_scene_dependencies(self):
        self.state['stage'] = self.task.info['stage'] = 7
        self.task.info['required_artifacts'] = []
        (self.directory/'task.json').write_text(json.dumps(self.state))
        previous = 'motion/' + str(uuid4())
        (self.workspace/previous).mkdir(parents=True)
        plan_file = self.workspace/previous/'landscape.json'
        result = dict(kind='candidate',summary='done',content='done',choices=[],artifacts=[previous+'/landscape.json'])
        plan_file.write_text(json.dumps(dict(width=1280,height=720,shots=[])))
        with self.assertRaisesRegex(ValueError, 'mx-studio'):
            self.task.submit(result)
        plan = dict(schema_version=2,engine='mx-studio',scene='scene.js',assets=['points.json'],audio='voice.wav')
        plan_file.write_text(json.dumps(plan))
        with self.assertRaisesRegex(ValueError, '同时提交'):
            self.task.submit(result)
        for name in ['scene.js','points.json','voice.wav']:
            (self.workspace/name).write_text('snapshot')
            result['artifacts'].append(name)
        self.task.submit(result)
        (self.workspace/'scene.js').write_text('new draft')
        self.assertEqual((self.run/'submission/files/scene.js').read_text(),'snapshot')

    def test_sample_requires_scene_for_new_video_flow(self):
        self.state['stage'] = self.task.info['stage'] = 6
        self.task.info.update(required_artifacts=[], video_flow='mx-studio-short-preview')
        (self.directory/'task.json').write_text(json.dumps(self.state))
        result = dict(kind='candidate', summary='画面', content='审阅', choices=[], artifacts=['frame.png'])
        (self.workspace/'frame.png').write_bytes(b'fixture')
        with self.assertRaisesRegex(ValueError, 'landscape.json'):
            self.task.submit(result)
        del self.task.info['video_flow']
        self.assertTrue(self.task.submit(result)['submitted'])

class StreamingMetadata(unittest.TestCase):
    def test_other_tools_are_allowed_only_for_active_video_runs(self):
        hooks = {}
        info = {}
        task = SimpleNamespace(info=info, event=Mock(), run=Path(tempfile.gettempdir()))
        telemetry = module('telemetry')
        ctx = SimpleNamespace(register_hook=hooks.__setitem__)
        with patch.object(telemetry, 'install_stream_metrics'), patch.object(telemetry, 'append_trace'):
            create_task = Mock(return_value=task)
            telemetry.register_telemetry(ctx, create_task)
        before = hooks['pre_tool_call']
        self.assertEqual(before('vision_analyze', {}, session_id='mxstudio-test')['action'], 'block')
        self.assertEqual(before('delegate_task', {}, session_id='mxstudio-test')['action'], 'block')
        info['editorial_review'] = True
        self.assertIsNone(before('delegate_task', {}, session_id='mxstudio-test'))
        self.assertEqual(before('vision_analyze', {}, session_id='mxstudio-test')['action'], 'block')
        info['video_tools'] = True
        self.assertIsNone(before('vision_analyze', {}, session_id='mxstudio-test'))
        self.assertEqual([entry.kwargs['tool'] for entry in task.event.call_args_list],
                         ['delegate_task', 'vision_analyze'])
        create_task.side_effect = ValueError('stale')
        self.assertEqual(before('vision_analyze', {}, session_id='mxstudio-test')['action'], 'block')

    def test_real_chunk_counts_do_not_include_content(self):
        class Stream:
            def _count_chunk(self,diag,chunk): diag['chunks']=diag.get('chunks',0)+1
        events=[]
        with patch.dict('sys.modules',{'agent.chat_completion_helpers':SimpleNamespace(_StreamingCall=Stream)}):
            module('telemetry').install_stream_metrics(lambda session,data:events.append((session,data)))
            stream=Stream(); stream.agent=SimpleNamespace(session_id='test')
            diag={}
            chunk=SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(tool_calls=[
                SimpleNamespace(function=SimpleNamespace(arguments='SECRET 命令'))]))])
            stream._count_chunk(diag,chunk)
            diag['mxstudio_reported_at']=time.monotonic()-3
            stream._count_chunk(diag,chunk)
        self.assertEqual(events[-1][1]['chunks'],2)
        self.assertEqual(events[-1][1]['argument_bytes'],len('SECRET 命令'.encode())*2)
        self.assertNotIn('SECRET',json.dumps(events))

if __name__=='__main__': unittest.main()
