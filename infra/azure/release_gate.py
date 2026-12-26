"""Read-only GitHub gate for the privileged backend publisher (stdlib + gh CLI)."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess


def validate(run, repository, latest_sha, checkout_sha, pulls, reviews, review_waiver_sha=""):
    sha = run.get('head_sha', '')
    expected = {'name': 'CI/CD', 'path': '.github/workflows/ci-cd.yml',
                'status': 'completed', 'conclusion': 'success', 'event': 'push', 'head_branch': 'main'}
    if (any(run.get(key) != value for key, value in expected.items())
            or run.get('head_repository', {}).get('full_name') != repository
            or run.get('repository', {}).get('full_name') != repository
            or not re.fullmatch('[0-9a-f]{40}', sha)
            or sha != latest_sha or sha != checkout_sha):
        raise ValueError('Release requires the successful CI/CD push run for the latest main SHA in this repository')
    for pull in pulls:
        if (pull.get('merged') is not True or pull.get('state') != 'closed'
                or pull.get('merge_commit_sha') != sha
                or pull.get('base', {}).get('ref') != 'main'
                or pull.get('base', {}).get('repo', {}).get('full_name') != repository):
            continue
        author = pull.get('user', {}).get('login', '').lower()
        head = pull.get('head', {}).get('sha', '')
        if not author or not re.fullmatch('[0-9a-f]{40}', head):
            continue
        latest = {}
        # COMMENTED/PENDING never erase a prior approval or request for changes.
        for review in sorted(reviews.get(pull['number'], []), key=lambda item: (item.get('submitted_at') or '', item['id'])):
            login = review.get('user', {}).get('login', '').lower()
            if login and login != author and review.get('state') in {'APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'}:
                latest[login] = review
        if any(review['state'] == 'CHANGES_REQUESTED' for review in latest.values()):
            continue
        approved = [login for login, review in latest.items()
                    if review['state'] == 'APPROVED' and review.get('commit_id') == head]
        if approved:
            return {'commit_sha': sha, 'ci_run_id': run['id'], 'pull_request': pull['number'],
                    'reviewed_head_sha': head, 'approved_by': sorted(approved)}
        if review_waiver_sha == sha:
            return {'commit_sha': sha, 'ci_run_id': run['id'], 'pull_request': pull['number'],
                    'pull_request_head_sha': head, 'review_waiver_sha': sha, 'approved_by': []}
    raise ValueError('No merged main PR with a current non-author approval or exact-SHA review waiver and no outstanding changes requested')


def api(endpoint, paginate=False):
    command = ['gh', 'api', endpoint]
    if paginate:
        command += ['--paginate', '--slurp']
    value = json.loads(subprocess.check_output(command, text=True))
    return [item for page in value for item in page] if paginate else value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
    repository = os.environ['GITHUB_REPOSITORY']
    run = api(f"repos/{repository}/actions/runs/{int(event['workflow_run']['id'])}")
    sha = run['head_sha']
    latest = api(f'repos/{repository}/commits/main')['sha']
    checkout = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
    associated = api(f'repos/{repository}/commits/{sha}/pulls?per_page=100', paginate=True)
    pulls = [api(f"repos/{repository}/pulls/{int(pull['number'])}") for pull in associated]
    reviews = {pull['number']: api(f"repos/{repository}/pulls/{pull['number']}/reviews?per_page=100", paginate=True) for pull in pulls}
    evidence = validate(run, repository, latest, checkout, pulls, reviews,
                        review_waiver_sha=os.environ.get('AZURE_BACKEND_REVIEW_WAIVER_SHA', ''))
    Path(args.output).write_text(json.dumps(evidence, indent=2) + '\n')
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a', encoding='utf-8') as stream:
            stream.write(f'sha={sha}\ncurrent=true\n')
    print(f"Release gate passed: main {sha}, PR #{evidence['pull_request']}")


if __name__ == '__main__':
    main()
