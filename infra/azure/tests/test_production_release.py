import json
import struct
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

from test_auto_deploy import REPO, load

smoke = load('production_smoke', 'production_smoke.py')
exposure = load('production_exposure_check', 'production_exposure_check.py')

PLACE = {'id': 'place-1', 'name': 'Cafe demo'}


def parse_png(raw):
    """Đọc PNG như media-service: kiểm độ dài chunk, CRC, IHDR/IEND và giải nén IDAT."""
    assert raw[:8] == b'\x89PNG\r\n\x1a\n', 'sai chữ ký PNG'
    pos, chunks = 8, []
    while pos < len(raw):
        assert pos + 12 <= len(raw), 'chunk bị cắt cụt'
        (length,) = struct.unpack('>I', raw[pos:pos + 4])
        kind, data = raw[pos + 4:pos + 8], raw[pos + 8:pos + 8 + length]
        assert len(data) == length and pos + 12 + length <= len(raw), 'bad PNG chunk length'
        (crc,) = struct.unpack('>I', raw[pos + 8 + length:pos + 12 + length])
        assert crc == zlib.crc32(kind + data), f'CRC sai ở chunk {kind!r}'
        chunks.append((kind, data))
        pos += 12 + length
    assert chunks[0][0] == b'IHDR' and chunks[-1][0] == b'IEND', 'thiếu IHDR/IEND'
    width, height, depth, color = struct.unpack('>IIBB', chunks[0][1][:10])
    pixels = zlib.decompress(b''.join(d for k, d in chunks if k == b'IDAT'))
    channels = {0: 1, 2: 3, 4: 2, 6: 4}[color]
    assert depth == 8 and len(pixels) == height * (1 + width * channels), 'dữ liệu ảnh sai kích thước'
    return width, height


def uploaded_png(raw):
    start = raw.index(b'\x89PNG')
    end = raw.index(b'IEND', start) + 8
    return raw[start:end]


class FakeBackend(BaseHTTPRequestHandler):
    """Gateway giả lập đủ cho luồng smoke; `broken` mô phỏng bản deploy lỗi."""
    broken = False
    created = {}

    def log_message(self, *args):
        pass

    def reply(self, status, payload=None, headers=None):
        raw = json.dumps(payload).encode() if payload is not None else b''
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def body(self):
        return self.rfile.read(int(self.headers.get('Content-Length') or 0))

    def authorized(self):
        return self.headers.get('Authorization') == 'Bearer token-1'

    def do_GET(self):
        if self.broken and self.path.startswith('/api/places'):
            return self.reply(502, {'success': False})
        if self.path.startswith('/api/places?'):
            return self.reply(200, {'data': {'content': [PLACE], 'totalElements': 1}})
        if self.path == '/api/places/place-1':
            return self.reply(200, {'data': PLACE})
        if self.path == '/api/auth/me':
            return self.reply(200 if self.authorized() else 401, {'data': {'id': 'u1'}})
        if self.path.startswith('/api/posts/') and self.path[len('/api/posts/'):] in self.created:
            return self.reply(200 if self.authorized() else 404, {'data': {'id': 'post-1'}})
        if self.path == '/api/media/m1/content/pb42-smoke.png':
            return self.reply(200 if self.authorized() else 404, {}, {'Cache-Control': 'private, no-store'})
        self.reply(404)

    def do_POST(self):
        raw = self.body()
        if self.path == '/api/auth/login':
            payload = json.loads(raw or b'{}')
            if not payload:
                return self.reply(400, {'message': 'email: required, password: required'})
            ok = payload == {'email': 'demo@example.com', 'password': 'pw-1'}
            return self.reply(200 if ok else 401, {'data': {'accessToken': 'token-1'}} if ok else None)
        if self.path == '/api/media/upload' and self.authorized():
            assert b'name="purpose"' in raw
            parse_png(uploaded_png(raw))
            return self.reply(200, {'data': {'id': 'm1', 'url': '/api/media/m1/content/pb42-smoke.png'}})
        if self.path == '/api/posts' and self.authorized() and self.headers.get('Idempotency-Key'):
            post = json.loads(raw)
            assert post['postType'] == 'SHARE' and post['placeId'] == 'place-1' and post['mediaIds'] == ['m1']
            FakeBackend.created['post-1'] = post
            return self.reply(201, {'data': {'id': 'post-1'}})
        self.reply(401)


class ProductionSmokeTests(unittest.TestCase):
    def setUp(self):
        FakeBackend.broken = False
        FakeBackend.created = {}
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), FakeBackend)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.origin = f'http://127.0.0.1:{self.server.server_port}'

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def run_smoke(self, write):
        runner = smoke.Smoke(self.origin)
        place = runner.read_only(None)
        if write:
            runner.write_flow('demo@example.com', 'pw-1', place)
        return smoke.report(self.origin, 'a' * 40, runner, write)

    def test_full_write_flow_passes_and_never_records_password(self):
        result = self.run_smoke(write=True)
        self.assertEqual(result['result'], 'PASS', result['failed_steps'])
        names = [step['step'] for step in result['steps']]
        self.assertEqual(names, ['gateway_post_service', 'auth_route_validation', 'place_detail', 'login',
                                 'session_me', 'media_upload', 'share_create', 'share_after_reload',
                                 'media_after_reload'])
        self.assertTrue(FakeBackend.created['post-1']['content'].startswith('[PB-42 smoke]'))
        serialized = json.dumps(result)
        self.assertNotIn('pw-1', serialized)
        self.assertNotIn('token-1', serialized)

    def test_sample_png_is_a_valid_image_and_parser_rejects_the_old_broken_bytes(self):
        self.assertEqual(parse_png(smoke.PNG_1PX), (1, 1))
        broken = bytes.fromhex(
            '89504e470d0a1a0a0000000d4948445200000001000000010806000000'
            '1f15c4890000000d49444154789c6360f8cfc0f01f0005000201e2f2'
            'b5c50000000049454e44ae426082')
        with self.assertRaises((AssertionError, zlib.error)):
            parse_png(broken)

    def test_chat_and_maps_are_never_claimed_as_tested(self):
        result = self.run_smoke(write=True)
        self.assertTrue(all(value.startswith('NOT_TESTED') for value in result['manual_only'].values()))
        self.assertEqual(set(result['manual_only']), {'chat', 'maps'})

    def test_read_only_mode_does_not_create_data(self):
        result = self.run_smoke(write=False)
        self.assertEqual(result['result'], 'PASS')
        self.assertEqual(result['mode'], 'read-only')
        self.assertEqual(FakeBackend.created, {})

    def test_broken_deploy_is_detected(self):
        FakeBackend.broken = True
        result = self.run_smoke(write=True)
        self.assertEqual(result['result'], 'FAIL')
        self.assertIn('gateway_post_service', result['failed_steps'])
        self.assertIn('share_create', result['failed_steps'])

    def test_wrong_password_fails_login_and_stops(self):
        runner = smoke.Smoke(self.origin)
        runner.write_flow('demo@example.com', 'wrong', 'place-1')
        self.assertEqual([(s['step'], s['result']) for s in runner.steps], [('login', 'FAIL')])

    def test_cli_requires_https_full_sha_and_env_credentials(self):
        with tempfile.TemporaryDirectory() as folder:
            out = str(Path(folder) / 'r.json')
            for argv in (['http://host', '--expected-sha', 'a' * 40, '--output', out],
                         ['https://host', '--expected-sha', 'abc', '--output', out],
                         ['https://user:pw@host', '--expected-sha', 'a' * 40, '--output', out]):
                with self.assertRaises(SystemExit), patch('sys.stderr'):
                    smoke.main(argv)
            with patch.dict(os.environ, {}, clear=True), self.assertRaises(SystemExit), patch('sys.stderr'):
                smoke.main(['https://host', '--expected-sha', 'a' * 40, '--write', '--output', out])


class ExposureTests(unittest.TestCase):
    def test_detects_real_secret_shapes_without_printing_values(self):
        text = '\n'.join([
            'url: postgresql://app:S3cr3tValue9@db.internal:5432/app',
            'key: AIza' + 'B' * 35,
            'DefaultEndpointsProtocol=https;AccountKey=' + 'A' * 86 + '==',
            '-----BEGIN PRIVATE KEY-----',
        ])
        findings = exposure.scan_text('app.yml', text)
        self.assertEqual([f['kind'] for f in findings],
                         ['url_with_password', 'google_api_key', 'azure_storage_key', 'private_key'])
        self.assertNotIn('S3cr3tValue9', json.dumps(findings))

    def test_ignores_documented_placeholders(self):
        text = 'postgresql://postgres:socialapp-test@127.0.0.1/db\nmongodb://u:${MONGO_PASSWORD}@h/db\n'
        self.assertEqual(exposure.scan_text('README.md', text), [])

    def test_origin_checks_flag_public_actuator_and_open_cors(self):
        def fake_status(url, method='GET', headers=None):
            if url.endswith('/actuator/env'):
                return 200, {}
            if method == 'OPTIONS':
                return 200, {'Access-Control-Allow-Origin': headers['Origin']}
            return 404, {}

        with patch.object(exposure, 'status_of', fake_status), \
                patch.object(exposure, 'http_redirect', return_value=(308, 'https://prod.example/login')):
            checks = {c['check']: c['result'] for c in
                      exposure.check_origin('https://prod.example', 'https://web.example')}
        self.assertEqual(checks['hidden /actuator/env'], 'FAIL')
        self.assertEqual(checks['hidden /.env'], 'PASS')
        self.assertEqual(checks['http_redirects_to_https'], 'PASS')
        self.assertEqual(checks['cors_rejects_foreign_origin'], 'FAIL')
        self.assertEqual(checks['cors_allows_frontend_origin'], 'PASS')

    def test_safe_origin_passes(self):
        def fake_status(url, method='GET', headers=None):
            if method == 'OPTIONS':
                allowed = headers['Origin'] == 'https://web.example'
                return 200, {'Access-Control-Allow-Origin': headers['Origin']} if allowed else {}
            return 404, {}

        with patch.object(exposure, 'status_of', fake_status), \
                patch.object(exposure, 'http_redirect', return_value=(301, 'https://prod.example/login')):
            checks = exposure.check_origin('https://prod.example', 'https://web.example')
        self.assertTrue(all(c['result'] == 'PASS' for c in checks), checks)


class WorkflowTests(unittest.TestCase):
    def test_production_verification_is_manual_and_keeps_credentials_in_env(self):
        workflow = yaml.safe_load((REPO / '.github/workflows/production-verify.yml').read_text(encoding='utf-8'))
        triggers = workflow.get('on', workflow.get(True))
        self.assertEqual(set(triggers), {'workflow_dispatch'})
        job = workflow['jobs']['verify']
        self.assertEqual(job['environment'], 'production')
        self.assertEqual(workflow['permissions'], {'contents': 'read'})
        smoke_step = next(step for step in job['steps'] if step.get('name') == 'Production smoke')
        self.assertIn('SMOKE_PASSWORD', smoke_step['env'])
        self.assertNotIn('secrets.', smoke_step['run'])


if __name__ == '__main__':
    unittest.main()
