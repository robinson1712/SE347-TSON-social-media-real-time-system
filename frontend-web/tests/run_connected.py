"""Run production Next against the test HTTP/STOMP fixture, never a cloud service.

Build first with GATEWAY_UPSTREAM=http://127.0.0.1:3399 and
NEXT_PUBLIC_WS_BASE_URL=http://127.0.0.1:3399, then run this file.
These tests validate browser integration contracts, not the live Java runtime.
"""
import asyncio
from contextlib import asynccontextmanager
import importlib
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
import unittest

ROOT = Path(__file__).resolve().parents[1]
NEXT_PORT = int(os.environ.get('NEXT_PORT', '3300'))
FIXTURE_PORT = int(os.environ.get('FIXTURE_PORT', '3399'))
BASE_URL = os.environ.setdefault('BASE_URL', f'http://127.0.0.1:{NEXT_PORT}').rstrip('/')
FIXTURE_URL = f'http://127.0.0.1:{FIXTURE_PORT}'
os.environ.setdefault('FIXTURE_URL', FIXTURE_URL)
sys.path.insert(0, str(ROOT))
from browser_checks import Browser, SCREENSHOTS  # noqa: E402
import websockets  # noqa: E402

for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, 'reconfigure'):
        stream.reconfigure(encoding='utf-8', errors='replace')


class ConnectedBrowser(Browser):
    async def send(self, method, params=None):
        result = await super().send(method, params)
        if method == 'Page.navigate':
            print(f'  NAV {params["url"]}: {json.dumps(result)}', flush=True)
            if result.get('errorText'):
                raise AssertionError(f'Navigation failed: {params["url"]}: {result["errorText"]}')
        return result


def control(path, data=None):
    request = urllib.request.Request(FIXTURE_URL + path, data=None if data is None else json.dumps(data).encode(),
                                     headers={'Content-Type': 'application/json'}, method='GET' if data is None else 'POST')
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)


async def wait_http(url, process, timeout=45):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f'Owned server exited with code {process.returncode}: {url}')
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status < 400:
                    return
        except (urllib.error.URLError, TimeoutError, OSError):
            pass
        await asyncio.sleep(.1)
    raise RuntimeError(f'Server did not become ready: {url}')


async def wait_chrome_page(profile, process, timeout=45):
    """Wait for a usable DevTools page, including a cold browser start."""
    port_file = Path(profile) / 'DevToolsActivePort'
    deadline = time.monotonic() + timeout
    last_error = 'DevToolsActivePort has not been written'
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f'Headless Chrome exited with code {process.returncode}: {last_error}')
        try:
            port = int(port_file.read_text(encoding='utf-8').splitlines()[0])
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/json', timeout=1) as response:
                pages = json.load(response)
            for page in pages:
                if page.get('type') == 'page' and page.get('webSocketDebuggerUrl'):
                    return page
            last_error = 'DevTools has no debuggable page yet'
        except (OSError, ValueError, IndexError, urllib.error.URLError) as error:
            last_error = str(error)
        # Poll the readiness signal; never restart Chrome or retry a failed tour.
        await asyncio.sleep(.05)
    raise RuntimeError(f'Headless Chrome was not ready within {timeout}s: {last_error}')


@asynccontextmanager
async def chrome():
    """Fresh headless profile, without legacy demo's post-login ready checks."""
    executable = os.environ.get('CHROME_PATH') or str(Path(os.environ.get('PROGRAMFILES', r'C:\Program Files')) / 'Google/Chrome/Application/chrome.exe')
    profile_directory = tempfile.TemporaryDirectory(prefix='social-connected-')
    profile = profile_directory.name
    with tempfile.TemporaryFile(mode='w+b') as chrome_log:
        try:
            async with browser_session(executable, profile, chrome_log) as browser:
                yield browser
        finally:
            await cleanup_profile(profile_directory, sys.exception())


@asynccontextmanager
async def browser_session(executable, profile, chrome_log):
    process = subprocess.Popen([executable, '--headless', '--disable-gpu', '--force-device-scale-factor=1',
                                '--no-first-run', '--no-default-browser-check',
                                '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0',
                                f'--user-data-dir={profile}', '--window-size=1440,900', 'about:blank'],
                               stdout=subprocess.DEVNULL, stderr=chrome_log,
                               start_new_session=os.name != 'nt')
    try:
        page = await wait_chrome_page(profile, process)
        async with websockets.connect(page['webSocketDebuggerUrl'], max_size=16 * 1024 * 1024) as socket:
            browser = ConnectedBrowser(socket)
            await browser.send('Runtime.enable')
            await browser.send('Page.enable')
            await browser.send('Network.enable')
            await browser.send('Network.setBlockedURLs', {
                'urls': ['*://maps.googleapis.com/*', '*://maps.gstatic.com/*'],
            })
            await browser.send('Emulation.setDeviceMetricsOverride', {'width': 1440, 'height': 900, 'deviceScaleFactor': 1, 'mobile': False})
            try:
                yield browser
                assert not browser.errors, f'Uncaught browser exceptions: {browser.errors}'
            finally:
                # Keep the owned parent alive for Windows stop() to terminate its tree.
                if os.name != 'nt':
                    try:
                        await asyncio.wait_for(browser.send('Browser.close'), timeout=3)
                    except (websockets.ConnectionClosed, TimeoutError):
                        pass
    except Exception:
        chrome_log.seek(0, os.SEEK_END)
        chrome_log.seek(max(0, chrome_log.tell() - 8000))
        print('--- Chrome stderr (last 8000 bytes) ---\n' + chrome_log.read().decode('utf-8', errors='replace'), flush=True)
        raise
    finally:
        stop(process)


async def cleanup_profile(directory, failure=None):
    # Directory deletion cannot establish process termination or replace its error.
    for attempt in range(20):
        try:
            directory.cleanup()
            return
        except OSError as error:
            if os.name != 'nt' or error.winerror not in (5, 32) or attempt == 19:
                if failure is not None:
                    failure.add_note(f'Owned profile cleanup also failed: {error}')
                    return
                raise
            await asyncio.sleep(.1)


def stop(process):
    if os.name == 'nt':
        prefix = f'Owned process tree termination not established for PID {process.pid}'
        if process.poll() is not None:
            # Its children may survive, but this numeric PID may already be reused.
            raise RuntimeError(f'{prefix}: parent already exited before tree stop; no PID retarget attempted')
        failures = []
        try:
            result = subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'],
                                    capture_output=True, text=True, timeout=10, check=False)
            diagnostic = f'taskkill exit {result.returncode}; stdout={result.stdout!r}; stderr={result.stderr!r}'
            if result.returncode != 0 or result.stderr.strip():
                failures.append(diagnostic)
        except subprocess.TimeoutExpired as error:
            diagnostic = f'taskkill timed out; stdout={error.stdout!r}; stderr={error.stderr!r}'
            failures.append(diagnostic)
        except OSError as error:
            diagnostic = f'taskkill could not run: {error}'
            failures.append(diagnostic)
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            failures.append(f'parent did not exit within 5s; {diagnostic}')
            try:
                process.kill()  # Best effort on the owned handle, never proof of tree stop.
                process.wait(timeout=5)
            except (OSError, subprocess.TimeoutExpired) as error:
                failures.append(f'parent-only fallback failed: {error}')
        except OSError as error:
            failures.append(f'parent wait failed: {error}; {diagnostic}')
        if failures:
            raise RuntimeError(f'{prefix}: ' + '; '.join(failures))
        return
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait(timeout=5)
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def stop_owned(owned):
    failures = []
    for name, process, logfile in reversed(owned):
        try:
            stop(process)
        except (RuntimeError, OSError, subprocess.TimeoutExpired) as error:
            error.add_note(f'Owned server: {name}')
            failures.append(error)
        finally:
            logfile.close()
    if failures:
        raise ExceptionGroup('Owned server termination failed', failures)


async def main():
    assert urlsplit(BASE_URL).hostname in ('127.0.0.1', 'localhost'), 'Connected runner serves only localhost'
    assert (ROOT / '.next' / 'BUILD_ID').exists(), 'Run the production Next build with the fixture env first'
    node = shutil.which('node')
    assert node, 'Node executable is required'
    for port in (NEXT_PORT, FIXTURE_PORT):
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', port))  # Fail before starting if an unrelated process owns a port.
    environment = {**os.environ, 'FIXTURE_PORT': str(FIXTURE_PORT), 'GATEWAY_UPSTREAM': FIXTURE_URL,
                   'NEXT_PUBLIC_WS_BASE_URL': FIXTURE_URL}
    owned = []
    results = []
    with tempfile.TemporaryDirectory(prefix='social-connected-logs-') as logs:
        try:
            for name, command, url in [
                ('fixture', [node, 'tests/backend-fixture.mjs'], FIXTURE_URL + '/__test/state'),
                ('next', [node, 'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', str(NEXT_PORT)], BASE_URL + '/login'),
            ]:
                logfile = open(Path(logs) / f'{name}.log', 'w', encoding='utf-8')
                process = subprocess.Popen(command, cwd=ROOT, env=environment, stdout=logfile,
                                           stderr=subprocess.STDOUT, start_new_session=os.name != 'nt')
                owned.append((name, process, logfile))
                await wait_http(url, process)
            print(f'Connected fixture regressions: {BASE_URL}; fixture {FIXTURE_URL} (not live Java)', flush=True)
            supported_modules = ['test_connected_posts', 'test_connected_screens', 'test_connected_chat',
                                 'test_connected_chat_requests',
                                 'test_connected_password_reset', 'test_connected_private_media', 'test_connected_proposals',
                                 'test_connected_places', 'test_connected_place_filters', 'test_connected_g2_gate',
                                 'test_connected_share_review', 'test_connected_social_privacy', 'test_connected_profile_access',
                                 'test_connected_fanpage', 'test_connected_sprint2_wiring', 'test_connected_place_attributes', 'test_connected_saved', 'test_connected_admin_dashboard',
                                 'test_connected_assistant']
            modules = sys.argv[1:] or supported_modules
            assert set(modules) <= set(supported_modules), 'Unknown connected test module'
            for name in modules:
                control('/__test/reset', {})
                start = time.monotonic()
                print(f'RUN {name}', flush=True)
                try:
                    module = importlib.import_module(name)
                    print(f'  URLS runner={BASE_URL}; module={getattr(module, "BASE_URL", "shared helper")}; test_next={sys.modules.get("test_next").BASE_URL}', flush=True)
                    for server_name, process, _ in owned:
                        health_url = FIXTURE_URL + '/__test/state' if server_name == 'fixture' else BASE_URL + '/login'
                        print(f'  HEALTH {server_name}: pid={process.pid}; exit={process.poll()}; url={health_url}', flush=True)
                        with urllib.request.urlopen(health_url, timeout=5) as response:
                            print(f'  HEALTH {server_name}: HTTP {response.status}', flush=True)
                    async with chrome() as browser:
                        try:
                            await module.run(browser)
                        except Exception:
                            snapshot = ROOT / 'tests' / f'connected_failure_state_{name}.json'
                            try:
                                snapshot.write_text(json.dumps(control('/__test/state'), ensure_ascii=False, indent=2), encoding='utf-8')
                                print(f'Failure fixture state: {snapshot}', flush=True)
                            except Exception as snapshot_error:
                                print(f'Could not save failure fixture state: {snapshot_error}', flush=True)
                            SCREENSHOTS.mkdir(parents=True, exist_ok=True)
                            await browser.capture(SCREENSHOTS / f'connected_FAIL_{name}.png')
                            raise
                    result = {'test': name, 'status': 'PASS'}
                except Exception as error:
                    result = {'test': name, 'status': 'FAIL', 'error': str(error)}
                result['seconds'] = round(time.monotonic() - start, 2)
                results.append(result)
                print(f"{result['status']} {name}: {result.get('error', '')}", flush=True)
            report = ROOT / 'tests' / 'connected_results.json'
            report.write_text(json.dumps({'base_url': BASE_URL, 'fixture_url': FIXTURE_URL, 'live_java': False,
                                          'results': results}, ensure_ascii=False, indent=2), encoding='utf-8')
            print(f'{sum(r["status"] == "PASS" for r in results)}/{len(results)} groups passed: {report}', flush=True)
            if any(result['status'] == 'FAIL' for result in results):
                raise SystemExit(1)
        except BaseException:
            for name, _, logfile in owned:
                logfile.flush()
                print(f'--- {name} log ---\n' + Path(logfile.name).read_text(encoding='utf-8')[-5000:], flush=True)
            raise
        finally:
            stop_owned(owned)


if __name__ == '__main__':
    cleanup_tests = unittest.defaultTestLoader.loadTestsFromName('test_connected_runner')
    if not unittest.TextTestRunner(verbosity=2).run(cleanup_tests).wasSuccessful():
        raise SystemExit(1)
    asyncio.run(main())
