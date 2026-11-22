import importlib.util
from pathlib import Path
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / 'release_gate.py'


class ReleaseGateTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue(SCRIPT.exists(), 'Release gate must exist before any credential-bearing build')
        spec = importlib.util.spec_from_file_location('release_gate', SCRIPT)
        self.gate = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.gate)
        self.sha = 'a' * 40
        self.head = 'b' * 40
        self.run = {'id': 10, 'name': 'CI/CD', 'path': '.github/workflows/ci-cd.yml',
                    'status': 'completed', 'conclusion': 'success', 'event': 'push',
                    'head_branch': 'main', 'head_sha': self.sha,
                    'head_repository': {'full_name': 'team/repo'},
                    'repository': {'full_name': 'team/repo'}}
        self.pr = {'number': 4, 'merged': True, 'state': 'closed',
                   'merge_commit_sha': self.sha, 'base': {'ref': 'main', 'repo': {'full_name': 'team/repo'}},
                   'head': {'sha': self.head}, 'user': {'login': 'author'}}
        self.reviews = [{'id': 1, 'state': 'APPROVED', 'commit_id': self.head,
                         'user': {'login': 'reviewer'}, 'submitted_at': '2026-11-01T00:00:00Z'}]

    def check(self, run=None, pr=None, reviews=None, latest=None):
        return self.gate.validate(run or self.run, 'team/repo', latest or self.sha,
                                  self.sha, [pr or self.pr], {4: self.reviews if reviews is None else reviews})

    def test_accepts_merged_reviewed_exact_main_revision(self):
        self.assertEqual(self.check()['pull_request'], 4)

    def test_rejects_untrusted_failed_or_stale_workflow(self):
        for key, value in [('name', 'other'), ('path', '.github/workflows/other.yml'),
                           ('status', 'in_progress'), ('conclusion', 'failure'),
                           ('event', 'pull_request'), ('head_branch', 'topic'),
                           ('head_sha', 'c' * 40), ('head_repository', {'full_name': 'fork/repo'}),
                           ('repository', {'full_name': 'fork/repo'})]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.check(run=dict(self.run, **{key: value}))
        with self.assertRaises(ValueError):
            self.check(latest='c' * 40)

    def test_rejects_direct_push_unmerged_or_wrong_target_pr(self):
        with self.assertRaises(ValueError):
            self.gate.validate(self.run, 'team/repo', self.sha, self.sha, [], {})
        for change in [{'merged': False}, {'state': 'open'}, {'merge_commit_sha': 'c' * 40},
                       {'base': {'ref': 'topic', 'repo': {'full_name': 'team/repo'}}}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.check(pr=dict(self.pr, **change))

    def test_rejects_missing_self_stale_or_dismissed_approval(self):
        for reviews in [[], [dict(self.reviews[0], user={'login': 'AUTHOR'})],
                        [dict(self.reviews[0], commit_id='c' * 40)],
                        [dict(self.reviews[0], state='DISMISSED')]]:
            with self.subTest(reviews=reviews), self.assertRaises(ValueError):
                self.check(reviews=reviews)

    def test_rejects_incomplete_pr_identity_instead_of_matching_null_review_sha(self):
        for change in [{'user': {}}, {'head': {}}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.check(pr=dict(self.pr, **change), reviews=[dict(self.reviews[0], commit_id=None)])
        with self.assertRaises(ValueError):
            self.check(pr=dict(self.pr, user={}))

    def test_latest_substantive_review_wins_without_comment_reset(self):
        changes = dict(self.reviews[0], id=2, state='CHANGES_REQUESTED', submitted_at='2026-11-02T00:00:00Z')
        comment = dict(changes, id=3, state='COMMENTED', submitted_at='2026-11-03T00:00:00Z')
        with self.assertRaises(ValueError):
            self.check(reviews=[comment, changes, self.reviews[0]])
        approval = dict(comment, id=4, state='APPROVED', submitted_at='2026-11-04T00:00:00Z')
        self.assertEqual(self.check(reviews=[approval, changes, comment])['pull_request'], 4)
        blocker = dict(changes, user={'login': 'another-reviewer'})
        with self.assertRaises(ValueError):
            self.check(reviews=[approval, blocker])


if __name__ == '__main__':
    unittest.main()
