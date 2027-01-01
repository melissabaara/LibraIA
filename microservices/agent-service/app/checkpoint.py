"""LangGraph checkpointer: PostgreSQL so memory survives an agent restart.

`AsyncPostgresSaver.setup()` creates its tables once; a small connection pool is
kept open for the lifetime of the service (managed by the FastAPI lifespan), so
concurrent runs never share a single connection. Without a URL (unit tests,
quick local run) we fall back to the in-memory saver.
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from langgraph.checkpoint.memory import InMemorySaver

from app.config import Settings

logger = logging.getLogger(__name__)


@asynccontextmanager
async def build_checkpointer(settings: Settings):
    url = (settings.checkpointer_database_url or "").strip()
    if not url:
        logger.warning("CHECKPOINTER_DATABASE_URL is not set: agent memory is in RAM (lost on restart).")
        yield InMemorySaver()
        return

    from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
    from psycopg.rows import dict_row
    from psycopg_pool import AsyncConnectionPool

    pool = AsyncConnectionPool(
        conninfo=url,
        min_size=1,
        max_size=5,
        open=False,
        # Same connection settings as `AsyncPostgresSaver.from_conn_string`:
        # autocommit + no prepared statements (needed by the checkpointer queries).
        kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row},
    )
    await pool.open(wait=True)
    try:
        saver = AsyncPostgresSaver(pool)
        await saver.setup()
        logger.info("Agent memory backed by PostgreSQL.")
        yield saver
    finally:
        await pool.close()
