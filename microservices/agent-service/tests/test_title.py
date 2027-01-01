"""Conversation titles (internal route)."""
from fastapi.testclient import TestClient
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage

from app.agent import build_agent
from app.config import get_settings
from app.main import create_app
from app.title import clean_title


class ToolCapableFakeChatModel(GenericFakeChatModel):
    def bind_tools(self, tools, **kwargs):
        return self


class FakeTitleLLM:
    def __init__(self, content: str):
        self.content = content

    async def ainvoke(self, messages):
        return AIMessage(content=self.content)


def client() -> TestClient:
    model = ToolCapableFakeChatModel(messages=iter([AIMessage(content="Hi")]))
    graph = build_agent(get_settings(), model)
    return TestClient(create_app(graph))


def test_clean_title_removes_prefix_and_quotes():
    assert clean_title('Title: "Books and reading"') == "Books and reading"
    assert clean_title("  \n  My   loans  ") == "My loans"


def test_title_route_returns_the_cleaned_title(monkeypatch):
    monkeypatch.delenv("INTERNAL_TOKEN", raising=False)
    monkeypatch.setattr("app.title.build_llm", lambda settings: FakeTitleLLM('"Library hours"'))
    response = client().post("/internal/title", json={"message": "When is the library open?"})
    assert response.status_code == 200
    assert response.json() == {"title": "Library hours"}


def test_title_route_is_protected_by_the_internal_token(monkeypatch):
    monkeypatch.setenv("INTERNAL_TOKEN", "secret")
    monkeypatch.setattr("app.title.build_llm", lambda settings: FakeTitleLLM("Library hours"))
    assert client().post("/internal/title", json={"message": "Hello"}).status_code == 403
    assert (
        client()
        .post("/internal/title", json={"message": "Hello"}, headers={"X-Internal-Token": "secret"})
        .status_code
        == 200
    )


def test_title_route_answers_502_when_the_model_fails(monkeypatch):
    monkeypatch.delenv("INTERNAL_TOKEN", raising=False)

    def boom(settings):
        raise RuntimeError("LLM down")

    monkeypatch.setattr("app.title.build_llm", boom)
    response = client().post("/internal/title", json={"message": "Hello"})
    assert response.status_code == 502
