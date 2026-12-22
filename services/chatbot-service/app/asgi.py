"""Startup · ASGI entry point · enable usage logging and create the application."""

import logging

from app.main import create_app

# Enable the cost log without enabling HTTP client URL logging (NFR-06).
logging.basicConfig(level=logging.WARNING)
logging.getLogger("app").setLevel(logging.INFO)

app = create_app()
