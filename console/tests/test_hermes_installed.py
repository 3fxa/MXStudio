"""Optional real-SDK regression: set HERMES_SDK_SOURCE to the installed source root."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

source = os.environ.get('HERMES_SDK_SOURCE')
if source:
    sys.path.insert(0, source)
    import hermes_bootstrap

@unittest.skipUnless(source and sys.platform == 'win32', 'Requires the installed Windows Hermes SDK')
class WindowsInstalledSdk(unittest.TestCase):
    def test_complete_reads_allow_edits_but_partial_and_external_edits_do_not(self):
        spec=importlib.util.spec_from_file_location('mxstudio_worker',Path(__file__).resolve().parents[1]/'scripts/hermes-worker.py')
        worker=importlib.util.module_from_spec(spec);spec.loader.exec_module(worker)
        worker.install_windows_file_tracking()
        from tools.file_tools import read_file_tool, write_file_tool
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ,{'TERMINAL_CWD':temp,'HERMES_WRITE_SAFE_ROOT':temp}):
            for index,newline in enumerate(['\n','\r\n']):
                target=Path(temp)/f'complete-{index}.txt'
                target.write_bytes(('first'+newline+'中文内容'+newline).encode())
                for version in range(2):
                    self.assertFalse(json.loads(read_file_tool(str(target),limit=2000)).get('error'))
                    self.assertFalse(json.loads(write_file_tool(str(target),f'first\n中文修订{version}\n')).get('error'))
                json.loads(read_file_tool(str(target),limit=2000))
                target.write_text('external change',encoding='utf-8')
                self.assertTrue(json.loads(write_file_tool(str(target),'unsafe')).get('error'))
                self.assertEqual(target.read_text(),'external change')
            target=Path(temp)/'partial.txt';target.write_text('one\ntwo\nthree\n')
            json.loads(read_file_tool(str(target),limit=1))
            self.assertTrue(json.loads(write_file_tool(str(target),'unsafe')).get('error'))
            json.loads(read_file_tool(str(target),limit=2000))
            self.assertFalse(json.loads(write_file_tool(str(target),'safe')).get('error'))

if __name__=='__main__': unittest.main()
