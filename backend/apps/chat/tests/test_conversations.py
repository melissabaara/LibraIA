"""Conversations: ownership, ordering, API, stored transcript and title task."""
from __future__ import annotations

import asyncio
import json
import uuid
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.contrib.auth import get_user_model
from django.test import AsyncClient
from django.utils import timezone

from apps.chat import services
from apps.chat.models import ChatMessage, Conversation
from apps.chat.tasks import make_title


def frame(event: dict) -> bytes:
    return f"data: {json.dumps(event)}\n\n".encode()


@pytest.fixture
def admin_user(db):
    return get_user_model().objects.create_user(username="admin", email="admin@example.com", password="x")


@pytest.fixture
def bob_user(db):
    return get_user_model().objects.create_user(username="bob", email="bob@example.com", password="x")


class TestServices:
    def test_list_is_per_user(self, admin_user, bob_user):
        mine = Conversation.objects.create(user=admin_user, title="Mine")
        Conversation.objects.create(user=bob_user, title="His")
        assert list(services.list_conversations(admin_user)) == [mine]

    def test_last_message_at_ordering_puts_never_used_last(self, admin_user):
        now = timezone.now()
        old = Conversation.objects.create(user=admin_user, title="Old", last_message_at=now - timedelta(hours=2))
        never = Conversation.objects.create(user=admin_user, title="Never")
        recent = Conversation.objects.create(user=admin_user, title="Recent", last_message_at=now)
        assert [c.pk for c in services.list_conversations(admin_user)] == [recent.pk, old.pk, never.pk]

    def test_rename_and_delete_refuse_another_user(self, admin_user, bob_user):
        conversation = Conversation.objects.create(user=admin_user, title="Mine")
        with pytest.raises(services.ConversationError) as error:
            services.rename(bob_user, conversation.pk, "Hacked")
        assert error.value.code == "conversation_not_found"
        with pytest.raises(services.ConversationError):
            services.delete(bob_user, conversation.pk)
        conversation.refresh_from_db()
        assert conversation.title == "Mine"

    def test_rename_and_delete_for_owner(self, admin_user):
        conversation = Conversation.objects.create(user=admin_user, title="")
        services.rename(admin_user, conversation.pk, "  New name  ")
        conversation.refresh_from_db()
        assert conversation.title == "New name"
        services.delete(admin_user, conversation.pk)
        assert not Conversation.objects.filter(pk=conversation.pk).exists()

    def test_ensure_conversation_refuses_another_users_uuid(self, admin_user, bob_user):
        conversation = Conversation.objects.create(user=admin_user)
        with pytest.raises(services.ConversationError) as error:
            services.ensure_conversation(bob_user, str(conversation.pk))
        assert error.value.code == "conversation_not_found"

    def test_record_turn_deduplicates_retry(self, admin_user):
        conversation = Conversation.objects.create(user=admin_user)
        services.record_turn(conversation.pk, user_id=admin_user.pk, user_text="Hello")
        # Retry of the same pending user message: not duplicated, answer appended.
        services.record_turn(conversation.pk, user_id=admin_user.pk, user_text="Hello", assistant_text="Hi")
        roles = list(conversation.messages.values_list("role", "content"))
        assert roles == [("user", "Hello"), ("assistant", "Hi")]
        conversation.refresh_from_db()
        assert conversation.last_message_at is not None


@pytest.mark.django_db
class TestConversationApi:
    LIST = "/api/v1/chat/conversations"

    def test_requires_authentication(self):
        from rest_framework.test import APIClient

        assert APIClient().get(self.LIST).status_code in (401, 403)

    def test_list_returns_envelope_per_user(self, admin_user, bob_user, client_for):
        mine = Conversation.objects.create(user=admin_user, title="Mine")
        Conversation.objects.create(user=bob_user, title="His")
        response = client_for(admin_user).get(self.LIST)
        assert response.status_code == 200
        body = response.json()
        assert body["count"] == 1
        assert [row["id"] for row in body["results"]] == [str(mine.pk)]

    def test_bob_gets_404_on_admins_conversation(self, admin_user, bob_user, client_for):
        conversation = Conversation.objects.create(user=admin_user, title="Mine")
        ChatMessage.objects.create(conversation=conversation, role="user", content="secret")
        bob = client_for(bob_user)
        url = f"{self.LIST}/{conversation.pk}"
        assert bob.get(url).status_code == 404
        assert bob.patch(url, {"title": "Mine now"}, format="json").status_code == 404
        assert bob.delete(url).status_code == 404
        assert Conversation.objects.filter(pk=conversation.pk).exists()

    def test_detail_returns_messages_and_owner_can_rename_and_delete(self, admin_user, client_for):
        conversation = Conversation.objects.create(user=admin_user, title="Old")
        ChatMessage.objects.create(conversation=conversation, role="user", content="Hi")
        client = client_for(admin_user)
        url = f"{self.LIST}/{conversation.pk}"

        detail = client.get(url)
        assert detail.status_code == 200
        assert [m["content"] for m in detail.json()["messages"]] == ["Hi"]

        renamed = client.patch(url, {"title": "New title"}, format="json")
        assert renamed.status_code == 200
        assert renamed.json()["title"] == "New title"

        assert client.patch(url, {"title": "   "}, format="json").status_code == 400
        assert client.delete(url).status_code == 204
        assert not Conversation.objects.filter(pk=conversation.pk).exists()


@pytest.mark.django_db
class TestTitleTask:
    def test_title_is_saved_from_first_user_message(self, admin_user):
        conversation = Conversation.objects.create(user=admin_user)
        ChatMessage.objects.create(conversation=conversation, role="user", content="First message about books")
        ChatMessage.objects.create(conversation=conversation, role="user", content="Second message")
        with patch("apps.chat.tasks.request_title_from_agent", return_value="Books and reading") as mocked:
            result = make_title.apply(args=[str(conversation.pk)]).get()
        assert result == "saved"
        conversation.refresh_from_db()
        assert conversation.title == "Books and reading"
        assert mocked.call_args.args == ("First message about books",)

    def test_task_is_idempotent_and_keeps_a_manual_title(self, admin_user):
        conversation = Conversation.objects.create(user=admin_user, title="Renamed by user")
        ChatMessage.objects.create(conversation=conversation, role="user", content="Hello")
        with patch("apps.chat.tasks.request_title_from_agent") as mocked:
            result = make_title.apply(args=[str(conversation.pk)]).get()
        assert result == "exists"
        mocked.assert_not_called()
        conversation.refresh_from_db()
        assert conversation.title == "Renamed by user"

    def test_fallback_uses_first_eight_words_when_model_fails(self, admin_user):
        conversation = Conversation.objects.create(user=admin_user)
        ChatMessage.objects.create(
            conversation=conversation,
            role="user",
            content="one two three four five six seven eight nine ten",
        )
        with patch("apps.chat.tasks.request_title_from_agent", side_effect=RuntimeError("LLM down")):
            result = make_title.apply(args=[str(conversation.pk)]).get()
        assert result == "saved"
        conversation.refresh_from_db()
        assert conversation.title == "one two three four five six seven eight"


@pytest.mark.django_db(transaction=True)
class TestChatViewPersistence:
    def test_first_run_creates_conversation_stores_transcript_and_title(self, admin_user):
        thread_id = str(uuid.uuid4())
        run_started = {"type": "RUN_STARTED", "threadId": "t", "runId": "r"}
        token = {"type": "TEXT_MESSAGE_CONTENT", "messageId": "m", "delta": "Welcome!"}
        finished = {"type": "RUN_FINISHED", "threadId": "t", "runId": "r"}

        async def agent(*_a, **_k):
            yield frame(run_started)
            yield frame(token)
            yield frame(finished)

        async def scenario():
            client = AsyncClient()
            await client.aforce_login(admin_user)
            body = {
                "messages": [{"id": "1", "role": "user", "content": "What can you do?"}],
                "threadId": thread_id,
                "runId": "r",
            }
            with (
                patch("apps.chat.services.agui.async_proxy_stream", agent),
                patch("apps.chat.tasks.request_title_from_agent", return_value="Assistant abilities"),
            ):
                response = await client.post("/api/v1/chat/agui", body, content_type="application/json")
                async for _chunk in response.streaming_content:
                    pass
            return response

        response = asyncio.run(scenario())
        assert response.status_code == 200
        conversation = Conversation.objects.get(pk=thread_id)
        assert conversation.user_id == admin_user.pk
        assert list(conversation.messages.values_list("role", "content")) == [
            ("user", "What can you do?"),
            ("assistant", "Welcome!"),
        ]
        assert conversation.last_message_at is not None
        assert conversation.title == "Assistant abilities"

    def test_another_users_thread_id_is_404(self, admin_user, bob_user):
        thread_id = str(uuid.uuid4())
        Conversation.objects.create(pk=thread_id, user=admin_user)

        async def scenario():
            client = AsyncClient()
            await client.aforce_login(bob_user)
            body = {
                "messages": [{"id": "1", "role": "user", "content": "Hello"}],
                "threadId": thread_id,
                "runId": "r",
            }
            return await client.post("/api/v1/chat/agui", body, content_type="application/json")

        response = asyncio.run(scenario())
        assert response.status_code == 404
        assert response.json()["code"] == "conversation_not_found"
