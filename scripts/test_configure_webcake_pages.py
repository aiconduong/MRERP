"""File-editor regression checks; synthetic page/Team only."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('configure_webcake_pages.py')
PAGE = '00000000-0000-0000-0000-000000000001'


class PageConfigTests(unittest.TestCase):
    def test_toggle_and_stale_writer(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'page-access.json'
            initial = {'version': 1, 'enabled': True, 'pages': {
                PAGE: {'enabled': True, 'ads_code': 'QAADS'}}}
            path.write_text(json.dumps(initial))
            args = [sys.executable, str(SCRIPT), '--file', str(path),
                    '--page-id', PAGE, '--ads-code', 'qaads', '--enabled', 'false',
                    '--version', '1', '--reason', 'QA disable']
            result = subprocess.run(args, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            saved = path.read_bytes()
            config = json.loads(saved)
            self.assertEqual(config['version'], 2)
            self.assertFalse(config['pages'][PAGE]['enabled'])
            self.assertEqual(json.loads(path.with_name(path.name + '.v1').read_text()), initial)
            self.assertNotEqual(subprocess.run(args, capture_output=True).returncode, 0)
            self.assertEqual(path.read_bytes(), saved)
            self.assertFalse(path.with_suffix('.lock').exists())
            args[args.index('--enabled') + 1] = 'true'
            args[args.index('--version') + 1] = '2'
            self.assertEqual(subprocess.run(args, capture_output=True).returncode, 0)
            self.assertTrue(json.loads(path.read_text())['pages'][PAGE]['enabled'])


if __name__ == '__main__':
    unittest.main()
