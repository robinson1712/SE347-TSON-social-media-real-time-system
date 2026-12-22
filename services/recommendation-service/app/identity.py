"""Caller identity. The gateway validates the JWT and sets X-User-Id (signed with X-Gateway-Auth); this service never
parses tokens.

BR-09: every endpoint works on the caller's own profile only, so the user id is taken from this header and from
nowhere else (never from a path or query parameter). PB-38: when JWT_SECRET is configured the header is accepted only
with a valid gateway signature, so a caller reaching the service port directly cannot impersonate another user.
"""

from typing import Annotated

from fastapi import Header, Request

from app.errors import UnauthorizedError


def current_user_id(
    request: Request,
    x_user_id: Annotated[str | None, Header()] = None,
    x_user_roles: Annotated[str | None, Header()] = None,
    x_gateway_auth: Annotated[str | None, Header()] = None,
    x_gateway_timestamp: Annotated[str | None, Header()] = None,
) -> str:
    if x_user_id is None or not x_user_id.strip():
        raise UnauthorizedError()
    trust = getattr(request.app.state, "gateway_trust", None)
    # Verify the raw header values: the gateway signs exactly what it sent.
    if trust is not None and not trust.verify(x_user_id, x_user_roles, x_gateway_timestamp, x_gateway_auth):
        raise UnauthorizedError()
    return x_user_id.strip()
