import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class SidebarTests(unittest.TestCase):
    def test_local_only(self):
        script = Path(__file__).resolve().parents[1] / 'mods/prodsovet/sidebar_log.py'
        event = {'role': 'projects', 'type': 'TypeError', 'frames': ['projects.js:215:9', 'private.js:1'],
                 'active': False, 'visible': True, 'at': 1700000000000, 'message': 'sensitive'}
        with tempfile.TemporaryDirectory() as home:
            subprocess.run([sys.executable, '-I', str(script), home, json.dumps(event)], check=True)
            log = Path(home) / 'sidebar-errors.jsonl'
            raw = log.read_text()
            self.assertNotIn('private', raw)
            self.assertNotIn('sensitive', raw)
            self.assertEqual(json.loads(raw)['frames'], ['projects.js:215:9'])
            self.assertFalse(json.loads(raw)['active'])
            self.assertEqual(json.loads(raw)['delivery'], 'local')
