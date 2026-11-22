"""Write sanitized release evidence; operator-supplied VM observations are required for PASS."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from urllib.parse import urlsplit


def safe_url(value):
    parts = urlsplit(value)
    if parts.scheme != 'https' or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError('Evidence URLs require HTTPS without credentials, query or fragment')
    return value


def receipt(gate, deployment_url, run_url, state=None, health=None):
    sha = gate['commit_sha']
    if not re.fullmatch('[0-9a-f]{40}', sha):
        raise ValueError('Invalid expected commit SHA')
    result = {'commit_sha': sha, 'ci_run_id': int(gate['ci_run_id']), 'pull_request': int(gate['pull_request']),
              'deployment_url': safe_url(deployment_url), 'publisher_run_url': safe_url(run_url),
              'observed_at': datetime.now(timezone.utc).isoformat(),
              'deployment_status': 'PENDING_VM_VERIFICATION', 'health': 'NOT_OBSERVED',
              'active_revision': None, 'rollback_target': None}
    if state is None and health is None:
        return result
    if (state is None or health is None or state.get('revision') != sha
            or state.get('active_revision') != sha or state.get('status') != 'healthy'
            or health.get('status') != 'UP'):
        raise ValueError('VM revision, active SHA and healthy observation must match the expected release')
    previous = state.get('previous_revision')
    if previous is not None and not re.fullmatch('[0-9a-f]{40}', previous):
        raise ValueError('Invalid rollback revision')
    deployed_at = state.get('deployed_at')
    if not isinstance(deployed_at, int) or deployed_at <= 0:
        raise ValueError('VM deployment timestamp is required')
    result.update(deployment_status='PASS', health='UP', active_revision=sha,
                  rollback_target=previous, deployed_at=deployed_at,
                  observation_source='operator-supplied VM state and internal health')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--gate', required=True)
    parser.add_argument('--deployment-url', required=True)
    parser.add_argument('--run-url', required=True)
    parser.add_argument('--status', help='Sanitized state.json collected over the approved private admin channel')
    parser.add_argument('--health', help='Sanitized aggregate of current internal service health checks')
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    gate = json.loads(Path(args.gate).read_text(encoding='utf-8-sig'))
    result = receipt(gate, args.deployment_url, args.run_url)
    try:
        if args.status or args.health:
            state = json.loads(Path(args.status).read_text(encoding='utf-8-sig')) if args.status else None
            health = json.loads(Path(args.health).read_text(encoding='utf-8-sig')) if args.health else None
            result = receipt(gate, args.deployment_url, args.run_url, state, health)
    except (ValueError, OSError, TypeError):
        result.update(deployment_status='FAIL', health='NOT_VERIFIED')
        Path(args.output).write_text(json.dumps(result, indent=2) + '\n')
        raise SystemExit('VM verification failed; sanitized FAIL receipt written')
    Path(args.output).write_text(json.dumps(result, indent=2) + '\n')
    print(result['deployment_status'])


if __name__ == '__main__':
    main()
