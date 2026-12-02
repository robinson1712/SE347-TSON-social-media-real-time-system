"""Kiểm tra điều kiện trước khi gắn tag phát hành (chỉ đọc, stdlib + git + gh CLI).

Script không tạo, không di chuyển và không đẩy tag. Khi mọi điều kiện đạt, nó in
các lệnh gắn tag để người phụ trách chạy thủ công.

Điều kiện chặn phát hành:
  - working tree còn thay đổi chưa commit;
  - HEAD khác origin/main;
  - tag đã tồn tại và trỏ sang commit khác (không dời tag để che lỗi);
  - chưa có lần chạy workflow CI/CD (push lên main) thành công cho đúng HEAD;
  - còn issue mở gắn nhãn P0 ngoài danh sách được miễn (--allow-issue);
  - còn issue mở gắn đồng thời nhãn bug và P0;
  - chưa đối chiếu SHA bản đang triển khai (thiếu --deployed-sha), hoặc SHA đó khác HEAD.

Lệnh gắn tag chỉ được in khi SHA bản live đã được đối chiếu và trùng HEAD.

Ví dụ:
    python infra/azure/release_readiness.py --tag v1.0 --deployed-sha <sha bản live> --allow-issue 101
    python infra/azure/release_readiness.py --tag v1.0 --deployed-sha <sha bản live> --json
"""
import argparse
import json
import re
import subprocess
import sys

SHA = re.compile(r'[0-9a-f]{40}')


def evaluate(facts, allowed_issues=()):
    """Trả về (blockers, warnings) từ các dữ kiện đã thu thập."""
    blockers, warnings = [], []
    head, main, tag = facts['head'], facts['main'], facts['tag']
    if facts['dirty']:
        blockers.append(f"Working tree còn {len(facts['dirty'])} thay đổi chưa commit")
    if head != main:
        blockers.append(f'HEAD {head[:7]} khác origin/main {main[:7]}')
    for where in ('local', 'remote'):
        target = facts['tag_targets'].get(where)
        if target and target != head:
            blockers.append(f'Tag {tag} ({where}) đã trỏ tới {target[:7]}, khác HEAD {head[:7]}')
    green = [run for run in facts['ci_runs']
             if run.get('head_sha') == head and run.get('event') == 'push'
             and run.get('head_branch') == 'main' and run.get('name') == 'CI/CD'
             and run.get('status') == 'completed' and run.get('conclusion') == 'success']
    if not green:
        latest = next((run for run in facts['ci_runs'] if run.get('name') == 'CI/CD'), None)
        state = f"lần gần nhất: {latest.get('conclusion') or latest.get('status')}" if latest else 'chưa có lần chạy'
        blockers.append(f'Chưa có CI/CD thành công cho {head[:7]} ({state})')
    allowed = {int(number) for number in allowed_issues}
    for issue in facts['open_issues']:
        labels = {label.lower() for label in issue.get('labels', [])}
        if 'p0' not in labels:
            continue
        if 'bug' in labels:
            blockers.append(f"Lỗi P0 còn mở: #{issue['number']} {issue['title']}")
        elif issue['number'] not in allowed:
            blockers.append(f"Issue P0 còn mở: #{issue['number']} {issue['title']}")
    deployed = facts.get('deployed_sha')
    if deployed is None:
        blockers.append('Chưa đối chiếu SHA bản đang triển khai: chạy lại với --deployed-sha <SHA bản live>')
    elif deployed != head:
        blockers.append(f'Bản đang triển khai {deployed[:7]} khác HEAD {head[:7]}')
    for pull in facts['open_pulls']:
        warnings.append(f"PR vào main còn mở: #{pull['number']} {pull['title']}")
    return blockers, warnings


def run(command):
    return subprocess.run(command, check=True, capture_output=True, text=True, encoding='utf-8').stdout.strip()


def gh_json(args):
    return json.loads(run(['gh', *args]) or 'null')


def collect(tag, repository, deployed_sha):
    run(['git', 'fetch', '--quiet', '--tags', 'origin', 'main'])
    head = run(['git', 'rev-parse', 'HEAD'])
    main = run(['git', 'rev-parse', 'origin/main'])
    dirty = [line for line in run(['git', 'status', '--porcelain']).splitlines() if line]
    local = subprocess.run(['git', 'rev-parse', '--verify', '--quiet', f'refs/tags/{tag}^{{commit}}'],
                           capture_output=True, text=True).stdout.strip() or None
    remote_lines = run(['git', 'ls-remote', '--tags', 'origin', f'refs/tags/{tag}', f'refs/tags/{tag}^{{}}']).splitlines()
    remote_refs = dict(reversed(line.split('\t')) for line in remote_lines if '\t' in line)
    remote = remote_refs.get(f'refs/tags/{tag}^{{}}') or remote_refs.get(f'refs/tags/{tag}')
    runs = gh_json(['api', f'repos/{repository}/actions/runs?head_sha={head}&per_page=50'])['workflow_runs']
    issues = gh_json(['issue', 'list', '-R', repository, '--state', 'open', '--limit', '200',
                      '--json', 'number,title,labels'])
    pulls = gh_json(['pr', 'list', '-R', repository, '--state', 'open', '--base', 'main', '--limit', '100',
                     '--json', 'number,title'])
    return {
        'tag': tag, 'head': head, 'main': main, 'dirty': dirty,
        'tag_targets': {'local': local, 'remote': remote},
        'ci_runs': runs,
        'open_issues': [{'number': item['number'], 'title': item['title'],
                         'labels': [label['name'] for label in item['labels']]} for item in issues],
        'open_pulls': pulls, 'deployed_sha': deployed_sha,
    }


def repository_name():
    url = run(['git', 'remote', 'get-url', 'origin'])
    match = re.search(r'github\.com[:/](.+?)(?:\.git)?$', url)
    if not match:
        raise ValueError(f'Không nhận ra repository GitHub từ origin: {url}')
    return match.group(1)


def main():
    # Windows cp1252 console or a redirected stdout cannot encode Vietnamese text.
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--tag', default='v1.0')
    parser.add_argument('--allow-issue', type=int, action='append', default=[],
                        help='Số issue P0 được miễn (chính các issue phát hành, ví dụ issue gắn tag)')
    parser.add_argument('--deployed-sha', help='SHA đầy đủ của bản đang chạy trên môi trường triển khai')
    parser.add_argument('--notes', default='docs/release/RELEASE_NOTES_v1.0.md')
    parser.add_argument('--json', action='store_true', help='In kết quả dạng JSON')
    args = parser.parse_args()
    if args.deployed_sha and not SHA.fullmatch(args.deployed_sha):
        parser.error('--deployed-sha phải là SHA đầy đủ 40 ký tự hex')

    repository = repository_name()
    facts = collect(args.tag, repository, args.deployed_sha)
    blockers, warnings = evaluate(facts, args.allow_issue)
    ready = not blockers
    if args.json:
        print(json.dumps({'repository': repository, 'tag': args.tag, 'head': facts['head'], 'ready': ready,
                          'blockers': blockers, 'warnings': warnings}, ensure_ascii=False, indent=2))
    else:
        print(f"{repository} · tag {args.tag} · HEAD {facts['head']}")
        for message in blockers:
            print(f'  CHẶN    {message}')
        for message in warnings:
            print(f'  LƯU Ý   {message}')
        if ready:
            print(f"\nĐủ điều kiện (bản live {facts['deployed_sha'][:7]} trùng HEAD). Gắn tag thủ công:")
            print(f"  git tag -a {args.tag} {facts['head']} -F {args.notes}")
            print(f'  git push origin {args.tag}')
        else:
            print(f'\nChưa đủ điều kiện gắn {args.tag}: {len(blockers)} điều kiện chặn.')
    return 0 if ready else 1


if __name__ == '__main__':
    sys.exit(main())
