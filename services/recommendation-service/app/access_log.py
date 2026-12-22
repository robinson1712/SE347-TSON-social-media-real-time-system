"""Remove recommendation query strings before Uvicorn formats its access records (NFR-15)."""

import logging


class RecommendationAccessLogFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) == 5 and isinstance(args[2], str):
            path = args[2].split("?", 1)[0]
            if path.rstrip("/") == "/api/recommendations":
                record.args = (*args[:2], path, *args[3:])
        return True


def install() -> None:
    logger = logging.getLogger("uvicorn.access")
    if not any(isinstance(item, RecommendationAccessLogFilter) for item in logger.filters):
        logger.addFilter(RecommendationAccessLogFilter())
