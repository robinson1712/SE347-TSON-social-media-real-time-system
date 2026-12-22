"""Runs Alembic migrations (the equivalent of Flyway-on-startup in the other services)."""

from pathlib import Path

from alembic.config import Config
from sqlalchemy import URL

from alembic import command
from app.config import SERVICE_ROOT


def upgrade_to_head(url: URL, root: Path = SERVICE_ROOT) -> None:
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "alembic"))
    # ConfigParser treats "%" as interpolation: escape it, a password may contain one.
    config.set_main_option("sqlalchemy.url", url.render_as_string(hide_password=False).replace("%", "%%"))
    command.upgrade(config, "head")
