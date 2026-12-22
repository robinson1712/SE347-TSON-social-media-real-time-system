"""Adapters over OpenAI (chat completions and embeddings)."""

import httpx

from app.ai import privacy_prompt, prompt
from app.ai.base import AiProviderError, AttributeOption
from app.ai.http import embedding_values, post_json
from app.config import Settings

BASE_URL = "https://api.openai.com/v1"


def _complete_json(client: httpx.Client, settings: Settings, system: str, content: str) -> str:
    # Luồng: 1. Gửi chỉ dẫn và dữ liệu vào OpenAI. 2. Lấy văn bản JSON từ phản hồi.
    # Bước 1: OpenAI nhận chỉ dẫn hệ thống và dữ liệu trong hai vai trò riêng biệt.
    body = {
        "model": settings.openai_chat_model,
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": content},
        ],
    }
    reply = post_json(
        client,
        "OpenAI",
        f"{BASE_URL}/chat/completions",
        {"Authorization": f"Bearer {settings.openai_api_key}"},
        body,
    )
    # Bước 2: Lấy văn bản để lớp phân tích kiểm tra kết quả.
    try:
        text = reply["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as missing:
        raise AiProviderError("OpenAI returned no message content") from missing
    if not isinstance(text, str):
        raise AiProviderError("OpenAI returned no message content")
    return text


class OpenAiAspectExtractor:
    """Uses ``json_object`` response mode (the system prompt spells out the exact JSON shape)."""

    def __init__(self, client: httpx.Client, settings: Settings) -> None:
        self._client = client
        self._settings = settings

    @property
    def configured(self) -> bool:
        return bool(self._settings.openai_api_key.strip())

    @property
    def provider(self) -> str:
        return "openai"

    @property
    def model(self) -> str:
        return self._settings.openai_chat_model

    def extract(self, review_content: str, category_attributes: list[AttributeOption]) -> str:
        return _complete_json(
            self._client,
            self._settings,
            prompt.SYSTEM,
            prompt.user_message(review_content, category_attributes),
        )


class OpenAiIdentityHintDetector:
    def __init__(self, client: httpx.Client, settings: Settings) -> None:
        self._client = client
        self._settings = settings

    @property
    def configured(self) -> bool:
        return bool(self._settings.openai_api_key.strip())

    def detect(self, review_content: str) -> str:
        return _complete_json(self._client, self._settings, privacy_prompt.SYSTEM, review_content)


class OpenAiEmbeddingProvider:
    def __init__(self, client: httpx.Client, settings: Settings) -> None:
        self._client = client
        self._settings = settings

    @property
    def configured(self) -> bool:
        return bool(self._settings.openai_api_key.strip())

    @property
    def model(self) -> str:
        return self._settings.openai_embedding_model

    def embed(self, text: str) -> list[float]:
        reply = post_json(
            self._client,
            "OpenAI",
            f"{BASE_URL}/embeddings",
            {"Authorization": f"Bearer {self._settings.openai_api_key}"},
            {"model": self._settings.openai_embedding_model, "input": text},
        )
        try:
            values = reply["data"][0]["embedding"]
        except (KeyError, IndexError, TypeError) as missing:
            raise AiProviderError("Embedding reply had no vector") from missing
        return embedding_values(values)
