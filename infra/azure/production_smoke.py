"""Smoke nghiệm thu production (PB-42 AC2, AC5) qua đúng origin public.

Mặc định chỉ đọc: kiểm tra Gateway → post-service, route đăng nhập và trang Place.
Thêm `--write` để đăng nhập bằng tài khoản demo, tải một ảnh, tạo một SHARE gắn Place
rồi đọc lại bài như sau khi reload. Mật khẩu chỉ đọc từ biến môi trường và không bao giờ
được ghi vào kết quả. Chat và Maps luôn là `NOT_TESTED`: phải thử tay trên trình duyệt.
"""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import struct
import sys
import uuid
import zlib
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

TIMEOUT = 20


def _png_chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


def png_1px():
    """PNG 1x1 RGBA hợp lệ (độ dài chunk, CRC, zlib đúng) để media-service chấp nhận khi upload."""
    ihdr = struct.pack('>IIBBBBB', 1, 1, 8, 6, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + _png_chunk(b'IHDR', ihdr)
            + _png_chunk(b'IDAT', zlib.compress(b'\x00\xff\xff\xff\xff'))
            + _png_chunk(b'IEND', b''))


PNG_1PX = png_1px()
MANUAL_ONLY = {
    'chat': 'NOT_TESTED: cần thử nhắn tin STOMP thật trên trình duyệt',
    'maps': 'NOT_TESTED: cần mở bản đồ với khóa Maps production trên trình duyệt',
}


def check_origin(origin):
    parts = urlsplit(origin)
    if (parts.scheme != 'https' or not parts.hostname or parts.username or parts.password
            or parts.path not in ('', '/') or parts.query or parts.fragment):
        raise ValueError('Origin phải là https://host, không kèm thông tin đăng nhập hay đường dẫn')
    return origin.rstrip('/')


def call(origin, method, path, body=None, token=None, headers=None):
    """Trả (status, json|None, headers); không ném lỗi với mã HTTP 4xx/5xx."""
    data = None
    sent = dict(headers or {})
    if isinstance(body, (dict, list)):
        data = json.dumps(body).encode('utf-8')
        sent.setdefault('Content-Type', 'application/json')
    elif isinstance(body, bytes):
        data = body
    if token:
        sent['Authorization'] = 'Bearer ' + token
    request = Request(origin + path, data=data, method=method, headers=sent)
    try:
        with urlopen(request, timeout=TIMEOUT) as response:
            return response.status, _json(response.read()), response.headers
    except HTTPError as error:
        with error:
            return error.code, _json(error.read()), error.headers


def _json(raw):
    try:
        return json.loads(raw.decode('utf-8')) if raw else None
    except (UnicodeDecodeError, ValueError):
        return None


def _data(payload):
    return payload.get('data') if isinstance(payload, dict) else None


def multipart(field, filename, content, content_type, extra):
    boundary = 'pb42-' + uuid.uuid4().hex
    lines = []
    for name, value in extra.items():
        lines.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    lines.append((f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"; filename="{filename}"\r\n'
                  f'Content-Type: {content_type}\r\n\r\n').encode() + content + b'\r\n')
    lines.append(f'--{boundary}--\r\n'.encode())
    return b''.join(lines), 'multipart/form-data; boundary=' + boundary


class Smoke:
    def __init__(self, origin):
        self.origin = origin
        self.steps = []

    def record(self, name, ok, detail):
        self.steps.append({'step': name, 'result': 'PASS' if ok else 'FAIL', 'detail': detail})
        return ok

    def read_only(self, place_id):
        status, body, _ = call(self.origin, 'GET', '/api/places?size=1')
        places = _data(body)
        listed = isinstance(places, dict) and isinstance(places.get('content'), list)
        self.record('gateway_post_service', status == 200 and listed,
                    f'GET /api/places -> {status}')
        if place_id is None and listed and places['content']:
            place_id = places['content'][0].get('id')
        status, body, _ = call(self.origin, 'POST', '/api/auth/login', {})
        self.record('auth_route_validation', status == 400, f'POST /api/auth/login {{}} -> {status}')
        if place_id is None:
            self.record('place_detail', False, 'Không có Place public nào để mở')
            return None
        status, body, _ = call(self.origin, 'GET', f'/api/places/{place_id}')
        found = isinstance(_data(body), dict) and str(_data(body).get('id')) == str(place_id)
        self.record('place_detail', status == 200 and found, f'GET /api/places/{place_id} -> {status}')
        return place_id if found else None

    def write_flow(self, email, password, place_id):
        status, body, _ = call(self.origin, 'POST', '/api/auth/login', {'email': email, 'password': password})
        token = (_data(body) or {}).get('accessToken') if status == 200 else None
        if not self.record('login', bool(token), f'POST /api/auth/login -> {status}'):
            return
        status, body, _ = call(self.origin, 'GET', '/api/auth/me', token=token)
        self.record('session_me', status == 200, f'GET /api/auth/me -> {status}')
        payload, content_type = multipart('file', 'pb42-smoke.png', PNG_1PX, 'image/png', {'purpose': 'POST'})
        status, body, _ = call(self.origin, 'POST', '/api/media/upload', payload, token,
                               {'Content-Type': content_type})
        media = _data(body) or {}
        if not self.record('media_upload', status == 200 and bool(media.get('id')),
                           f'POST /api/media/upload -> {status}'):
            return
        if place_id is None:
            self.record('share_create', False, 'Bỏ qua: chưa mở được Place')
            return
        share = {'postType': 'SHARE', 'placeId': str(place_id), 'visibility': 'PUBLIC',
                 'content': '[PB-42 smoke] ' + datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
                 'mediaIds': [media['id']]}
        status, body, _ = call(self.origin, 'POST', '/api/posts', share, token,
                               {'Idempotency-Key': 'pb42-smoke-' + uuid.uuid4().hex})
        post = _data(body) or {}
        post_id = post.get('id') or post.get('postId')
        if not self.record('share_create', status == 201 and bool(post_id), f'POST /api/posts -> {status}'):
            return
        # Đọc lại bằng request mới như khi người dùng tải lại trang.
        status, body, _ = call(self.origin, 'GET', f'/api/posts/{post_id}', token=token)
        self.record('share_after_reload', status == 200, f'GET /api/posts/{post_id} -> {status}')
        content = media.get('url') or f'/api/media/{media["id"]}/content/pb42-smoke.png'
        status, _, headers = call(self.origin, 'GET', urlsplit(content).path, token=token)
        self.record('media_after_reload', status == 200 and 'no-store' in (headers.get('Cache-Control') or ''),
                    f'GET media content -> {status}')


def report(origin, expected_sha, smoke, wrote):
    failed = [step['step'] for step in smoke.steps if step['result'] != 'PASS']
    return {
        'origin': origin,
        'expected_sha': expected_sha,
        'observed_at': datetime.now(timezone.utc).isoformat(),
        'mode': 'write' if wrote else 'read-only',
        'result': 'FAIL' if failed else 'PASS',
        'failed_steps': failed,
        'steps': smoke.steps,
        'manual_only': MANUAL_ONLY,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('origin', help='https://<host> public của production')
    parser.add_argument('--expected-sha', required=True, help='SHA 40 ký tự của bản vừa triển khai')
    parser.add_argument('--place-id', help='Place demo; mặc định lấy Place public đầu tiên')
    parser.add_argument('--write', action='store_true', help='Đăng nhập, tải ảnh và tạo một SHARE thử')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args(argv)
    sys.stdout.reconfigure(encoding='utf-8')
    if not re.fullmatch('[0-9a-f]{40}', args.expected_sha):
        parser.error('--expected-sha phải là SHA đầy đủ 40 ký tự')
    try:
        origin = check_origin(args.origin)
    except ValueError as error:
        parser.error(str(error))
    email, password = os.environ.get('SMOKE_EMAIL'), os.environ.get('SMOKE_PASSWORD')
    if args.write and not (email and password):
        parser.error('--write cần SMOKE_EMAIL và SMOKE_PASSWORD trong biến môi trường')
    smoke = Smoke(origin)
    try:
        place_id = smoke.read_only(args.place_id)
        if args.write:
            smoke.write_flow(email, password, place_id)
    except OSError as error:
        smoke.record('network', False, type(error).__name__)
    result = report(origin, args.expected_sha, smoke, args.write)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    for step in smoke.steps:
        print(f"{step['result']:4} {step['step']}: {step['detail']}")
    print('Smoke production: ' + result['result'])
    return 0 if result['result'] == 'PASS' else 1


if __name__ == '__main__':
    sys.exit(main())
