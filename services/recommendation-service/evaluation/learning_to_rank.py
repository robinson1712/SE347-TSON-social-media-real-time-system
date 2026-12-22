"""Generate a SIMULATED feedback log and run the production retraining orchestrator."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import numpy as np

from app.recommendations.domain import CONFIG, Aspect, PlaceProfile, Preference, Taste
from app.recommendations.scoring import FEATURE_NAMES, RankInput, extract_features, rerank, score
from app.training.domain import ActiveModel, Feedback, Impression, TrainingRun, snapshots
from app.training.logistic import fit_weights
from app.training.service import TrainingResult, TrainingService

SEED = 21481
START = datetime(2026, 1, 1, tzinfo=UTC)
TODAY = START + timedelta(days=70)
SCENARIOS = (("Taste-driven", True), ("Random feedback", False))
ASPECTS = ("quiet", "music", "food", "coffee")


class SimulatedLog:
    """In-memory adapter keeps generated data out of the service's PostgreSQL database."""

    def __init__(self, rows: list[Impression]) -> None:
        self._rows = rows

    def impressions(self, served_until: datetime) -> list[Impression]:
        return [row for row in self._rows if row.served_at <= served_until]

    def load_active(self) -> ActiveModel:
        return ActiveModel()

    def persist(self, run: TrainingRun) -> TrainingRun:
        return run


def generate_log(taste_driven: bool) -> list[Impression]:
    rng = np.random.default_rng(SEED)
    rows = []
    for week in range(8):
        for persona in range(24):
            key = ASPECTS[persona % len(ASPECTS)]
            vector = np.eye(len(ASPECTS))[persona % len(ASPECTS)].tolist()
            taste = Taste({key: Preference(key, 1, 1)}, vector)
            at = START + timedelta(days=7 * week, minutes=persona)
            request_id = str(UUID(int=1 + 24 * week + persona))
            scored = []
            outcomes = {}
            for index in range(12):
                place_id = f"w{week}-u{persona}-p{index}"
                # Generate latent properties first. Observation noise is independent of the feedback draw.
                attributes = rng.uniform(0.05, 1.0, len(ASPECTS))
                hidden_match = attributes[persona % len(ASPECTS)]
                observed = np.clip(attributes + rng.normal(0, 0.12, len(ASPECTS)), 0, 1)
                profile = PlaceProfile(
                    {
                        aspect: Aspect(None, 4, 4, float(3 + 2 * value))
                        for aspect, value in zip(ASPECTS, observed, strict=True)
                    },
                    observed.tolist(),
                )
                rank_input = RankInput(
                    place_id,
                    f"category-{index % 3}",
                    float(rng.uniform(3.2, 5)),
                    int(rng.integers(1, 50)),
                    profile,
                    int(rng.integers(50, 6000)),
                    int(rng.integers(0, 4)),
                )
                scored.append(score(extract_features(rank_input, taste)))
                # E.g. hidden affinity 0.85 yields a 2% + 90% * 0.85³ ≈ 57% chance of positive feedback.
                positive = 0.02 + 0.90 * hidden_match**3 if taste_driven else 0.25
                draw = rng.random()
                if draw < positive * 0.25:
                    outcomes[place_id] = "save"
                elif draw < positive:
                    outcomes[place_id] = "click"
                elif draw > 0.83:
                    outcomes[place_id] = "dismiss"

            for snapshot in snapshots(request_id, f"persona-{persona}", at, rerank(scored, 12, CONFIG), None):
                events = [Feedback("impression", at, snapshot.position)]
                if outcome := outcomes.get(snapshot.place_id):
                    events.append(Feedback(outcome, at + timedelta(minutes=35), snapshot.position))
                rows.append(replace(snapshot, feedback=tuple(events)))
    return rows


def report(results: dict[str, TrainingResult]) -> str:
    lines = [
        "# Learning to rank · Dữ liệu MÔ PHỎNG (SIMULATED)",
        "",
        f"Seed `{SEED}`. 24 persona, mỗi persona nhận 12 quán mỗi tuần trong 8 tuần, với bốn nhóm sở thích ẩn.",
        "Ở kịch bản Taste-driven, sở thích ẩn ảnh hưởng xác suất click và save. Kịch bản Random feedback",
        "gán tương tác độc lập với các tín hiệu xếp hạng. Cả hai có dismiss và impression không phản hồi.",
        "Script chạy cùng bộ gán nhãn, logistic regression, time split, scorer, MMR và quy tắc kích hoạt của dịch vụ.",
        "",
        "Kích hoạt cần ít nhất 200 mẫu có nhãn, 25 mẫu dương, mức tăng NDCG@10 từ 0,005 và cận dưới 95% dương.",
        "Bootstrap ghép cặp theo người dùng, lấy mẫu có hoàn lại 2.000 lần với seed `21486`.",
        "Mỗi lần lấy trung bình chênh lệch đã ghép cặp. Cận dưới là phân vị 2,5% của các trung bình đó.",
        "Ví dụ hai người có chênh lệch +0,10 và -0,02 cho mức tăng trung bình +0,04 và cận dưới -0,02.",
        "",
        "Trọng số ứng viên là `alpha * trọng số học được + (1 - alpha) * trọng số mặc định`, với",
        "`alpha = 0.8 * n_train / (n_train + 500)`. Mỗi tín hiệu giữ tối thiểu 20% trọng số mặc định.",
        "Với 500 mẫu train và quality học được bằng 0, quality của ứng viên là `0.6 * 0.24 = 0.144`.",
        "",
        "| Kịch bản | Mẫu có nhãn | Dương | Train | Holdout | NDCG@10 mặc định | NDCG@10 ứng viên | Chênh lệch |"
        " Cận dưới 95% | Kích hoạt |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
    ]
    for name, result in results.items():
        run = result.run
        gain = run.ndcg_after - run.ndcg_before
        decision = "Có" if run.active else f"Không (`{run.reason}`)"
        lines.append(
            f"| {name} | {run.n_samples} | {run.n_positives} | {run.n_train} | {run.n_test} | "
            f"{run.ndcg_before:.4f} | {run.ndcg_after:.4f} | {gain:+.4f} | "
            f"{result.ndcg_gain_lower_bound:+.4f} | {decision} |"
        )
    for name, result in results.items():
        run = result.run
        lines.extend(
            [
                "",
                f"## {name} (SIMULATED)",
                "",
                "| Tín hiệu | Mặc định | Ứng viên |",
                "| --- | ---: | ---: |",
                *(f"| {key} | {result.baseline_weights[key]:.4f} | {run.weights[key]:.4f} |" for key in FEATURE_NAMES),
            ]
        )
    lines.extend(
        [
            "",
            "Các chỉ số đo lại thứ tự trong từng danh sách đã hiển thị. Kết quả phản ánh quy tắc sinh dữ liệu",
            "và seed trên, chưa đo chất lượng với người dùng thật. Kịch bản ngẫu nhiên có thể dao động theo seed.",
            "",
            "![Trọng số và NDCG@10 trên dữ liệu mô phỏng](learning-to-rank.png)",
            "",
            "Chạy lại từ thư mục `services/recommendation-service`.",
            "",
            "```bash",
            "python -m pip install -r evaluation/requirements.txt",
            "python -m evaluation.learning_to_rank",
            "```",
            "",
        ]
    )
    return "\n".join(lines)


def chart(results: dict[str, TrainingResult], path: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, panels = plt.subplots(len(results), 2, figsize=(11, 6.5), layout="constrained", width_ratios=[2.4, 1])
    fig.suptitle("Learning to rank | SIMULATED feedback", weight="bold")
    x = np.arange(len(FEATURE_NAMES))
    for (name, result), (weights, metrics) in zip(results.items(), panels, strict=True):
        run = result.run
        weights.bar(
            x - 0.18, [result.baseline_weights[key] for key in FEATURE_NAMES], 0.36, label="Default", color="#235789"
        )
        weights.bar(x + 0.18, [run.weights[key] for key in FEATURE_NAMES], 0.36, label="Candidate", color="#a34826")
        weights.set(
            title=f"{name} | {run.n_samples:,} labelled impressions",
            xticks=x,
            xticklabels=FEATURE_NAMES,
            ylabel="Weight",
            ylim=(0, 1),
        )
        weights.legend()
        bars = metrics.bar(["Default", "Candidate"], [run.ndcg_before, run.ndcg_after], color=["#235789", "#a34826"])
        metrics.bar_label(bars, fmt="%.4f", padding=4)
        decision = "Promoted" if run.active else "Rejected"
        metrics.set(
            title=f"Held-out NDCG@10 | {decision}",
            xlabel=f"95% lower bound for gain: {result.ndcg_gain_lower_bound:+.4f}",
            ylim=(0, 1.08),
        )
        for axis in (weights, metrics):
            axis.spines[["top", "right"]].set_visible(False)
    fig.savefig(path, dpi=150)
    plt.close(fig)


def main() -> None:
    results = {}
    for name, taste_driven in SCENARIOS:
        store = SimulatedLog(generate_log(taste_driven))
        result = TrainingService(store, fit_weights, lambda: None, lambda: TODAY).run()
        run = result.run
        lower_bound = result.ndcg_gain_lower_bound
        if run.weights is None or run.ndcg_before is None or run.ndcg_after is None or lower_bound is None:
            raise RuntimeError(f"SIMULATED {name}: training could not produce a held-out comparison ({run.reason})")
        results[name] = result
        decision = "promoted" if run.active else run.reason
        print(
            f"SIMULATED {name}: {run.ndcg_before:.4f} -> {run.ndcg_after:.4f}, "
            f"95% lower bound {lower_bound:+.4f}, {decision}"
        )
    output = Path(__file__).resolve().parent
    chart(results, output / "learning-to-rank.png")
    (output / "LEARNING_TO_RANK.md").write_text(report(results), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
