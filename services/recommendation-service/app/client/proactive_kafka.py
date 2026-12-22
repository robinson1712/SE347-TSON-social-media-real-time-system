"""Kafka adapter for the proactive inbox, retries and outbox."""

from __future__ import annotations

import json
import logging
from collections.abc import Callable
from contextlib import ExitStack
from threading import Event
from typing import TYPE_CHECKING

from app.analysis.claims import Clock, utc_now
from app.recommendations.proactive import TopicDispatcher
from app.recommendations.proactive_policy import NEW_PLACE_WINDOW, PlaceRecommendation

if TYPE_CHECKING:
    from kafka import KafkaConsumer

log = logging.getLogger(__name__)
TOPIC = "place-recommendation-events"
TYPE_HEADER = ("__TypeId__", b"com.socialapp.common.event.PlaceRecommendationEvent")
GROUP = "recommendation-service-proactive"


def encode(event: PlaceRecommendation) -> bytes:
    return json.dumps(
        {
            "eventId": str(event.event_id),
            "recipientId": event.recipient_id,
            "placeId": event.place_id,
            "placeName": event.place_name,
            "reason": event.reason,
            "occurredAt": event.occurred_at.isoformat(),
        },
        ensure_ascii=False,
    ).encode("utf-8")


class ProactiveKafka:
    def __init__(
        self,
        bootstrap_servers: str,
        dispatcher: TopicDispatcher,
        deliver_next: Callable[[Callable[[PlaceRecommendation], None]], bool],
        retry_next: Callable[[], None],
        clock: Clock = utc_now,
    ) -> None:
        self._bootstrap_servers = [server.strip() for server in bootstrap_servers.split(",") if server.strip()]
        self._dispatcher = dispatcher
        self._deliver_next = deliver_next
        self._retry_next = retry_next
        self._clock = clock

    def run(self, stop: Event) -> None:
        # All Kafka operations, DB queries, and AI/HTTP calls stay off the API event loop.
        backoff = 1
        while not stop.is_set():
            try:
                self._connected(stop)
            except Exception as failure:
                # Error class only: upstream exceptions can contain post/user data.
                log.warning("Proactive Kafka worker will retry in %ss (%s)", backoff, type(failure).__name__)
                stop.wait(backoff)
                backoff = min(30, backoff * 2)

    def _connected(self, stop: Event) -> None:
        from kafka import KafkaConsumer, KafkaProducer

        with ExitStack() as clients:
            producer = KafkaProducer(
                bootstrap_servers=self._bootstrap_servers,
                bootstrap_timeout_ms=3000,
                acks="all",
                max_block_ms=5000,
                request_timeout_ms=6000,
                delivery_timeout_ms=10000,
            )
            clients.callback(producer.close, timeout=1)
            consumer = KafkaConsumer(
                *self._dispatcher.topics,
                bootstrap_servers=self._bootstrap_servers,
                bootstrap_timeout_ms=3000,
                group_id=GROUP,
                # Earliest preserves recent events from before the first start. _handle skips stale history.
                auto_offset_reset="earliest",
                enable_auto_commit=False,
                max_poll_interval_ms=1_800_000,  # a refresh can wait for the bounded taste profile AI batch
            )
            clients.callback(consumer.close)

            def publish(event: PlaceRecommendation) -> None:
                producer.send(TOPIC, key=event.recipient_id.encode(), value=encode(event), headers=[TYPE_HEADER]).get(
                    timeout=12
                )

            while not stop.is_set():
                self._step(consumer, publish, stop)

    def _step(self, consumer: KafkaConsumer, publish: Callable[[PlaceRecommendation], None], stop: Event) -> None:
        for messages in consumer.poll(timeout_ms=500, max_records=1).values():
            for message in messages:
                self._handle(message.topic, message.value, message.timestamp)
                # One record was polled. Commit after handling it or acknowledging it as stale.
                consumer.commit()
        if stop.is_set():
            return
        self._retry_next()  # At most one AI refresh from the retry queue per poll.
        for _ in range(20):  # drain backlog without starving the consumer
            if stop.is_set() or not self._deliver_next(publish):
                break

    def _handle(self, topic: str, value: bytes | None, timestamp_ms: int | None) -> None:
        if value is None:
            return
        # Kafka timestamps are epoch milliseconds. A missing timestamp cannot establish that a record is stale.
        if timestamp_ms is not None and 0 <= timestamp_ms < (self._clock() - NEW_PLACE_WINDOW).timestamp() * 1000:
            return
        try:
            payload = json.loads(value)
        except (ValueError, RecursionError):
            log.debug("Ignoring invalid JSON on proactive Kafka input")
            return
        self._dispatcher.dispatch(topic, payload)
