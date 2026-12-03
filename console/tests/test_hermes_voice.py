"""Verify Hermes uses the confirmed dialogue without speaking editorial notes."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

with patch.object(sys, 'path', [str(Path(__file__).resolve().parents[1] / 'scripts'), *sys.path]):
    from hermes_voice import spoken_lines


class ConfirmedScriptTest(unittest.TestCase):
    def test_markdown_speaker_carries_across_paragraphs_and_notes_are_excluded(self):
        rows = spoken_lines('# 口播稿\n\n**曦曦：**\n\n为什么？\n\n再问一句。\n\n旁白：因为数据要搬运。\n\n---\n\n> **不朗读区**\n> 版本说明')
        self.assertEqual([(r['speaker'], r['spoken_text']) for r in rows],
                         [('xixi', '为什么？'), ('xixi', '再问一句。'), ('narrator', '因为数据要搬运。')])
