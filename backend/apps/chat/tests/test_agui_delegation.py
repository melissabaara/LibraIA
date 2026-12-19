"""The relay stamps a signed delegation token on the run and sends it to agent-service."""
import asyncio
import json

import pytest
from django.core import signing
from unittest.mock import patch

from apps.chat.services.agui import (
    DELEGATION_SALT,
    RunState,
    make_delegation,
    prepare_run,
    stream_run,
)

RUN_STARTED = {"type": "RUN_STARTED", "threadId": "t", "runId": "r"}
RUN_FINISHED = {"type": "RUN_FINISHED", "threadId": "t", "runId": "r"}


def frame(event: dict) -> bytes:
    return f"data: {json.dumps(event)}\n\n".encode()


@pytest.fixture
def user(db):
    from django.contrib.auth import get_user_model

    return get_user_model().objects.create_user(username="sarah", email="sarah@example.com", password="x")


class TestDelegation:
    def test_prepare_run_signs_the_users_identity(self, user):
        payload = {"messages": [{"id": "1", "role": "user", "content": "Hi"}], "threadId": "t", "runId": "r"}
        ctx = prepare_run(user=user, payload=payload)
        assert ctx.delegation == make_delegation(user)
        data = signing.loads(ctx.delegation, salt=DELEGATION_SALT, max_age=300)
        assert data == {"u": str(user.pk)}

    def test_token_cannot_be_used_for_another_purpose(self, user):
        with pytest.raises(signing.BadSignature):
            signing.loads(make_delegation(user), salt="another-purpose")

    def test_stream_run_forwards_the_delegation_header(self, user):
        payload = {"messages": [{"id": "1", "role": "user", "content": "Hi"}], "threadId": "t", "runId": "r"}
        ctx = prepare_run(user=user, payload=payload)
        state = RunState()
        captured = {}

        async def agent(*args, **kwargs):
            captured["args"] = args
            captured["kwargs"] = kwargs
            yield frame(RUN_STARTED)
            yield frame(RUN_FINISHED)

        async def scenario():
            with patch("apps.chat.services.agui.async_proxy_stream", agent):
                async for _chunk in stream_run(ctx, state):
                    pass

        asyncio.run(scenario())
        headers = captured["kwargs"]["extra_headers"]
        assert headers["X-Agent-Delegation"] == ctx.delegation
        assert headers["X-User-Id"] == str(user.pk)
        assert headers["X-Thread-Id"] == ctx.thread_id
        assert signing.loads(headers["X-Agent-Delegation"], salt=DELEGATION_SALT, max_age=300) == {"u": str(user.pk)}
        assert state.completed is True
