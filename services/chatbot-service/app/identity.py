"""Shared · gateway caller identity · read the authenticated header before a turn (BR-09)."""

from typing import Annotated

from fastapi import Header, HTTPException


def current_user_id(x_user_id: Annotated[str | None, Header()] = None) -> str:
    if x_user_id is None or not x_user_id.strip():
        raise HTTPException(401, "Authentication required")
    return x_user_id.strip()
