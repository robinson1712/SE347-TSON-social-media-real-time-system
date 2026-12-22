"""Service settings. Every field is read from the environment variable of the same name (case-insensitive).

Secrets (AI keys, DB password) only ever come from the environment; this object is never logged (NFR-06).
"""

from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import parse_qsl, unquote, urlsplit

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL

SERVICE_ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore")

    server_port: int = 8096

    # Shared with api-gateway; verifies the gateway signature on X-User-Id. Empty disables the check (tests, local).
    jwt_secret: SecretStr = SecretStr("")

    # Database. Local default mirrors the other services; the no-docker "cloud-free" profile passes a JDBC URL
    # (its currentSchema parameter selects the sma_recommendation schema) plus username and password.
    db_host: str = "localhost"
    db_port: int = 5432
    db_user: str = "sma"
    db_password: str = "sma"
    db_name: str = "recommendation_db"
    db_pool_size: int = Field(default=2, ge=1)
    db_max_overflow: int = Field(default=0, ge=0)
    cloud_postgres_jdbc_url: str = ""
    cloud_postgres_username: str = ""
    cloud_postgres_password: str = ""

    # Service discovery. post-service is found through Eureka, and this service registers itself there so the
    # gateway route lb://RECOMMENDATION-SERVICE keeps working.
    eureka_uri: str = "http://localhost:8761/eureka/"
    eureka_enabled: bool = True
    eureka_instance_host: str = ""
    post_service_url: str = ""  # optional fixed address that bypasses Eureka (development, tests)
    post_service_connect_timeout: float = 3.0
    post_service_read_timeout: float = 5.0

    kafka_enabled: bool = True
    kafka_bootstrap_servers: str = "localhost:9092"
    # Opt-in only: background proactive loops hold Postgres transactions/locks across HTTP/LLM/Kafka calls.
    proactive_recommendations_enabled: bool = False

    # AI provider (Strategy: gemini | openai). Without a key nothing new is analysed (aiConfigured=false).
    ai_provider: Literal["gemini", "openai"] = "gemini"
    ai_connect_timeout: float = 5.0
    ai_read_timeout: float = 8.0
    gemini_api_key: str = ""
    gemini_chat_model: str = "gemini-3.5-flash-lite"
    gemini_embedding_model: str = "gemini-embedding-001"
    gemini_embedding_dimensions: int = 768
    openai_api_key: str = ""
    openai_chat_model: str = "gpt-4o-mini"
    openai_embedding_model: str = "text-embedding-3-small"

    # Upper bound of new LLM analyses per request so a first visit with many reviews cannot time out;
    # the rest is analysed on later visits (the response shows analyzedReviews < totalReviews).
    taste_max_new_analyses: int = 15
    # Total time one request may spend on AI calls (shared by every analysis in it). The frontend aborts at 20 s,
    # so 15 s leaves about 5 s for the database, post-service and building the response.
    ai_request_budget_seconds: float = 15.0
    # A claim older than this is considered abandoned (crashed request) and may be taken over.
    taste_analysis_claim_timeout_seconds: int = 300
    # Empty disables the direct-service retrain endpoint. The CLI uses local database access.
    recommendation_retrain_token: SecretStr = SecretStr("")

    def database_url(self) -> URL:
        """SQLAlchemy URL for psycopg 3; the JDBC form of the cloud profile is translated to it."""
        if not self.cloud_postgres_jdbc_url:
            return URL.create(
                "postgresql+psycopg", self.db_user, self.db_password, self.db_host, self.db_port, self.db_name
            )
        parts = urlsplit(self.cloud_postgres_jdbc_url.removeprefix("jdbc:"))
        query = dict(parse_qsl(parts.query))
        schema = query.pop("currentSchema", None)
        if schema:
            query["options"] = f"-c search_path={schema}"
        return URL.create(
            "postgresql+psycopg",
            self.cloud_postgres_username,
            self.cloud_postgres_password,
            parts.hostname,
            parts.port or 5432,
            unquote(parts.path.lstrip("/")),
            query,
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
