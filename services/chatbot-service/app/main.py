"""Composition · app wiring.

Bước 1: Open the HTTP and Redis clients and wire the agent.
Bước 2: Register and warm downstream discovery.
Bước 3: Stop discovery and release clients at shutdown.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import partial

import httpx
from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from redis.asyncio import Redis

from app import eureka
from app.agent.loop import Agent
from app.chat.router import chat_validation_error, router
from app.clients.http import ServiceReader
from app.clients.post_service import PostService
from app.config import Settings
from app.gateway_trust import GatewayTrust
from app.llm.base import ChatModel
from app.llm.decorators import CostTracking, Fallback, Retry
from app.llm.gemini import GeminiChat
from app.llm.openai import OpenAIChat
from app.quota.budget import TokenBudget
from app.safety.chain import Chain
from app.safety.input_filters import DailyBudget, HistorySanitizer, MessageLength
from app.safety.output_filters import GroundedNumbers, PlaceLinks, PlaceMentions, ReviewAttribution, ScopeAndLeakGuard
from app.tools.base import ToolRegistry
from app.tools.compare_places import ComparePlaces
from app.tools.my_location import MyLocation
from app.tools.my_reviews import MyReviews
from app.tools.place_details import PlaceDetails
from app.tools.search_places import SearchPlaces


def _model(settings: Settings, http: httpx.AsyncClient) -> ChatModel | None:
    gemini_key = settings.gemini_api_key.get_secret_value().strip()
    if not gemini_key:
        return None
    primary = GeminiChat(http, gemini_key, settings.gemini_chat_model)
    alternatives: list[ChatModel] = []
    fallback = settings.gemini_fallback_model.strip()
    if fallback and fallback != settings.gemini_chat_model:
        alternatives.append(GeminiChat(http, gemini_key, fallback))
    if key := settings.openai_api_key.get_secret_value().strip():
        alternatives.append(OpenAIChat(http, key, settings.openai_chat_model))
    model: ChatModel = Retry(primary, retry_timeouts=not alternatives)
    if alternatives:
        # NFR-06: fail over on timeout within the turn deadline, without logging request content.
        backups = [Retry(item, retry_timeouts=False) for item in alternatives]
        model = Fallback(model, backups[0], *backups[1:], cooldown=300)
    return CostTracking(model, settings.chatbot_model_prices)


def create_app(
    settings: Settings | None = None,
    *,
    chat_model: ChatModel | None = None,
    redis_client: Redis | None = None,
    service_transport: httpx.AsyncBaseTransport | None = None,
) -> FastAPI:
    settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        async with (
            httpx.AsyncClient(timeout=httpx.Timeout(5, connect=3), transport=service_transport) as downstream,
            httpx.AsyncClient(timeout=httpx.Timeout(20, connect=5)) as providers,
            Redis(
                host=settings.redis_host,
                port=settings.redis_port,
                password=settings.redis_password.get_secret_value() or None,
                socket_timeout=2,
                socket_connect_timeout=2,
            ) as redis,
        ):
            directory = eureka.ServiceDirectory(settings, downstream)
            secret = settings.jwt_secret.get_secret_value()
            trust = GatewayTrust(secret) if secret.strip() else None
            post = PostService(
                ServiceReader(downstream, partial(directory.resolve, "POST-SERVICE", settings.post_service_url), trust),
                ServiceReader(downstream, partial(directory.resolve, "USER-SERVICE", settings.user_service_url), trust),
            )
            model = chat_model or _model(settings, providers)
            details = PlaceDetails(post)
            tools = ToolRegistry(
                SearchPlaces(post),
                details,
                MyReviews(post),
                MyLocation(post),
                ComparePlaces(details),
            )
            app.state.chat_inputs = Chain(
                MessageLength(settings.chatbot_message_limit),
                DailyBudget(
                    TokenBudget(
                        redis_client if redis_client is not None else redis, settings.chatbot_daily_token_budget
                    )
                ),
                HistorySanitizer(settings.chatbot_history_turns, settings.chatbot_history_text_limit),
            )
            app.state.chat_agent = (
                Agent(
                    model,
                    tools,
                    Chain(PlaceLinks(), ScopeAndLeakGuard(), GroundedNumbers(), PlaceMentions(), ReviewAttribution()),
                )
                if model
                else None
            )
            registration = await eureka.register(settings) if settings.eureka_enabled else None
            directory.start(
                {
                    "POST-SERVICE": settings.post_service_url,
                    "USER-SERVICE": settings.user_service_url,
                }
            )
            try:
                yield
            finally:
                await directory.stop()
                if registration is not None:
                    await registration.stop()

    app = FastAPI(title="chatbot-service", lifespan=lifespan, openapi_url="/v3/api-docs")
    app.add_exception_handler(RequestValidationError, chat_validation_error)
    app.include_router(router)

    @app.get("/actuator/health")
    def health() -> dict[str, str]:
        return {"status": "UP"}

    @app.get("/actuator/info")
    def info() -> dict[str, str]:
        return {}

    return app
