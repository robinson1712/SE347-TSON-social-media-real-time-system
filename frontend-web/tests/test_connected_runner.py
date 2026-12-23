"""Execute actual cleanup functions with fake process/OS boundaries; never kill a process."""
import ast
from pathlib import Path
import subprocess
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock


SOURCE = Path(__file__).with_name('run_connected.py')
SIGNALS = SimpleNamespace(SIGTERM=15, SIGKILL=9)


class Process:
    pid = 12345

    def __init__(self, returncode=None, waits=(), kill_error=None):
        self.returncode = returncode
        self.waits = list(waits)
        self.kill_error = kill_error
        self.child_alive = True
        self.wait_calls = []
        self.kill_calls = 0

    def poll(self):
        return self.returncode

    def wait(self, timeout):
        self.wait_calls.append(timeout)
        result = self.waits.pop(0) if self.waits else 0
        if isinstance(result, Exception):
            raise result
        self.returncode = result
        return result

    def kill(self):
        self.kill_calls += 1
        if self.kill_error:
            raise self.kill_error
        self.returncode = -9  # Parent-only fallback cannot establish child termination.


def load_cleanup(platform='nt'):
    # Isolate the production function bodies without importing/starting the browser runner.
    names = {'stop', 'stop_owned', 'cleanup_profile'}
    module = ast.Module(body=[node for node in ast.parse(SOURCE.read_text(encoding='utf-8')).body
                              if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in names], type_ignores=[])
    boundary = SimpleNamespace(
        os=SimpleNamespace(name=platform, killpg=Mock()),
        subprocess=SimpleNamespace(run=Mock(), DEVNULL=subprocess.DEVNULL, TimeoutExpired=subprocess.TimeoutExpired),
        asyncio=SimpleNamespace(sleep=AsyncMock()), signal=SIGNALS,
    )
    namespace = vars(boundary).copy()
    exec(compile(module, str(SOURCE), 'exec'), namespace)
    return SimpleNamespace(**namespace), boundary


def tree_result(boundary, process, code=0, stdout='tree stopped', stderr=''):
    def run(command, **options):
        process.returncode = 0
        if code == 0 and not stderr:
            process.child_alive = False
        return subprocess.CompletedProcess(command, code, stdout, stderr)
    boundary.subprocess.run.side_effect = run


class StopTests(unittest.TestCase):
    def test_windows_success_requires_exact_owned_tree_command_and_captured_result(self):
        cleanup, boundary = load_cleanup()
        process = Process()
        tree_result(boundary, process)
        cleanup.stop(process)
        boundary.subprocess.run.assert_called_once_with(
            ['taskkill', '/PID', '12345', '/T', '/F'], capture_output=True, text=True, timeout=10, check=False)
        self.assertFalse(process.child_alive)
        self.assertEqual(process.wait_calls, [5])
        self.assertEqual(process.kill_calls, 0)

    def test_partial_nonzero_tree_failure_survives_parent_exit_with_diagnostics(self):
        cleanup, boundary = load_cleanup()
        process = Process()
        tree_result(boundary, process, 128, 'parent stopped; child 54321 remains', 'Access denied for owned child')
        with self.assertRaisesRegex(RuntimeError, 'Owned process tree termination not established.*12345') as raised:
            cleanup.stop(process)
        for detail in ('128', 'parent stopped; child 54321 remains', 'Access denied for owned child'):
            self.assertIn(detail, str(raised.exception))
        self.assertEqual(process.returncode, 0)
        self.assertTrue(process.child_alive)

    def test_already_exited_parent_never_proves_children_gone_or_targets_reused_pid(self):
        cleanup, boundary = load_cleanup()
        process = Process(returncode=0)
        with self.assertRaisesRegex(RuntimeError, 'parent already exited'):
            cleanup.stop(process)
        boundary.subprocess.run.assert_not_called()
        self.assertTrue(process.child_alive)

    def test_parent_only_fallback_cannot_mask_nonzero_tree_failure(self):
        cleanup, boundary = load_cleanup()
        process = Process(waits=[subprocess.TimeoutExpired('parent', 5), 0])
        tree_result(boundary, process, 1, 'partial tree stop', 'child still alive')
        with self.assertRaisesRegex(RuntimeError, 'partial tree stop.*child still alive'):
            cleanup.stop(process)
        self.assertEqual(process.kill_calls, 1)
        self.assertTrue(process.child_alive)
        self.assertEqual(process.wait_calls, [5, 5])

    def test_successful_tree_command_with_parent_wait_timeout_is_not_success(self):
        cleanup, boundary = load_cleanup()
        process = Process(waits=[subprocess.TimeoutExpired('parent', 5), 0])
        tree_result(boundary, process)
        with self.assertRaisesRegex(RuntimeError, 'parent did not exit'):
            cleanup.stop(process)
        self.assertEqual(process.kill_calls, 1)

    def test_stderr_even_with_zero_exit_cannot_confirm_tree_stop(self):
        cleanup, boundary = load_cleanup()
        process = Process()
        tree_result(boundary, process, 0, 'partial success', 'owned child termination failed')
        with self.assertRaisesRegex(RuntimeError, 'owned child termination failed'):
            cleanup.stop(process)
        self.assertTrue(process.child_alive)

    def test_taskkill_start_and_timeout_failures_preserve_diagnostics(self):
        for failure in (OSError('taskkill could not start'), subprocess.TimeoutExpired('taskkill', 10, output='partial output', stderr='timeout detail')):
            with self.subTest(failure=failure):
                cleanup, boundary = load_cleanup()
                boundary.subprocess.run.side_effect = failure
                with self.assertRaisesRegex(RuntimeError, 'Owned process tree termination not established') as raised:
                    cleanup.stop(Process())
                if isinstance(failure, subprocess.TimeoutExpired):
                    self.assertIn('partial output', str(raised.exception))
                    self.assertIn('timeout detail', str(raised.exception))
                else:
                    self.assertIn('taskkill could not start', str(raised.exception))

    def test_parent_fallback_errors_do_not_replace_tree_failure(self):
        cleanup, boundary = load_cleanup()
        process = Process(waits=[subprocess.TimeoutExpired('parent', 5)], kill_error=OSError('parent kill denied'))
        tree_result(boundary, process, 128, 'partial tree stop', 'child denied')
        with self.assertRaisesRegex(RuntimeError, 'partial tree stop.*parent kill denied'):
            cleanup.stop(process)

    def test_owned_server_cleanup_continues_after_tree_failure_and_closes_logs(self):
        cleanup, boundary = load_cleanup()
        first, second = Process(), Process()
        second.pid = 23456
        logs = [SimpleNamespace(close=Mock()), SimpleNamespace(close=Mock())]

        def run(command, **options):
            return subprocess.CompletedProcess(command, 128 if command[2] == '23456' else 0, 'tree diagnostic', '')

        boundary.subprocess.run.side_effect = run
        with self.assertRaises(ExceptionGroup) as raised:
            cleanup.stop_owned([('fixture', first, logs[0]), ('next', second, logs[1])])
        self.assertIn('128', str(raised.exception.exceptions[0]))
        self.assertEqual([call.args[0][2] for call in boundary.subprocess.run.call_args_list], ['23456', '12345'])
        for log in logs:
            log.close.assert_called_once()

    def test_nonwindows_keeps_owned_process_group_semantics(self):
        for waits, expected in [([], [SIGNALS.SIGTERM, SIGNALS.SIGKILL]), ([subprocess.TimeoutExpired('parent', 5), 0], [SIGNALS.SIGTERM, SIGNALS.SIGKILL, SIGNALS.SIGKILL])]:
            with self.subTest(waits=waits):
                cleanup, boundary = load_cleanup('posix')
                process = Process(waits=waits)
                cleanup.stop(process)
                self.assertEqual([call.args for call in boundary.os.killpg.call_args_list], [(12345, value) for value in expected])
                boundary.subprocess.run.assert_not_called()
                self.assertEqual(process.kill_calls, 0)

    def test_nonwindows_missing_owned_group_is_already_stopped(self):
        cleanup, boundary = load_cleanup('posix')
        boundary.os.killpg.side_effect = ProcessLookupError()
        cleanup.stop(Process(returncode=0))
        boundary.subprocess.run.assert_not_called()


class ProfileTests(unittest.IsolatedAsyncioTestCase):
    async def test_transient_windows_profile_locks_remain_bounded(self):
        for code in (5, 32):
            with self.subTest(code=code):
                cleanup, boundary = load_cleanup()
                error = OSError('locked profile')
                error.winerror = code
                directory = SimpleNamespace(cleanup=Mock(side_effect=[error, error, None]))
                await cleanup.cleanup_profile(directory)
                self.assertEqual(directory.cleanup.call_count, 3)
                self.assertEqual(boundary.asyncio.sleep.await_count, 2)
                boundary.asyncio.sleep.assert_awaited_with(.1)

    async def test_exhausted_profile_lock_propagates(self):
        cleanup, boundary = load_cleanup()
        error = OSError('profile still locked')
        error.winerror = 32
        directory = SimpleNamespace(cleanup=Mock(side_effect=error))
        with self.assertRaises(OSError) as raised:
            await cleanup.cleanup_profile(directory)
        self.assertIs(raised.exception, error)
        self.assertEqual(directory.cleanup.call_count, 20)
        self.assertEqual(boundary.asyncio.sleep.await_count, 19)

    async def test_unrelated_or_nonwindows_profile_error_is_not_retried(self):
        for platform, code in [('nt', 87), ('posix', 32)]:
            with self.subTest(platform=platform, code=code):
                cleanup, boundary = load_cleanup(platform)
                error = OSError('unrelated cleanup error')
                error.winerror = code
                with self.assertRaises(OSError):
                    await cleanup.cleanup_profile(SimpleNamespace(cleanup=Mock(side_effect=error)))
                boundary.asyncio.sleep.assert_not_awaited()

    async def test_profile_error_does_not_mask_active_tree_termination_failure(self):
        cleanup, boundary = load_cleanup()
        tree_error = RuntimeError('Owned process tree termination not established: taskkill exit 128')
        profile_error = OSError('profile locked after failed tree stop')
        profile_error.winerror = 87
        with self.assertRaises(RuntimeError) as raised:
            try:
                raise tree_error
            finally:
                await cleanup.cleanup_profile(SimpleNamespace(cleanup=Mock(side_effect=profile_error)), tree_error)
        self.assertIs(raised.exception, tree_error)
        self.assertIn('profile locked after failed tree stop', '\n'.join(tree_error.__notes__))


if __name__ == '__main__':
    unittest.main(verbosity=2)
