"""Caller identity. The gateway validates the JWT and sets X-User-Id; this service never parses tokens.

BR-09: every endpoint works on the caller's own profile only, so the user id is taken from this header and from
nowhere else (never from a path or query parameter).
"""

from typing import Annotated

from fastapi import Header

from app.errors import UnauthorizedError


def current_user_id(x_user_id: Annotated[str | None, Header()] = None) -> str:
    if x_user_id is None or not x_user_id.strip():
        raise UnauthorizedError()
    return x_user_id.strip()
