"""Alembic environment. The URL is ``sqlalchemy.url`` when a caller sets it (tests, startup), else the settings."""

from sqlalchemy import create_engine

from alembic import context
from app.config import get_settings
from app.models import Base

target_metadata = Base.metadata


def run_migrations_online() -> None:
    configured = context.config.get_main_option("sqlalchemy.url")
    engine = create_engine(configured or get_settings().database_url())
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()


run_migrations_online()
