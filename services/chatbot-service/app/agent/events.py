"""Agent · turn progress data · passed to the chat layer while tools run."""

from dataclasses import dataclass
from typing import Any, Literal


@dataclass(frozen=True)
class ProgressEvent:
    name: Literal["status", "places", "comparison", "location_required"]
    data: dict[str, Any]
