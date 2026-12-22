"""Adapters over Google Gemini (``generateContent`` and ``embedContent``)."""

from typing import Any

import httpx

from app.ai import privacy_prompt, prompt
from app.ai.base import AiProviderError, AttributeOption
from app.ai.http import embedding_values, post_json
from app.config import Settings

BASE_URL = "https://generativelanguage.googleapis.com/v1beta"

# Gemini's JSON mode with a response schema: the reply is already shaped like our contract.
_RESPONSE_SCHEMA: dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "aspects": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "aspect": {"type": "STRING"},
                    "attributeId": {"type": "STRING", "nullable": True},
                    "sentiment": {"type": "NUMBER"},
                    "evidence": {"type": "STRING"},
                },
                "required": ["aspect", "sentiment", "evidence"],
            },
        }
    },
    "required": ["aspects"],
}

_PRIVACY_SCHEMA: dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "hints": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "kind": {"type": "STRING"},
                    "evidence": {"type": "STRING"},
                },
                "required": ["kind", "evidence"],
            },
        }
    },
    "required": ["hints"],
}


def _generate_json(client: httpx.Client, settings: Settings, system: str, content: str, schema: dict[str, Any]) -> str:
    # Luồng: 1. Gửi chỉ dẫn và dữ liệu vào Gemini. 2. Lấy văn bản JSON từ phản hồi.
    # Bước 1: Gemini nhận chỉ dẫn hệ thống, dữ liệu riêng biệt và schema cho phản hồi.
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": content}]}],
        "generationConfig": {
            "temperature": 0,
            "responseMimeType": "application/json",
            "responseSchema": schema,
        },
    }
    reply = post_json(
        client,
        "Gemini",
        f"{BASE_URL}/models/{settings.gemini_chat_model}:generateContent",
        {"x-goog-api-key": settings.gemini_api_key},
        body,
    )
    # Bước 2: Bỏ qua các phần suy luận (thought) trước khi ghép văn bản JSON trả về.
    try:
        parts = reply["candidates"][0]["content"]["parts"]
        if not isinstance(parts, list):
            raise TypeError("Gemini parts must be a list")
        chunks: list[str] = []
        for part in parts:
            if not isinstance(part, dict):
                raise TypeError("Gemini part must be an object")
            if part.get("thought"):
                continue
            chunk = part.get("text")
            if isinstance(chunk, str):
                chunks.append(chunk)
    except (KeyError, IndexError, TypeError) as missing:
        raise AiProviderError("Gemini returned no text candidate") from missing
    text = "".join(chunks)
    if not text.strip():
        raise AiProviderError("Gemini returned no text candidate")
    return text


class GeminiAspectExtractor:
    def __init__(self, client: httpx.Client, settings: Settings) -> None:
        self._client = client
        self._settings = settings

    @property
    def configured(self) -> bool:
        return bool(self._settings.gemini_api_key.strip())

    @property
    def provider(self) -> str:
        return "gemini"

    @property
    def model(self) -> str:
        return self._settings.gemini_chat_model

    def extract(self, review_content: str, category_attributes: list[AttributeOption]) -> str:
        return _generate_json(
            self._client,
            self._settings,
            prompt.SYSTEM,
            prompt.user_message(review_content, category_attributes),
            _RESPONSE_SCHEMA,
        )


class GeminiIdentityHintDetector:
    def __init__(self, client: httpx.Client, settings: Settings) -> None:
        self._client = client
        self._settings = settings

    @property
    def configured(self) -> bool:
        return bool(self._settings.gemini_api_key.strip())

    def detect(self, review_content: str) -> str:
        return _generate_json(self._client, self._settings, privacy_prompt.SYSTEM, review_content, _PRIVACY_SCHEMA)


class GeminiEmbeddingProvider:
    def __init__(self, client: httpx.Client, settings: Settings) -> None:
        self._client = client
        self._settings = settings

    @property
    def configured(self) -> bool:
        return bool(self._settings.gemini_api_key.strip())

    @property
    def model(self) -> str:
        return self._settings.gemini_embedding_model

    def embed(self, text: str) -> list[float]:
        # outputDimensionality keeps vectors small (storage, cosine cost); all vectors share one size.
        body = {
            "model": f"models/{self._settings.gemini_embedding_model}",
            "content": {"parts": [{"text": text}]},
            "outputDimensionality": self._settings.gemini_embedding_dimensions,
        }
        reply = post_json(
            self._client,
            "Gemini",
            f"{BASE_URL}/models/{self._settings.gemini_embedding_model}:embedContent",
            {"x-goog-api-key": self._settings.gemini_api_key},
            body,
        )
        return embedding_values(reply.get("embedding", {}).get("values") if isinstance(reply, dict) else None)
