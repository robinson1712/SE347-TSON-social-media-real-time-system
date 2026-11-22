"""SE214-78 / GitHub #24: deterministic DevTools startup regression tests."""
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch
import urllib.error

import run_connected as runner


class ChromeStartupTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.profile = Path(directory.name)
        self.port_file = self.profile / 'DevToolsActivePort'
        self.process = Mock(returncode=None)
        self.process.poll.return_value = None
        self.now = 0
        self.on_tick = lambda: None
        self.page = {'type': 'page', 'webSocketDebuggerUrl': 'ws://127.0.0.1:9222/devtools/page/test'}
        self.addCleanup(patch.stopall)
        patch.object(runner, 'time', SimpleNamespace(monotonic=lambda: self.now)).start()
        patch.object(runner.asyncio, 'sleep', AsyncMock(side_effect=self.tick)).start()
        self.urlopen = patch.object(runner.urllib.request, 'urlopen', side_effect=self.response).start()

    async def tick(self, interval):
        self.now += interval
        self.on_tick()

    def response(self, url, timeout):
        self.assertEqual(url, 'http://127.0.0.1:9222/json')
        self.assertEqual(timeout, 1)
        return io.StringIO(json.dumps([self.page]))

    async def test_ready_page_returns_without_waiting(self):
        self.port_file.write_text('9222\n/devtools/browser/test', encoding='utf-8')
        self.assertEqual(await runner.wait_chrome_page(self.profile, self.process), self.page)
        self.assertEqual(self.now, 0)

    async def test_cold_start_can_take_longer_than_old_15_second_limit(self):
        def publish_port():
            if self.now >= 16:
                self.port_file.write_text('9222\n/devtools/browser/test', encoding='utf-8')
        self.on_tick = publish_port
        self.assertEqual(await runner.wait_chrome_page(self.profile, self.process), self.page)
        self.assertGreaterEqual(self.now, 16)

    async def test_partial_port_file_is_not_readiness(self):
        self.port_file.write_text('', encoding='utf-8')
        self.on_tick = lambda: self.port_file.write_text('9222\n', encoding='utf-8')
        self.assertEqual(await runner.wait_chrome_page(self.profile, self.process), self.page)
        self.assertGreater(self.now, 0)

    async def test_port_file_before_http_listener_is_not_readiness(self):
        self.port_file.write_text('9222\n', encoding='utf-8')
        self.urlopen.side_effect = [urllib.error.URLError('connection refused'), io.StringIO(json.dumps([self.page]))]
        self.assertEqual(await runner.wait_chrome_page(self.profile, self.process), self.page)
        self.assertEqual(self.urlopen.call_count, 2)

    async def test_endpoint_without_page_keeps_waiting(self):
        self.port_file.write_text('9222\n', encoding='utf-8')
        self.urlopen.side_effect = [io.StringIO('[]'), io.StringIO(json.dumps([self.page]))]
        self.assertEqual(await runner.wait_chrome_page(self.profile, self.process), self.page)
        self.assertEqual(self.urlopen.call_count, 2)

    async def test_page_without_websocket_keeps_waiting(self):
        self.port_file.write_text('9222\n', encoding='utf-8')
        self.urlopen.side_effect = [io.StringIO('[{"type":"page"}]'), io.StringIO(json.dumps([self.page]))]
        self.assertEqual(await runner.wait_chrome_page(self.profile, self.process), self.page)
        self.assertEqual(self.urlopen.call_count, 2)

    async def test_exit_fails_immediately_with_exit_code(self):
        self.process.returncode = 23
        self.process.poll.return_value = 23
        with self.assertRaisesRegex(RuntimeError, 'exited with code 23'):
            await runner.wait_chrome_page(self.profile, self.process)
        self.assertEqual(self.now, 0)
        self.urlopen.assert_not_called()

    async def test_never_ready_times_out_with_last_readiness_error(self):
        self.port_file.write_text('9222\n', encoding='utf-8')
        self.urlopen.side_effect = urllib.error.URLError('connection refused')
        with self.assertRaisesRegex(RuntimeError, 'not ready within 45s.*connection refused'):
            await runner.wait_chrome_page(self.profile, self.process)
        self.assertGreaterEqual(self.now, 45)
        self.assertLess(self.now, 45.1)


if __name__ == '__main__':
    unittest.main()
