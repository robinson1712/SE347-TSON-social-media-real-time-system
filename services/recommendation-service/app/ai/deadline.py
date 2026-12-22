"""Request-scoped time budget for AI work.

The frontend aborts a request after 20 s, but one request can need many sequential AI calls (up to
``taste_max_new_analyses`` reviews, each an extract plus an embed, each with its own retries). A service entry
point opens ``ai_deadline`` once; every AI step below it asks ``remaining_seconds`` and stops starting new work
when the budget is spent, so the response still arrives in time with whatever was analysed so far.

A ``ContextVar`` carries the deadline without threading a parameter through every layer. FastAPI runs sync
endpoints in a worker thread, so the scope must be opened inside the service method (that thread), not in
async middleware. ``None`` means "no scope": background paths (e.g. proactive jobs) keep their old behaviour.
"""

import time
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

# Module-level so tests can replace it with a fake clock.
now = time.monotonic

_deadline: ContextVar[float | None] = ContextVar("ai_deadline", default=None)


@contextmanager
def ai_deadline(seconds: float) -> Iterator[None]:
    """Allows AI work ``seconds`` from now. A nested scope can only tighten, never extend, the outer one."""
    new = now() + seconds
    outer = _deadline.get()
    token = _deadline.set(new if outer is None else min(outer, new))
    try:
        yield
    finally:
        _deadline.reset(token)


def remaining_seconds() -> float | None:
    """Seconds left in the active scope (may be <= 0), or None when no scope is active."""
    deadline = _deadline.get()
    return None if deadline is None else deadline - now()
