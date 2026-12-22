"""Entry point: ``uvicorn app.asgi:app --port 8096``."""

from app.main import create_app

app = create_app()
