"""Plain vector maths for embeddings."""

from collections.abc import Sequence

import numpy as np


def cosine(a: Sequence[float] | None, b: Sequence[float] | None) -> float:
    """Cosine similarity in [-1, 1]; 0 when the vectors differ in size or one is all zeros."""
    if a is None or b is None or len(a) != len(b):
        return 0.0
    x, y = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    norm = float(np.linalg.norm(x) * np.linalg.norm(y))
    return 0.0 if norm == 0 else float(np.dot(x, y) / norm)
