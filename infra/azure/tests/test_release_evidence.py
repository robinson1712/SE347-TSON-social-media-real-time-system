import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / 'release_evidence.py'


class ReleaseEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue(SCRIPT.exists(), 'Publisher must distinguish pending VM observation from PASS')
        spec = importlib.util.spec_from_file_location('release_evidence', SCRIPT)
        self.evidence = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.evidence)
        self.sha = 'a' * 40
        self.gate = {'commit_sha': self.sha, 'pull_request': 4, 'ci_run_id': 10}
        self.state = {'revision': self.sha, 'active_revision': self.sha,
                      'previous_revision': 'b' * 40, 'status': 'healthy', 'deployed_at': 1795000000}
        self.health = {'status': 'UP', 'components': {'secret': 'never-include'}}

    def make(self, state=None, health=None):
        return self.evidence.receipt(self.gate, 'https://example.test',
                                     'https://github.com/team/repo/actions/runs/11', state, health)

    def test_published_receipt_is_pending_without_vm_observation(self):
        result = self.make()
        self.assertEqual(result['deployment_status'], 'PENDING_VM_VERIFICATION')
        self.assertEqual(result['commit_sha'], self.sha)
        self.assertIsNone(result['rollback_target'])

    def test_pass_requires_exact_active_sha_and_healthy_response(self):
        result = self.make(self.state, self.health)
        self.assertEqual(result['deployment_status'], 'PASS')
        self.assertEqual(result['rollback_target'], 'b' * 40)
        self.assertNotIn('never-include', json.dumps(result))
        for change in [{'active_revision': 'c' * 40}, {'revision': 'c' * 40},
                       {'status': 'failed'}, {'previous_revision': 'credential-value'}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.make(dict(self.state, **change), self.health)
        with self.assertRaises(ValueError):
            self.make(self.state, {'status': 'DOWN'})
        with self.assertRaises(ValueError):
            self.make(self.state)

    def test_sanitizes_state_and_rejects_urls_with_credentials_or_query(self):
        result = self.make(dict(self.state, error='secret', JWT_SECRET='secret'), self.health)
        self.assertNotIn('secret', json.dumps(result))
        for url in ['http://example.test', 'https://user:password@example.test', 'https://example.test?token=secret']:
            with self.subTest(url=url), self.assertRaises(ValueError):
                self.evidence.receipt(self.gate, url, 'https://github.com/team/repo/actions/runs/11')

    def test_cli_mismatch_fails_and_writes_failed_receipt(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name, value in [('gate', self.gate), ('state', dict(self.state, active_revision='c' * 40)), ('health', self.health)]:
                (root / (name + '.json')).write_text(json.dumps(value))
            result = subprocess.run([sys.executable, str(SCRIPT), '--gate', str(root / 'gate.json'),
                '--deployment-url', 'https://example.test', '--run-url', 'https://github.com/team/repo/actions/runs/11',
                '--status', str(root / 'state.json'), '--health', str(root / 'health.json'),
                '--output', str(root / 'out.json')], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            receipt = json.loads((root / 'out.json').read_text())
            self.assertEqual(receipt['deployment_status'], 'FAIL')
            self.assertNotIn('secret', json.dumps(receipt))


if __name__ == '__main__':
    unittest.main()
