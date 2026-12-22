"""Safety · Chain of Responsibility · run input or output handlers in order."""

from abc import ABC, abstractmethod


class Handler[T](ABC):
    @abstractmethod
    async def handle(self, context: T) -> None:
        """Validate or update the context consumed by the next handler."""


class Chain[T]:
    def __init__(self, *handlers: Handler[T]) -> None:
        self._handlers = handlers

    async def run(self, context: T) -> None:
        for handler in self._handlers:
            await handler.handle(context)
