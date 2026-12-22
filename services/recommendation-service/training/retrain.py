"""Run the service's training pipeline against the configured recommendation database."""

import json
from dataclasses import asdict
from datetime import datetime

from app import migrations
from app.config import get_settings
from app.db import make_engine, make_session_factory
from app.main import compose_training


def main() -> None:
    url = get_settings().database_url()
    migrations.upgrade_to_head(url)
    engine = make_engine(url)
    try:
        training, _ = compose_training(make_session_factory(engine))
        print(json.dumps(asdict(training.run()), indent=2, default=datetime.isoformat))
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
