"""Maps the many ways people name the same thing onto one canonical aspect, so "ổ điện" and "ổ cắm" count together.

Flow for a free aspect label:

1. same normalized label (NFC, trimmed, spaces collapsed, lower case) already canonical: reuse it, no AI call;
2. otherwise embed the label and compare with the canonical free aspects: cosine similarity at or above
   ``MERGE_THRESHOLD`` merges into the closest one;
3. otherwise create a new canonical aspect that keeps this label and embedding.

Official attributes never go through similarity: their key is the attribute id (Invariant 8.3-7).

Uniqueness: the database enforces a UNIQUE normalized label for free aspects. Two concurrent requests that both
miss step 1 race on the insert; ``ON CONFLICT DO NOTHING`` lets the loser read the winner's row, so "nhạc" can never
exist twice (a duplicate would split one real interest across two keys). Creation is "insert or get".
"""

import uuid

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.ai.base import EmbeddingProvider
from app.analysis import labels
from app.db import SessionFactory
from app.models import CanonicalAspect
from app.vectors import cosine

MERGE_THRESHOLD = 0.85


class AspectCanonicalizer:
    def __init__(self, sessions: SessionFactory, embeddings: EmbeddingProvider) -> None:
        self._sessions = sessions
        self._embeddings = embeddings

    def official_key(self, attribute_id: str, attribute_name: str) -> str:
        """Official attribute: the canonical key is the attribute id itself. Insert-or-get, never raises on a race."""
        with self._sessions() as session, session.begin():
            session.execute(
                insert(CanonicalAspect)
                .values(aspect_key=attribute_id, label=attribute_name, official_attribute_id=attribute_id)
                .on_conflict_do_nothing(index_elements=["aspect_key"])
            )
        return attribute_id

    def free_key(self, label: str) -> str:
        normalized = labels.normalize(label)
        same_label = self._key_by_normalized_label(normalized)
        if same_label is not None:
            return same_label
        embedding = self._embeddings.embed(label)
        closest_key, best = None, 0.0
        for candidate in self._free_aspects():
            similarity = cosine(embedding, candidate.label_embedding)
            if similarity > best:
                closest_key, best = candidate.aspect_key, similarity
        if closest_key is not None and best >= MERGE_THRESHOLD:
            return closest_key
        with self._sessions() as session, session.begin():
            session.execute(
                insert(CanonicalAspect)
                .values(
                    aspect_key=f"free-{uuid.uuid4().hex[:8]}",
                    label=label.strip(),
                    label_embedding=embedding,
                    normalized_label=normalized,
                )
                .on_conflict_do_nothing(index_elements=["normalized_label"])
            )
        winner = self._key_by_normalized_label(normalized)
        if winner is None:
            raise RuntimeError("canonical aspect disappeared after insert")
        return winner

    def _key_by_normalized_label(self, normalized: str) -> str | None:
        with self._sessions() as session:
            return session.scalar(
                select(CanonicalAspect.aspect_key).where(CanonicalAspect.normalized_label == normalized)
            )

    def _free_aspects(self) -> list[CanonicalAspect]:
        with self._sessions() as session:
            return list(session.scalars(select(CanonicalAspect).where(CanonicalAspect.official_attribute_id.is_(None))))
