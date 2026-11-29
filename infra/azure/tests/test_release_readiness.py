import importlib.util
from pathlib import Path
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / 'release_readiness.py'


class ReleaseReadinessTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location('release_readiness', SCRIPT)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.head = 'a' * 40
        self.facts = {
            'tag': 'v1.0', 'head': self.head, 'main': self.head, 'dirty': [],
            'tag_targets': {'local': None, 'remote': None},
            'ci_runs': [{'name': 'CI/CD', 'event': 'push', 'head_branch': 'main', 'head_sha': self.head,
                         'status': 'completed', 'conclusion': 'success'}],
            'open_issues': [], 'open_pulls': [], 'deployed_sha': self.head,
        }

    def check(self, allowed=()):
        return self.module.evaluate(self.facts, allowed)

    def test_ready_when_all_conditions_hold(self):
        self.assertEqual(self.check(), ([], []))

    def test_dirty_tree_and_head_off_main_block(self):
        self.facts['dirty'] = [' M README.md']
        self.facts['main'] = 'b' * 40
        blockers, _ = self.check()
        self.assertEqual(len(blockers), 2)

    def test_existing_tag_on_other_commit_blocks(self):
        self.facts['tag_targets']['remote'] = 'c' * 40
        blockers, _ = self.check()
        self.assertIn('đã trỏ tới ccccccc', blockers[0])

    def test_existing_tag_on_head_is_accepted(self):
        self.facts['tag_targets'] = {'local': self.head, 'remote': self.head}
        self.assertEqual(self.check(), ([], []))

    def test_failed_or_foreign_ci_runs_block(self):
        self.facts['ci_runs'] = [
            {'name': 'CI/CD', 'event': 'push', 'head_branch': 'main', 'head_sha': self.head,
             'status': 'completed', 'conclusion': 'failure'},
            {'name': 'CI/CD', 'event': 'pull_request', 'head_branch': 'feature', 'head_sha': self.head,
             'status': 'completed', 'conclusion': 'success'},
        ]
        blockers, _ = self.check()
        self.assertEqual(blockers, ['Chưa có CI/CD thành công cho aaaaaaa (lần gần nhất: failure)'])

    def test_open_p0_issue_blocks_unless_allowed(self):
        self.facts['open_issues'] = [{'number': 7, 'title': 'Gắn tag', 'labels': ['P0', 'Sprint 3']},
                                     {'number': 8, 'title': 'P1 việc phụ', 'labels': ['P1']}]
        self.assertEqual(len(self.check()[0]), 1)
        self.assertEqual(self.check(allowed=[7]), ([], []))

    def test_p0_bug_blocks_even_when_allowed(self):
        self.facts['open_issues'] = [{'number': 9, 'title': 'Lộ REVIEW Bạn bè', 'labels': ['bug', 'P0']}]
        blockers, _ = self.check(allowed=[9])
        self.assertEqual(blockers, ['Lỗi P0 còn mở: #9 Lộ REVIEW Bạn bè'])

    def test_deployed_sha_mismatch_blocks(self):
        self.facts['deployed_sha'] = 'd' * 40
        blockers, _ = self.check()
        self.assertEqual(len(blockers), 1)
        self.assertIn('khác HEAD', blockers[0])

    def test_missing_deployed_sha_blocks_so_no_tag_command_is_printed(self):
        # Without comparing the live SHA the release is not ready, so main() never prints `git tag`.
        self.facts['deployed_sha'] = None
        blockers, warnings = self.check()
        self.assertEqual(len(blockers), 1)
        self.assertIn('--deployed-sha', blockers[0])
        self.assertEqual(warnings, [])

    def test_open_pull_requests_are_reported_as_warnings(self):
        self.facts['open_pulls'] = [{'number': 12, 'title': 'Tính năng P1'}]
        blockers, warnings = self.check()
        self.assertEqual(blockers, [])
        self.assertEqual(warnings, ['PR vào main còn mở: #12 Tính năng P1'])


if __name__ == '__main__':
    unittest.main()
