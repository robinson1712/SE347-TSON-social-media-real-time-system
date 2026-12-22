"""Database engine and session factory (SQLAlchemy 2, psycopg 3)."""

from collections.abc import Callable
from contextlib import AbstractContextManager

from sqlalchemy import URL, Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

SessionFactory = Callable[[], AbstractContextManager[Session]]


def make_engine(url: URL, *, pool_size: int = 2, max_overflow: int = 0) -> Engine:
    return create_engine(url, pool_pre_ping=True, pool_size=pool_size, max_overflow=max_overflow)


def make_session_factory(engine: Engine) -> sessionmaker[Session]:
    # expire_on_commit=False: rows are read, the session is closed, and the objects are used afterwards.
    return sessionmaker(engine, expire_on_commit=False)
