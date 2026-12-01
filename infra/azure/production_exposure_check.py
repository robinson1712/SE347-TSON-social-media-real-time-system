"""Kiểm tra lộ bí mật và route nhạy cảm trước/sau khi triển khai production (PB-42 AC3).

- `repo`: quét các file git đang theo dõi để tìm dạng bí mật phổ biến. Kết quả chỉ ghi
  `file:dòng` và loại bí mật, không bao giờ in giá trị.
- `origin`: thử route nội bộ/quản trị qua origin public, chuyển hướng HTTP → HTTPS và CORS
  với một origin lạ và origin frontend được phép.
"""
import argparse
import http.client
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

PATTERNS = {
    'private_key': re.compile(r'-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'),
    'azure_storage_key': re.compile(r'AccountKey=[A-Za-z0-9+/]{40,}={0,2}'),
    'google_api_key': re.compile(r'AIza[0-9A-Za-z_-]{35}'),
    'github_token': re.compile(r'\bgh[pousr]_[A-Za-z0-9]{36,}\b'),
    'slack_token': re.compile(r'\bxox[baprs]-[A-Za-z0-9-]{10,}'),
    'aws_access_key': re.compile(r'\bAKIA[0-9A-Z]{16}\b'),
    'url_with_password': re.compile(
        r'\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|redis|rediss|amqp)://[^:/\s"\'@]+:([^@\s"\'/]{6,})@'),
}
# Giá trị mẫu trong tài liệu/test, không phải bí mật thật.
PLACEHOLDER = re.compile(r'(?i)(change|example|placeholder|password|secret|dummy|test|local|your|<|\$\{|\$env|xxx)')
SKIP_SUFFIXES = ('.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.pptx', '.jar', '.woff', '.woff2',
                 '.ttf', '.lock', 'package-lock.json')

SENSITIVE_PATHS = (
    '/actuator', '/actuator/env', '/actuator/health', '/actuator/prometheus',
    '/api/actuator/env', '/v3/api-docs', '/swagger-ui.html', '/swagger-ui/index.html',
    '/internal/media/by-url', '/internal/posts/media-access', '/api/internal/posts/media-access',
    '/eureka/apps', '/.env', '/.git/config',
)


def scan_repo(root):
    files = subprocess.run(['git', '-C', str(root), 'ls-files', '-z'], check=True,
                           capture_output=True).stdout.decode('utf-8').split('\0')
    findings = []
    for name in filter(None, files):
        if name.endswith(SKIP_SUFFIXES):
            continue
        try:
            text = (Path(root) / name).read_text(encoding='utf-8')
        except (UnicodeDecodeError, OSError):
            continue
        findings.extend(scan_text(name, text))
    return findings


def scan_text(name, text):
    found = []
    for number, line in enumerate(text.splitlines(), 1):
        for kind, pattern in PATTERNS.items():
            match = pattern.search(line)
            if not match:
                continue
            secret = match.group(1) if match.groups() else match.group(0)
            if kind == 'url_with_password' and PLACEHOLDER.search(secret):
                continue
            found.append({'file': name, 'line': number, 'kind': kind})
    return found


def status_of(url, method='GET', headers=None):
    request = Request(url, method=method, headers=headers or {})
    try:
        with urlopen(request, timeout=15) as response:
            return response.status, response.headers
    except HTTPError as error:
        with error:
            return error.code, error.headers


def http_redirect(host):
    connection = http.client.HTTPConnection(host, 80, timeout=15)
    try:
        connection.request('GET', '/login')
        response = connection.getresponse()
        return response.status, response.getheader('Location') or ''
    finally:
        connection.close()


def check_origin(origin, allowed_origin):
    host = urlsplit(origin).hostname
    checks = []

    def record(name, ok, detail):
        checks.append({'check': name, 'result': 'PASS' if ok else 'FAIL', 'detail': detail})

    for path in SENSITIVE_PATHS:
        try:
            code, _ = status_of(origin + path)
            record('hidden ' + path, code in (401, 403, 404), f'HTTP {code}')
        except (URLError, OSError) as error:
            record('hidden ' + path, False, type(error).__name__)
    try:
        code, location = http_redirect(host)
        record('http_redirects_to_https', code in (301, 302, 307, 308) and location.startswith('https://'),
               f'HTTP {code} -> {location or "-"}')
    except OSError as error:
        record('http_redirects_to_https', False, type(error).__name__)
    preflight = {'Access-Control-Request-Method': 'GET'}
    try:
        _, headers = status_of(origin + '/api/places', 'OPTIONS', {'Origin': 'https://evil.example', **preflight})
        echoed = headers.get('Access-Control-Allow-Origin')
        record('cors_rejects_foreign_origin', echoed not in ('*', 'https://evil.example'), f'ACAO={echoed or "-"}')
        if allowed_origin:
            _, headers = status_of(origin + '/api/places', 'OPTIONS', {'Origin': allowed_origin, **preflight})
            echoed = headers.get('Access-Control-Allow-Origin')
            record('cors_allows_frontend_origin', echoed == allowed_origin, f'ACAO={echoed or "-"}')
    except (URLError, OSError) as error:
        record('cors', False, type(error).__name__)
    return checks


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--repo', type=Path, help='Thư mục git cần quét bí mật')
    parser.add_argument('--origin', help='https://<host> production cần kiểm route/TLS/CORS')
    parser.add_argument('--allowed-origin', help='Origin frontend được phép gọi API')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args(argv)
    sys.stdout.reconfigure(encoding='utf-8')
    if not args.repo and not args.origin:
        parser.error('Cần ít nhất --repo hoặc --origin')
    if args.origin and not re.fullmatch(r'https://[a-z0-9.-]+', args.origin):
        parser.error('--origin phải có dạng https://host')
    result = {}
    failed = False
    if args.repo:
        findings = scan_repo(args.repo)
        result['repository_secrets'] = findings
        failed |= bool(findings)
        print(f'Repository: {len(findings)} nghi vấn bí mật')
        for item in findings:
            print(f"  {item['file']}:{item['line']} {item['kind']}")
    if args.origin:
        checks = check_origin(args.origin.rstrip('/'), args.allowed_origin)
        result['origin_checks'] = checks
        failed |= any(check['result'] != 'PASS' for check in checks)
        for check in checks:
            print(f"{check['result']:4} {check['check']}: {check['detail']}")
    result['result'] = 'FAIL' if failed else 'PASS'
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('Exposure check: ' + result['result'])
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
