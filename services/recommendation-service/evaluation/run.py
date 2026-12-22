"""Fixed-seed, SIMULATED offline comparison. Run from recommendation-service: python -m evaluation.run."""

import argparse
import random
from dataclasses import dataclass
from math import log2
from pathlib import Path
from statistics import fmean

from app.recommendations.candidates import Composite, Friends, Nearby, NewPlaces, Quality, TasteMatch
from app.recommendations.domain import Aspect, PlaceProfile, Preference, Taste
from app.recommendations.scoring import RankInput, extract_features, rerank, score

SEED = 21481
K = 10
CATEGORIES = ("cafe", "restaurant-food", "fashion-store")
ATTRIBUTES = ("quiet", "food", "service", "value")
PERSONAS = ("Tìm nơi yên tĩnh", "Ưu tiên đồ ăn", "Quan tâm phục vụ", "Ưu tiên giá trị")


@dataclass(frozen=True)
class SimulatedPlace:
    metadata: RankInput
    latent: tuple[float, ...]
    statistics: PlaceProfile
    ai: PlaceProfile


@dataclass(frozen=True)
class SimulatedUser:
    persona: str
    statistics: Taste
    ai: Taste
    held_out_likes: set[str]


def _bounded(value: float) -> float:
    return min(1.0, max(0.0, value))


def simulate_places(rng: random.Random) -> list[SimulatedPlace]:
    places = []
    for category in CATEGORIES:
        for index in range(30):
            latent = tuple(rng.uniform(0.12, 0.97) for _ in range(len(ATTRIBUTES) + 1))
            count = rng.randint(1, 65)
            rating = min(5, max(1, 2.4 + 2.2 * fmean(latent) + rng.gauss(0, 0.25)))
            metadata = RankInput(f"{category}-{index:02}", category, rating, count)
            official = {
                key: Aspect(None, 0, 0, 1 + 4 * _bounded(value + rng.gauss(0, 0.21)))
                for key, value in zip(ATTRIBUTES, latent[:-1], strict=True)
            }
            # Synthetic noisy sentiments and embeddings stand in for the LLM in this experiment.
            sentiment = [_bounded(value + rng.gauss(0, 0.15)) for value in latent]
            enriched = {
                key: Aspect(2 * value - 1, count, round(count * value), official[key].rating)
                for key, value in zip(ATTRIBUTES, sentiment[:-1], strict=True)
            }
            enriched["atmosphere"] = Aspect(2 * sentiment[-1] - 1, count, round(count * sentiment[-1]), None)
            embedding = [2 * _bounded(value + rng.gauss(0, 0.14)) - 1 for value in latent]
            places.append(SimulatedPlace(metadata, latent, PlaceProfile(official), PlaceProfile(enriched, embedding)))
    return places


def simulate_users(places: list[SimulatedPlace], seed: int) -> list[SimulatedUser]:
    train = random.Random(seed + 1)
    future = random.Random(seed + 2)
    users = []
    for index in range(80):
        persona = index % len(PERSONAS)
        latent_taste = [1.0 if i == persona else train.uniform(0.05, 0.3) for i in range(len(ATTRIBUTES))]
        latent_taste.append(train.uniform(0.25, 0.9))
        # Earlier review observations are noisy and separate from the future outcomes.
        observed = [_bounded(value + train.gauss(0, 0.20)) for value in latent_taste]
        aspects = {key: Preference(key, value, 0.8) for key, value in zip(ATTRIBUTES, observed[:-1], strict=True)}
        preferences = dict(aspects, atmosphere=Preference("atmosphere", observed[-1], 0.7))
        vector = [_bounded(value + train.gauss(0, 0.10)) for value in latent_taste]
        likes = set()
        for place in places:
            utility = sum(value * weight for value, weight in zip(place.latent, latent_taste, strict=True))
            utility /= sum(latent_taste)
            # A separate noise draw represents a future visit. Nothing from this split enters any ranker.
            if utility + future.gauss(0, 0.13) >= 0.73:
                likes.add(place.metadata.place_id)
        users.append(SimulatedUser(PERSONAS[persona], Taste(aspects), Taste(preferences, vector), likes))
    return users


def popular(places: list[SimulatedPlace]) -> list[str]:
    ordered = sorted(
        places, key=lambda row: (-(row.metadata.rating or 0), -row.metadata.review_count, row.metadata.place_id)
    )
    return [row.metadata.place_id for row in ordered[:K]]


def personalized(places: list[SimulatedPlace], user: SimulatedUser, *, ai: bool) -> list[str]:
    taste = user.ai if ai else user.statistics
    pool = [
        extract_features(
            RankInput(
                row.metadata.place_id,
                row.metadata.category_id,
                row.metadata.rating,
                row.metadata.review_count,
                row.ai if ai else row.statistics,
            ),
            taste,
        )
        for row in places
    ]
    candidates = Composite(TasteMatch(), Quality(), Nearby(), Friends(), NewPlaces()).candidates(pool, 2 * K)
    return [row.features.place.place_id for row in rerank([score(row) for row in candidates], K)]


def metrics(ranked: list[str], liked: set[str]) -> tuple[float, float]:
    # Binary gain: a hit at rank 2 contributes 1/log2(3) ≈ 0.631. Ideal DCG puts all hits first.
    hits = [index + 1 for index, place_id in enumerate(ranked[:K]) if place_id in liked]
    ideal = sum(1 / log2(position + 1) for position in range(1, min(K, len(liked)) + 1))
    return (
        sum(1 / log2(position + 1) for position in hits) / ideal if ideal else 0.0,
        len(hits) / len(liked) if liked else 0.0,
    )


def evaluate() -> tuple[dict[str, tuple[float, float]], list[SimulatedUser]]:
    places = simulate_places(random.Random(SEED))
    users = simulate_users(places, SEED)
    popularity = popular(places)
    scores: dict[str, list[tuple[float, float]]] = {"Popular": [], "Statistics-only": [], "AI": []}
    for user in users:
        scores["Popular"].append(metrics(popularity, user.held_out_likes))
        scores["Statistics-only"].append(metrics(personalized(places, user, ai=False), user.held_out_likes))
        scores["AI"].append(metrics(personalized(places, user, ai=True), user.held_out_likes))
    return {
        name: (fmean(ndcg for ndcg, _ in rows), fmean(recall for _, recall in rows)) for name, rows in scores.items()
    }, users


def report(results: dict[str, tuple[float, float]], users: list[SimulatedUser]) -> str:
    table = "\n".join(f"| {name} | {ndcg:.4f} | {recall:.4f} |" for name, (ndcg, recall) in results.items())
    best_ndcg = max(results, key=lambda name: results[name][0])
    best_recall = max(results, key=lambda name: results[name][1])
    leaders = (
        f"{best_ndcg} đạt kết quả cao nhất ở cả NDCG@10 và Recall@10."
        if best_ndcg == best_recall
        else f"{best_ndcg} đạt NDCG@10 cao nhất và {best_recall} đạt Recall@10 cao nhất."
    )
    ai_ndcg, ai_recall = results["AI"]
    stat_ndcg, stat_recall = results["Statistics-only"]
    total_likes = sum(len(user.held_out_likes) for user in users)
    return f"""# Đánh giá trên dữ liệu MÔ PHỎNG (SIMULATED)

Seed `{SEED}`. Bộ dữ liệu trong bộ nhớ có {len(users)} người dùng thuộc bốn nhóm sở thích,
90 địa điểm thuộc ba danh mục và {total_likes} lượt thích giữ lại từ các lượt ghé giả lập.
Điểm thuộc tính quan sát và hồ sơ đánh giá được tạo trước. Nhãn lượt thích sau này dùng luồng
ngẫu nhiên riêng, nằm ngoài dữ liệu chấm điểm. Cấu hình xếp hạng lấy trực tiếp từ ứng dụng.

| Ranker | NDCG@10 | Recall@10 |
| --- | ---: | ---: |
{table}

Popular sắp theo R rồi số lượt đánh giá. Statistics-only dùng điểm thuộc tính chính thức.
AI dùng thêm cảm xúc theo khía cạnh và embedding tổng hợp. Hai ranker cá nhân hóa dùng
cùng hàm chấm điểm và MMR. Cảm xúc và embedding trong phép thử này là tín hiệu tổng hợp
có nhiễu. Vị trí, bạn bè và lượt bỏ qua đều vắng mặt trong dữ liệu mô phỏng.

{leaders}
So với Statistics-only, AI chênh {ai_ndcg - stat_ndcg:+.4f} NDCG@10 và
{ai_recall - stat_recall:+.4f} Recall@10. Kết quả phản ánh các giả định sinh dữ liệu
và cần được kiểm chứng thêm bằng lượt ghé hoặc lượt thích thực tế.

![NDCG@10 và Recall@10 của ba ranker trên dữ liệu mô phỏng](ranking-metrics.png)

Từ `services/recommendation-service`, cài thư viện và chạy lại:

```bash
python -m pip install -r evaluation/requirements.txt
python -m evaluation.run
```
"""


def chart(results: dict[str, tuple[float, float]], path: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, axis = plt.subplots(figsize=(7.5, 4.2), layout="constrained")
    for index, (metric, color) in enumerate((("NDCG@10", "#235789"), ("Recall@10", "#a34826"))):
        offset = (index - 0.5) * 0.36
        values = [row[index] for row in results.values()]
        bars = axis.bar([i + offset for i in range(len(values))], values, 0.36, label=metric, color=color)
        axis.bar_label(bars, fmt="%.3f", padding=4)
    axis.set(xticks=range(len(results)), xticklabels=list(results), ylim=(0, 1), ylabel="Mean metric")
    axis.set_title("discovery | SIMULATED held-out likes")
    axis.legend(loc="upper left")
    axis.spines[["top", "right"]].set_visible(False)
    fig.savefig(path, dpi=150)
    plt.close(fig)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=Path(__file__).resolve().parent)
    output = parser.parse_args().output_dir
    output.mkdir(parents=True, exist_ok=True)
    results, users = evaluate()
    chart(results, output / "ranking-metrics.png")
    (output / "REPORT.md").write_text(report(results, users), encoding="utf-8")
    for name, (ndcg, recall) in results.items():
        print(f"{name:16} NDCG@10={ndcg:.4f} Recall@10={recall:.4f}")


if __name__ == "__main__":
    main()
