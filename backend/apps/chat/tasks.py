"""Background work for conversations: generate a short title after the stream.

The title call is slow (LLM); it must never delay the answer. The task is
idempotent: a conversation that already has a title (generated earlier or
renamed by the user) is left alone, and the database update only fills a blank
title so two concurrent runs cannot overwrite each other.
"""
from __future__ import annotations

import logging

import httpx
from celery import shared_task
from django.conf import settings
from django.db import transaction

from apps.chat.models import Conversation
from apps.chat.services import first_user_message, set_title_if_blank
from apps.core.proxy import internal_headers

logger = logging.getLogger(__name__)

FALLBACK_WORDS = 8
TITLE_MAX_LENGTH = 120


def fallback_title(text: str) -> str:
    """First 8 words of the first user message, bounded to the column size."""
    words = (text or "").split()
    return " ".join(words[:FALLBACK_WORDS])[:TITLE_MAX_LENGTH].strip()


def request_title_from_agent(message: str) -> str:
    """Ask agent-service for a short title (it owns the LLM configuration)."""
    base = getattr(settings, "AGENT_SERVICE_URL", "http://127.0.0.1:8508").rstrip("/")
    response = httpx.post(
        f"{base}/internal/title",
        headers=internal_headers(),
        json={"message": message[:4000]},
        timeout=20,
    )
    response.raise_for_status()
    payload = response.json()
    return str(payload.get("title") or "").strip()[:TITLE_MAX_LENGTH]


@shared_task(name="chat.make_title", bind=True, max_retries=0)
def make_title(self, conversation_id: str) -> str:
    """Generate and store the title of one conversation from its first user message."""
    conversation = Conversation.objects.filter(pk=conversation_id).only("id", "title").first()
    if conversation is None:
        return "missing"
    if (conversation.title or "").strip():
        return "exists"

    message = first_user_message(conversation_id)
    if not message.strip():
        return "no_user_message"

    try:
        title = request_title_from_agent(message)
    except Exception as exc:  # provider/network failure: still give the user a title
        logger.warning("Title generation failed for conversation %s: %s", conversation_id, exc)
        title = ""
    if not title.strip():
        title = fallback_title(message)
    return "saved" if set_title_if_blank(conversation_id, title) else "exists"


def schedule_title(conversation_id) -> None:
    """Queue the title generation once the transaction is committed.

    If the broker is unreachable (no Redis in a quick run), generate inline
    instead of leaving the conversation without a title.
    """
    conversation_id = str(conversation_id)

    def _enqueue() -> None:
        try:
            make_title.delay(conversation_id)
        except Exception:
            logger.warning("Celery broker unreachable: generating title for %s inline", conversation_id)
            make_title.apply(args=[conversation_id])

    transaction.on_commit(_enqueue)
