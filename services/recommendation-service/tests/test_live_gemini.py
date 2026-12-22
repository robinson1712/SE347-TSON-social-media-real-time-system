"""AC11: a real Gemini round trip. Skipped unless GEMINI_API_KEY is set (run it deliberately; it costs a few calls)."""

import os

import httpx
import pytest

from app.ai.base import AttributeOption
from app.ai.gemini import GeminiAspectExtractor, GeminiEmbeddingProvider
from app.analysis import parser
from app.config import Settings

pytestmark = [
    pytest.mark.live,
    pytest.mark.skipif(not os.environ.get("GEMINI_API_KEY"), reason="GEMINI_API_KEY is not set"),
]

REVIEW = "Nhạc to quá, không học được, nhưng cà phê ngon"
CATALOG = [
    AttributeOption("quiet-space", "Không gian yên tĩnh"),
    AttributeOption("drink-quality", "Chất lượng đồ uống"),
]


def test_gemini_extracts_validated_aspects_from_a_real_review() -> None:
    extractor = GeminiAspectExtractor(httpx.Client(timeout=60), Settings())

    aspects = parser.parse(extractor.extract(REVIEW, CATALOG), REVIEW, CATALOG)

    assert aspects, "the model returned no valid aspect"
    assert all(a.evidence in REVIEW for a in aspects)
    by_attribute = {a.attribute_id: a for a in aspects if a.attribute_id}
    if "drink-quality" in by_attribute:
        assert by_attribute["drink-quality"].sentiment > 0


def test_gemini_embeddings_have_the_configured_size_and_similar_labels_are_close() -> None:
    settings = Settings()
    provider = GeminiEmbeddingProvider(httpx.Client(timeout=60), settings)

    from app.vectors import cosine

    socket, power = provider.embed("ổ cắm"), provider.embed("ổ điện")
    assert len(socket) == settings.gemini_embedding_dimensions
    assert cosine(socket, power) > cosine(socket, provider.embed("giá cả"))
