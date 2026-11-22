from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / 'release_package_check.py'


class ImmutablePackageTests(unittest.TestCase):
    def test_rerun_reuses_only_byte_identical_package(self):
        self.assertTrue(SCRIPT.exists(), 'Same-SHA reruns must compare package checksums')
        with tempfile.TemporaryDirectory() as directory:
            first, second = Path(directory) / 'new.tar.gz', Path(directory) / 'existing.tar.gz'
            first.write_bytes(b'private-package')
            second.write_bytes(b'private-package')
            command = [sys.executable, str(SCRIPT), str(first), str(second)]
            self.assertEqual(subprocess.run(command, capture_output=True).returncode, 0)
            second.write_bytes(b'changed-settings-or-bytes')
            result = subprocess.run(command, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn('private-package', result.stdout + result.stderr)
            self.assertEqual(second.read_bytes(), b'changed-settings-or-bytes')


if __name__ == '__main__':
    unittest.main()
