"""Shared · settings · load service endpoints, model configuration and limits at startup."""

from typing import Annotated

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

Price = Annotated[float, Field(ge=0, allow_inf_nan=False)]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore")

    server_port: int = 8097
    eureka_enabled: bool = True
    eureka_uri: str = "http://localhost:8761/eureka/"
    eureka_instance_host: str = ""
    post_service_url: str = ""
    user_service_url: str = ""
    # Shared with api-gateway; signs the identity headers sent to other services. Empty sends X-User-Id only.
    jwt_secret: SecretStr = SecretStr("")

    redis_host: str = "localhost"
    redis_port: int = 6379
    redis_password: SecretStr = SecretStr("")
    chatbot_daily_token_budget: int = Field(default=150_000, gt=0)
    chatbot_message_limit: int = Field(default=2000, gt=0)
    chatbot_history_turns: int = Field(default=8, ge=0, le=24)
    chatbot_history_text_limit: int = Field(default=1200, gt=0)

    gemini_api_key: SecretStr = SecretStr("")
    gemini_chat_model: str = "gemini-3.5-flash-lite"
    gemini_fallback_model: str = "gemini-3.1-flash-lite"
    openai_api_key: SecretStr = SecretStr("")
    openai_chat_model: str = "gpt-4.1-mini"
    # USD per million prompt/completion tokens. Override for deployments using another model.
    chatbot_model_prices: dict[str, tuple[Price, Price]] = Field(
        default_factory=lambda: {
            "gemini-3.5-flash-lite": (0.30, 2.50),
            "gemini-3.1-flash-lite": (0.25, 1.50),
            "gpt-4.1-mini": (0.40, 1.60),
        }
    )
