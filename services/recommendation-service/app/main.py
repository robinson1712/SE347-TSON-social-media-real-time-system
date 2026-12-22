"""Application wiring.

Bước 1: Prepare the database and HTTP clients.
Bước 2: Compose the services and routes.
Bước 3: Run discovery and workers for the app lifespan.
"""

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timedelta
from threading import Event
from typing import Any

import httpx
from fastapi import FastAPI

from app import access_log, eureka, gateway_trust, migrations
from app.ai import build_identity_hint_detector, build_providers
from app.ai.base import AspectExtractor, EmbeddingProvider
from app.ai.http import make_client
from app.analysis.canonicalizer import AspectCanonicalizer
from app.analysis.claims import AnalysisClaims
from app.analysis.service import ReviewAnalysisService
from app.analysis.store import AnalysisStore
from app.client.post_service import PostTasteClient, TasteInputSource
from app.client.proactive_kafka import ProactiveKafka
from app.client.recommendation_inputs import (
    PlaceInputSource,
    PostRecommendationClient,
    RelationshipSource,
    UserRecommendationClient,
)
from app.config import Settings, get_settings
from app.db import SessionFactory, make_engine, make_session_factory
from app.errors import install_error_handlers
from app.recommendations.candidates import Composite, Friends, Nearby, NewPlaces, Quality, TasteMatch
from app.recommendations.place_profiles import PlaceProfiles
from app.recommendations.proactive import PLACE_MODERATION, POST_CREATED, ProactiveRecommendations, TopicDispatcher
from app.recommendations.proactive_store import ProactiveStore
from app.recommendations.router import router as recommendation_router
from app.recommendations.service import RecommendationService
from app.recommendations.store import RecommendationStore
from app.review_assist.privacy import ReviewPrivacyService
from app.review_assist.router import router as review_assist_router
from app.review_assist.service import ReviewAssistService
from app.taste.router import router as taste_router
from app.taste.service import TasteProfileService
from app.training.logistic import fit_weights
from app.training.postgres import ActiveModelCache, PostgresTrainingStore
from app.training.router import router as training_router
from app.training.service import TrainingService

log = logging.getLogger(__name__)


def compose_training(sessions: SessionFactory) -> tuple[TrainingService, ActiveModelCache]:
    store = PostgresTrainingStore(sessions)
    cache = ActiveModelCache(store)
    return TrainingService(store, fit_weights, cache.invalidate), cache


def create_app(
    settings: Settings | None = None,
    *,
    ai: tuple[AspectExtractor, EmbeddingProvider] | None = None,
    post_service: TasteInputSource | None = None,
    place_input: PlaceInputSource | None = None,
    relationships: RelationshipSource | None = None,
) -> FastAPI:
    """Production wires service clients and providers. Tests can supply fakes at those boundaries."""
    settings = settings or get_settings()
    access_log.install()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Luồng: 1. Chuẩn bị DB và client. 2. Khởi tạo dịch vụ. 3. Chạy và dọn tài nguyên khi dừng.
        # Bước 1: Dùng cùng HTTP client cho các adapter AI trong vòng đời ứng dụng.
        migrations.upgrade_to_head(settings.database_url())  # like Flyway: schema is current before serving
        engine = make_engine(
            settings.database_url(),
            pool_size=settings.db_pool_size,
            max_overflow=settings.db_max_overflow,
        )
        sessions = make_session_factory(engine)
        ai_http = make_client(settings)
        extractor, embeddings = ai or build_providers(settings, ai_http)
        post_http = httpx.Client(
            timeout=httpx.Timeout(settings.post_service_read_timeout, connect=settings.post_service_connect_timeout)
        )
        directory = eureka.ServiceDirectory(settings, post_http)

        # Bước 2: Gắn dịch vụ vào app, trong đó cảnh báo nhận dạng chỉ cần adapter AI.
        canonicalizer = AspectCanonicalizer(sessions, embeddings)
        claims = AnalysisClaims(sessions, timedelta(seconds=settings.taste_analysis_claim_timeout_seconds))
        analysis = ReviewAnalysisService(
            extractor, embeddings, canonicalizer, AnalysisStore(sessions), claims, settings.taste_max_new_analyses
        )
        taste_input = post_service or PostTasteClient(post_http, directory.post_service_url)
        post_catalog = PostRecommendationClient(post_http, directory.post_service_url, app.state.gateway_trust)
        app.state.review_assist_service = ReviewAssistService(extractor, post_catalog, taste_input)
        app.state.review_privacy_service = ReviewPrivacyService(build_identity_hint_detector(settings, ai_http))
        catalog = place_input or post_catalog
        relationship_input = relationships or UserRecommendationClient(
            post_http, lambda: directory.resolve("USER-SERVICE")
        )
        app.state.sessions = sessions
        taste = TasteProfileService(
            taste_input, analysis, canonicalizer, sessions, ai_budget_seconds=settings.ai_request_budget_seconds
        )
        app.state.taste_service = taste
        store = RecommendationStore(sessions)
        profiles = PlaceProfiles(analysis, store)
        app.state.place_profiles = profiles
        app.state.training_service, active_model = compose_training(sessions)
        app.state.retrain_token = settings.recommendation_retrain_token.get_secret_value()
        app.state.recommendation_service = RecommendationService(
            taste,
            catalog,
            relationship_input,
            profiles,
            Composite(TasteMatch(), Quality(), Nearby(), Friends(), NewPlaces()),
            store,
            active_model.get,
            ai_budget_seconds=settings.ai_request_budget_seconds,
        )
        proactive_store = ProactiveStore(sessions)
        proactive = ProactiveRecommendations(
            proactive_store,
            taste_input,
            catalog,
            post_catalog.published_place,
            profiles,
            taste,
            relationship_input,
            active_model.get,
        )
        app.state.proactive_service = proactive
        # Bước 3: Đăng ký dịch vụ, chạy worker và đóng client khi ứng dụng dừng.
        registration = await eureka.register(settings) if settings.eureka_enabled else None
        directory.start(needs_user_service=relationships is None)
        stop = Event()
        workers = []
        if settings.kafka_enabled:
            if settings.proactive_recommendations_enabled:
                dispatcher = TopicDispatcher()
                dispatcher.subscribe(PLACE_MODERATION, proactive.moderation)
                dispatcher.subscribe(POST_CREATED, proactive.post_created)
                kafka = ProactiveKafka(
                    settings.kafka_bootstrap_servers, dispatcher, proactive.deliver_next, proactive.retry_next
                )
                workers.append(asyncio.create_task(asyncio.to_thread(kafka.run, stop)))
            else:
                log.info("Proactive recommendation Kafka worker disabled (PROACTIVE_RECOMMENDATIONS_ENABLED=false)")
        try:
            yield
        finally:
            await asyncio.to_thread(directory.stop)
            if workers:
                stop.set()
                await asyncio.gather(*workers)
            if registration is not None:
                await registration.stop()
            post_http.close()
            ai_http.close()
            engine.dispose()

    app = FastAPI(title="recommendation-service", lifespan=lifespan, openapi_url="/v3/api-docs")
    app.state.gateway_trust = gateway_trust.from_secret(settings.jwt_secret)
    install_error_handlers(app)
    app.include_router(taste_router)
    app.include_router(recommendation_router)
    app.include_router(review_assist_router)
    app.include_router(training_router)

    @app.get("/actuator/health")
    def health() -> dict[str, str]:
        return {"status": "UP"}

    @app.get("/actuator/info")
    def info() -> dict[str, Any]:
        return {}

    return app
