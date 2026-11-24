"""Read-only GitHub gate for the staging bootstrap bundle (stdlib + gh CLI).

A bootstrap bundle may only be published for a commit that is on main and whose CI/CD push run
finished with every required build/test job successful.
"""
import argparse
import json
import os
import re
import subprocess

REQUIRED_JOBS = ('Test and build native Next.js UI', 'Build and test (19 services plus common library)')


def validate(sha, repository, compare_status, runs, jobs_by_run):
    if not re.fullmatch('[0-9a-f]{40}', sha):
        raise ValueError('revision must be a full 40-character commit SHA')
    # compare/{sha}...main: "identical" or "ahead" means the SHA is main or an ancestor of main.
    if compare_status not in {'identical', 'ahead'}:
        raise ValueError(f'{sha} is not on main; merge it before publishing a bootstrap bundle')
    expected = {'name': 'CI/CD', 'path': '.github/workflows/ci-cd.yml', 'event': 'push',
                'head_branch': 'main', 'head_sha': sha, 'status': 'completed', 'conclusion': 'success'}
    for run in sorted(runs, key=lambda item: item.get('id', 0), reverse=True):
        if (any(run.get(key) != value for key, value in expected.items())
                or run.get('repository', {}).get('full_name') != repository
                or run.get('head_repository', {}).get('full_name') != repository):
            continue
        conclusions = {job.get('name'): job.get('conclusion') for job in jobs_by_run.get(run['id'], [])}
        if all(conclusions.get(name) == 'success' for name in REQUIRED_JOBS):
            return {'commit_sha': sha, 'ci_run_id': run['id'], 'jobs': list(REQUIRED_JOBS)}
    raise ValueError(f'No successful CI/CD push run on main with all required build/test jobs for {sha}')


def api(endpoint):
    return json.loads(subprocess.check_output(['gh', 'api', endpoint], text=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--revision', required=True)
    args = parser.parse_args()
    repository = os.environ['GITHUB_REPOSITORY']
    sha = args.revision
    if not re.fullmatch('[0-9a-f]{40}', sha):
        raise SystemExit('revision must be a full 40-character commit SHA')
    compare = api(f'repos/{repository}/compare/{sha}...main')['status']
    runs = api(f'repos/{repository}/actions/workflows/ci-cd.yml/runs'
               f'?head_sha={sha}&event=push&branch=main&per_page=100')['workflow_runs']
    jobs = {run['id']: api(f"repos/{repository}/actions/runs/{int(run['id'])}/jobs?filter=latest&per_page=100")['jobs']
            for run in runs if run.get('conclusion') == 'success'}
    try:
        evidence = validate(sha, repository, compare, runs, jobs)
    except ValueError as error:
        raise SystemExit(str(error))
    print(f"Bootstrap gate passed: {sha} on main, CI/CD run {evidence['ci_run_id']}")


if __name__ == '__main__':
    main()
