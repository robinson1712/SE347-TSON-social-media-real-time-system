import hashlib
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


REPO = Path(__file__).resolve().parents[3]
SCRIPT = REPO / 'infra/azure/bootstrap_gate.py'
WORKFLOW = REPO / '.github/workflows/staging-bootstrap.yml'
BASH = r'C:\Program Files\Git\bin\bash.exe' if os.name == 'nt' else shutil.which('bash')


class BootstrapGateTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location('bootstrap_gate', SCRIPT)
        self.gate = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.gate)
        self.sha = 'a' * 40
        self.run = {'id': 7, 'name': 'CI/CD', 'path': '.github/workflows/ci-cd.yml', 'event': 'push',
                    'head_branch': 'main', 'head_sha': self.sha, 'status': 'completed', 'conclusion': 'success',
                    'repository': {'full_name': 'team/repo'}, 'head_repository': {'full_name': 'team/repo'}}
        self.jobs = [{'name': name, 'conclusion': 'success'} for name in self.gate.REQUIRED_JOBS]

    def check(self, compare='identical', run=None, jobs=None, sha=None):
        run = run or self.run
        return self.gate.validate(sha or self.sha, 'team/repo', compare, [run],
                                  {run['id']: self.jobs if jobs is None else jobs})

    def test_accepts_main_sha_with_successful_required_jobs(self):
        self.assertEqual(self.check()['ci_run_id'], 7)
        self.assertEqual(self.check(compare='ahead')['commit_sha'], self.sha)

    def test_rejects_sha_not_on_main(self):
        for status in ['behind', 'diverged', '']:
            with self.subTest(status=status), self.assertRaises(ValueError):
                self.check(compare=status)
        with self.assertRaises(ValueError):
            self.check(sha='main')

    def test_rejects_untrusted_failed_or_other_sha_runs(self):
        for key, value in [('name', 'other'), ('path', '.github/workflows/other.yml'), ('event', 'pull_request'),
                           ('head_branch', 'topic'), ('head_sha', 'c' * 40), ('status', 'in_progress'),
                           ('conclusion', 'failure'), ('repository', {'full_name': 'fork/repo'}),
                           ('head_repository', {'full_name': 'fork/repo'})]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.check(run=dict(self.run, **{key: value}))
        with self.assertRaises(ValueError):
            self.gate.validate(self.sha, 'team/repo', 'identical', [], {})

    def test_rejects_missing_skipped_or_failed_required_job(self):
        first, second = self.gate.REQUIRED_JOBS
        for jobs in [[], [{'name': first, 'conclusion': 'success'}],
                     [{'name': first, 'conclusion': 'success'}, {'name': second, 'conclusion': 'skipped'}],
                     [{'name': first, 'conclusion': 'failure'}, {'name': second, 'conclusion': 'success'}]]:
            with self.subTest(jobs=jobs), self.assertRaises(ValueError):
                self.check(jobs=jobs)

    def test_required_jobs_match_ci_workflow_and_gate_runs_before_upload(self):
        ci = (REPO / '.github/workflows/ci-cd.yml').read_text(encoding='utf-8')
        for name in self.gate.REQUIRED_JOBS:
            self.assertIn(f'name: {name}\n', ci)
        workflow = WORKFLOW.read_text(encoding='utf-8')
        self.assertIn('actions: read', workflow)
        self.assertLess(workflow.index('bootstrap_gate.py'), workflow.index('azure/login'))


class BootstrapUploadTests(unittest.TestCase):
    """Runs the workflow's upload step against a fake `az` backed by a local directory."""
    REVISION = 'b' * 40

    @staticmethod
    def upload_script():
        lines = WORKFLOW.read_text(encoding='utf-8').splitlines()
        start = next(i for i, line in enumerate(lines) if 'name: Upload immutable bundle' in line)
        start = next(i for i in range(start, len(lines)) if lines[i].strip() == 'run: |') + 1
        body = []
        for line in lines[start:]:
            if line.strip() and not line.startswith(' ' * 10):
                break
            body.append(line[10:])
        return '\n'.join(body) + '\n'

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        (self.root / 'bin').mkdir()
        (self.root / 'store/bootstrap').mkdir(parents=True)
        (self.root / 'runner').mkdir()
        fake_az = self.root / 'bin/az'
        fake_az.write_text(r'''#!/usr/bin/env bash
set -eu
[[ "$1 $2" == "storage blob" ]] || exit 9
action="$3"; shift 3
name=''; file=''; overwrite=''
while (( $# )); do
  case "$1" in
    --name) shift; name="$1" ;;
    --file) shift; file="$1" ;;
    --overwrite) shift; overwrite="$1" ;;
  esac
  shift
done
blob="$STORE/$name"
case "$action" in
  exists) [[ -z "${FAIL_EXISTS:-}" ]] || exit 3; [[ -f "$blob" ]] && echo True || echo False ;;
  download) cp "$blob" "$file" ;;
  upload)
    [[ "$overwrite" == false ]] || exit 4
    [[ ! -f "$blob" ]] || exit 5
    cp "$file" "$blob"; echo "$name" >> "$UPLOAD_LOG" ;;
  *) exit 8 ;;
esac
''', newline='\n')
        fake_az.chmod(0o755)
        bundle = self.root / 'runner/bootstrap.tar.gz'
        bundle.write_bytes(b'reproducible bundle bytes')
        self.checksum = hashlib.sha256(bundle.read_bytes()).hexdigest()
        (self.root / 'runner/bootstrap.sha256').write_text(self.checksum + '\n', newline='\n')
        (self.root / 'upload.sh').write_text(self.upload_script(), newline='\n')

    def tearDown(self):
        self.directory.cleanup()

    def blob(self, kind):
        return self.root / f'store/bootstrap/{self.REVISION}.{kind}'

    def run_upload(self, **extra):
        env = dict(os.environ, PATH=str(self.root / 'bin') + os.pathsep + os.environ['PATH'],
                   STORE='./store', UPLOAD_LOG='./uploads.log', RUNNER_TEMP='./runner',
                   GITHUB_STEP_SUMMARY='./summary.md', REVISION=self.REVISION,
                   AZURE_STORAGE_ACCOUNT='fixturestorage', **extra)
        result = subprocess.run([BASH, '--noprofile', '--norc', '-eo', 'pipefail', 'upload.sh'],
                                cwd=self.root, env=env, capture_output=True, text=True)
        log = self.root / 'uploads.log'
        uploads = log.read_text().split() if log.exists() else []
        return result, uploads

    def test_fresh_publish_writes_bundle_then_checksum(self):
        result, uploads = self.run_upload()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(uploads, [f'bootstrap/{self.REVISION}.tar.gz', f'bootstrap/{self.REVISION}.sha256'])
        self.assertIn(self.checksum, (self.root / 'summary.md').read_text())

    def test_rerun_after_failed_checksum_upload_completes_matching_bundle(self):
        self.blob('tar.gz').write_bytes(b'reproducible bundle bytes')
        result, uploads = self.run_upload()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(uploads, [f'bootstrap/{self.REVISION}.sha256'])
        self.assertEqual(self.blob('sha256').read_text().strip(), self.checksum)

    def test_rerun_of_complete_publish_uploads_nothing(self):
        self.blob('tar.gz').write_bytes(b'reproducible bundle bytes')
        self.blob('sha256').write_text(self.checksum + '\n')
        result, uploads = self.run_upload()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(uploads, [])

    def test_refuses_to_complete_or_overwrite_a_different_bundle(self):
        for case in ['bundle', 'checksum']:
            with self.subTest(case=case):
                for kind in ['tar.gz', 'sha256']:
                    self.blob(kind).unlink(missing_ok=True)
                (self.root / 'uploads.log').unlink(missing_ok=True)
                if case == 'bundle':
                    self.blob('tar.gz').write_bytes(b'other bundle bytes')
                else:
                    self.blob('tar.gz').write_bytes(b'reproducible bundle bytes')
                    self.blob('sha256').write_text('0' * 64 + '\n')
                result, uploads = self.run_upload()
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(uploads, [])
                self.assertIn('different checksum', result.stdout)

    def test_stops_when_existence_cannot_be_determined(self):
        result, uploads = self.run_upload(FAIL_EXISTS='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(uploads, [])


if __name__ == '__main__':
    unittest.main()
