"""Checkpointer fallback when no database URL is configured."""
import asyncio
from dataclasses import replace

from langgraph.checkpoint.memory import InMemorySaver

from app.checkpoint import build_checkpointer
from app.config import get_settings


def test_checkpointer_without_url_falls_back_to_memory():
    async def scenario():
        settings = replace(get_settings(), checkpointer_database_url=None)
        async with build_checkpointer(settings) as saver:
            return saver

    assert isinstance(asyncio.run(scenario()), InMemorySaver)
