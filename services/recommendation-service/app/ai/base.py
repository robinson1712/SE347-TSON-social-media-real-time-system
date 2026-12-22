"""Vendor-neutral AI contracts (Strategy).

Pattern and reason: several vendors (Gemini, OpenAI) must be interchangeable via ``AI_PROVIDER``, and tests need a
deterministic stand-in that costs nothing. Each real implementation is also an Adapter: it translates these
vendor-neutral calls into the vendor's HTTP request and unwraps the vendor's reply.
"""

from dataclasses import dataclass
from typing import Protocol


class AiProviderError(Exception):
    """An AI call failed or answered with something unusable. Messages never contain review text or keys (NFR-06)."""


@dataclass(frozen=True)
class AttributeOption:
    """One official attribute (id + display name) the model may attach an opinion to."""

    id: str
    name: str


class AspectExtractor(Protocol):
    """Asks an LLM for the aspects a review talks about (aspect-based sentiment analysis).

    Implementations return the model's raw JSON text. Parsing and validating it is vendor-independent and lives in
    ``app.analysis.parser``, so the same safeguards cover every provider.
    """

    @property
    def configured(self) -> bool:
        """False when no API key is set: callers must then not call ``extract`` nor invent results."""
        ...

    @property
    def provider(self) -> str: ...

    @property
    def model(self) -> str: ...

    def extract(self, review_content: str, category_attributes: list[AttributeOption]) -> str:
        """``review_content`` is the ONLY user-derived data allowed to leave the service (NFR-10).

        Raises ``AiProviderError`` when the vendor call fails.
        """
        ...


class IdentityHintDetector(Protocol):
    """Asks an LLM for raw JSON describing potentially identifying details in a review."""

    @property
    def configured(self) -> bool: ...

    def detect(self, review_content: str) -> str:
        """Send only the review content as caller data (NFR-10). Raise AiProviderError on vendor failure."""
        ...


class EmbeddingProvider(Protocol):
    """Text embeddings, for the same reason as ``AspectExtractor``."""

    @property
    def configured(self) -> bool: ...

    @property
    def model(self) -> str: ...

    def embed(self, text: str) -> list[float]:
        """``text`` is review content or an aspect label; never an identifier of a person (NFR-10).

        Raises ``AiProviderError`` when the vendor call fails.
        """
        ...
