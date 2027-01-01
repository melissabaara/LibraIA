"""Conversation business rules, shared by the REST API and the chat gateway.

Every function takes `user` first and enforces ownership here: an id received
from the client is never an authorisation. A conversation owned by somebody
else is reported as "not found" (never "forbidden"), so its existence never
leaks.
"""
from __future__ import annotations

import uuid
from datetime import datetime

from django.db import transaction
from django.db.models import F, QuerySet
from django.utils import timezone

from apps.chat.models import ChatMessage, Conversation


class ConversationError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code, self.message = code, message


def list_conversations(user) -> QuerySet[Conversation]:
    """The user's conversations, most recently active first.

    PostgreSQL sorts NULLs FIRST in descending order: without `nulls_last=True`
    a never-used conversation would jump above recent ones.
    """
    return Conversation.objects.filter(user=user).order_by(
        F("last_message_at").desc(nulls_last=True),
        "-created_at",
    )


def get_conversation(user, conversation_id) -> Conversation:
    conversation = (
        Conversation.objects.filter(pk=_as_uuid(conversation_id), user=user)
        .prefetch_related("messages")
        .first()
    )
    if conversation is None:
        raise ConversationError("conversation_not_found", "This conversation does not exist.")
    return conversation


def rename(user, conversation_id, title: str) -> Conversation:
    cleaned = (title or "").strip()
    if not cleaned:
        raise ConversationError("title_required", "A conversation needs a title.")
    if len(cleaned) > 120:
        raise ConversationError("title_too_long", "The title must be at most 120 characters.")
    conversation = Conversation.objects.filter(pk=_as_uuid(conversation_id), user=user).first()
    if conversation is None:
        raise ConversationError("conversation_not_found", "This conversation does not exist.")
    conversation.title = cleaned
    conversation.save(update_fields=["title", "updated_at"])
    return conversation


@transaction.atomic
def delete(user, conversation_id) -> None:
    conversation = Conversation.objects.filter(pk=_as_uuid(conversation_id), user=user).first()
    if conversation is None:
        raise ConversationError("conversation_not_found", "This conversation does not exist.")
    conversation.delete()


def _as_uuid(value):
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value))
    except (ValueError, AttributeError, TypeError):
        raise ConversationError("conversation_not_found", "This conversation does not exist.") from None


def is_uuid(value) -> bool:
    try:
        uuid.UUID(str(value))
    except (ValueError, AttributeError, TypeError):
        return False
    return True


@transaction.atomic
def ensure_conversation(user, client_thread_id) -> Conversation:
    """Return the user's conversation for this thread id, creating it on first use.

    If the UUID already belongs to another user, answer 404 (raised as
    `ConversationError`), never reveal that it exists.
    """
    conversation_id = _as_uuid(client_thread_id)
    conversation, _created = Conversation.objects.get_or_create(pk=conversation_id, defaults={"user": user})
    if conversation.user_id != user.pk:
        raise ConversationError("conversation_not_found", "This conversation does not exist.")
    return conversation


def message_text(content) -> str:
    """Plain text of an AG-UI message `content` (string or list of content parts)."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict) and part.get("type") in (None, "text") and isinstance(part.get("text"), str):
                parts.append(part["text"])
        return "".join(parts)
    return ""


def last_user_message(payload: dict) -> str:
    """The last user message of a run payload, as plain text."""
    messages = payload.get("messages") if isinstance(payload, dict) else None
    if not isinstance(messages, list):
        return ""
    for message in reversed(messages):
        if isinstance(message, dict) and message.get("role") == "user":
            return message_text(message.get("content")).strip()
    return ""


@transaction.atomic
def record_turn(
    conversation_id,
    *,
    user_id,
    user_text: str = "",
    assistant_text: str = "",
) -> tuple[Conversation | None, bool]:
    """Append the user/assistant texts of one run, avoiding duplicates on retry/resume."""
    conversation = (
        Conversation.objects.select_for_update().filter(pk=_as_uuid(conversation_id), user_id=user_id).first()
    )
    if conversation is None:
        return None, False

    user_text = (user_text or "").strip()
    assistant_text = (assistant_text or "").strip()
    last = conversation.messages.order_by("-created_at", "-id").first()
    created = False

    # On a retry/resume the last stored message is still this user message:
    # never append it twice. A user asking the same text again in a NEW turn
    # has an assistant message last, so it is stored normally.
    if user_text and not (last is not None and last.role == ChatMessage.Role.USER and last.content == user_text):
        ChatMessage.objects.create(conversation=conversation, role=ChatMessage.Role.USER, content=user_text)
        created = True
        last = None

    if assistant_text:
        last_now = conversation.messages.order_by("-created_at", "-id").first()
        if not (last_now is not None and last_now.role == ChatMessage.Role.ASSISTANT and last_now.content == assistant_text):
            ChatMessage.objects.create(
                conversation=conversation, role=ChatMessage.Role.ASSISTANT, content=assistant_text
            )
            created = True

    if created:
        conversation.last_message_at = timezone.now()
        conversation.save(update_fields=["last_message_at", "updated_at"])
    return conversation, created


def first_user_message(conversation_id) -> str:
    message = (
        ChatMessage.objects.filter(conversation_id=conversation_id, role=ChatMessage.Role.USER)
        .order_by("created_at", "id")
        .values_list("content", flat=True)
        .first()
    )
    return message or ""


def set_title_if_blank(conversation_id, title: str) -> bool:
    """Atomically fill a blank title: a user rename or a second task never gets overwritten."""
    cleaned = (title or "").strip()[:120]
    if not cleaned:
        return False
    updated = Conversation.objects.filter(pk=conversation_id, title="").update(title=cleaned, updated_at=timezone.now())
    return updated > 0
