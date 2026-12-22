"""Shared · public turn errors · carry service failure codes to the chat API."""

from enum import StrEnum


class ErrorCode(StrEnum):
    INVALID_MESSAGE = "INVALID_MESSAGE"
    AI_NOT_CONFIGURED = "AI_NOT_CONFIGURED"
    QUOTA_EXCEEDED = "QUOTA_EXCEEDED"
    AI_PROVIDER_ERROR = "AI_PROVIDER_ERROR"
    AI_TIMEOUT = "AI_TIMEOUT"
    SERVICE_UNAVAILABLE = "SERVICE_UNAVAILABLE"
    AI_UNAVAILABLE = "AI_UNAVAILABLE"
    TURN_IN_PROGRESS = "TURN_IN_PROGRESS"


class ChatError(Exception):
    def __init__(self, code: ErrorCode) -> None:
        self.code = code
        super().__init__(code)


class DataUnavailableError(Exception):
    """A downstream read failed or its response could not be used."""
