"""The agent answers over AG-UI SSE, and the internal token guards the route.

A fake chat model replaces the LLM: no network, no API key.
"""
import json

import pytest
from fastapi.testclient import TestClient
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage

from app.agent import build_agent
from app.config import get_settings
from app.main import create_app

URL = "/api/v1/agui/stream"


class ToolCapableFakeChatModel(GenericFakeChatModel):
    """GenericFakeChatModel without `bind_tools`; the agent always binds its tools."""

    def bind_tools(self, tools, **kwargs):
        return self


def run_input(text: str = "Hello") -> dict:
    return {
        "threadId": "1:t1",
        "runId": "run-1",
        "state": {},
        "messages": [{"id": "m1", "role": "user", "content": text}],
        "tools": [],
        "context": [],
        "forwardedProps": {"user_id": "1"},
    }


def events(response) -> list[dict]:
    out = []
    for line in response.text.splitlines():
        if line.startswith("data:"):
            out.append(json.loads(line[5:].strip()))
    return out


@pytest.fixture
def client():
    model = ToolCapableFakeChatModel(messages=iter([AIMessage(content="Hi there, student!")]))
    graph = build_agent(get_settings(), model)
    return TestClient(create_app(graph))


def test_health_is_public(client, monkeypatch):
    monkeypatch.setenv("INTERNAL_TOKEN", "secret")
    assert client.get("/health").json()["service"] == "agent-service"


def test_run_streams_a_text_answer(client, monkeypatch):
    monkeypatch.delenv("INTERNAL_TOKEN", raising=False)
    response = client.post(URL, json=run_input())
    assert response.status_code == 200
    types = [e["type"] for e in events(response)]
    assert types[0] == "RUN_STARTED" and types[-1] == "RUN_FINISHED"
    text = "".join(e["delta"] for e in events(response) if e["type"] == "TEXT_MESSAGE_CONTENT")
    assert "student" in text


def test_wrong_token_is_403_and_right_token_passes(client, monkeypatch):
    monkeypatch.setenv("INTERNAL_TOKEN", "secret")
    assert client.post(URL, json=run_input(), headers={"X-Internal-Token": "bad"}).status_code == 403
    assert client.post(URL, json=run_input()).status_code == 403
    assert client.post(URL, json=run_input(), headers={"X-Internal-Token": "secret"}).status_code == 200


def test_missing_token_in_production_fails_closed(client, monkeypatch):
    monkeypatch.delenv("INTERNAL_TOKEN", raising=False)
    monkeypatch.setenv("ENV", "production")
    assert client.post(URL, json=run_input()).status_code == 503
