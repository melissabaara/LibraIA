"""Human-in-the-loop: write tools pause until a human approves, edits or rejects.

The LLM is a fake scripted model: the first response asks for a tool call, the
second (after the decision is resumed) answers with text. No network, no key.
"""
import json

from fastapi.testclient import TestClient
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatGenerationChunk, ChatResult
from langchain_core.tools import StructuredTool
from pydantic import Field

from app.agent import build_agent
from app.config import get_settings
from app.main import create_app

URL = "/api/v1/agui/stream"
THREAD_ID = "1:t1"


class ScriptedFakeChatModel(GenericFakeChatModel):
    """Fake model that can also stream tool calls and records what it receives."""

    seen: list[list[BaseMessage]] = Field(default_factory=list)

    def bind_tools(self, tools, **kwargs):
        return self

    def _record_and_next(self, messages: list[BaseMessage]) -> AIMessage:
        self.seen.append(list(messages))
        message = next(self.messages)
        return AIMessage(content=message) if isinstance(message, str) else message

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        message = self._record_and_next(messages)
        return ChatResult(generations=[ChatGeneration(message=message)])

    def _stream(self, messages, stop=None, run_manager=None, **kwargs):
        message = self._record_and_next(messages)
        chunks = [
            {
                "name": call["name"],
                "args": json.dumps(call.get("args", {})),
                "id": call.get("id"),
                "index": index,
                "type": "tool_call_chunk",
            }
            for index, call in enumerate(message.tool_calls)
        ]
        yield ChatGenerationChunk(
            message=AIMessageChunk(
                content=message.content,
                id=message.id or "fake-ai",
                tool_call_chunks=chunks,
            )
        )


def tool_call_message(name: str, args: dict, call_id: str = "call-1") -> AIMessage:
    return AIMessage(
        content="",
        tool_calls=[{"name": name, "args": args, "id": call_id, "type": "tool_call"}],
    )


def scripted_model(*messages: AIMessage) -> ScriptedFakeChatModel:
    return ScriptedFakeChatModel(messages=iter(messages))


def borrow_tool(called: list[tuple[str, dict]]) -> StructuredTool:
    async def borrow_book(book_id: str) -> str:
        called.append(("borrow_book", {"book_id": book_id}))
        return f"Loan created for {book_id}; due in 14 days."

    return StructuredTool.from_function(
        coroutine=borrow_book,
        name="borrow_book",
        description="Borrow one copy of a book.",
    )


def search_tool(called: list[tuple[str, dict]]) -> StructuredTool:
    async def search_books(query: str = "") -> str:
        called.append(("search_books", {"query": query}))
        return "Fluent Python"

    return StructuredTool.from_function(
        coroutine=search_books,
        name="search_books",
        description="Search the library catalogue.",
    )


def make_client(monkeypatch, model: ScriptedFakeChatModel, tools: list) -> TestClient:
    monkeypatch.setattr("app.agent.build_tools", lambda: tools)
    monkeypatch.delenv("INTERNAL_TOKEN", raising=False)
    graph = build_agent(get_settings(), model)
    return TestClient(create_app(graph))


def run_input(
    text: str = "Borrow Fluent Python",
    *,
    run_id: str = "run-1",
    resume: list | None = None,
) -> dict:
    payload = {
        "threadId": THREAD_ID,
        "runId": run_id,
        "state": {},
        "messages": [{"id": "m1", "role": "user", "content": text}],
        "tools": [],
        "context": [],
        "forwardedProps": {"user_id": "1"},
    }
    if resume is not None:
        payload["resume"] = resume
    return payload


def events(response) -> list[dict]:
    return [json.loads(line[5:].strip()) for line in response.text.splitlines() if line.startswith("data:")]


def pause_events(client: TestClient) -> tuple[list[dict], str]:
    response = client.post(URL, json=run_input())
    assert response.status_code == 200
    stream = events(response)
    last = stream[-1]
    assert last["type"] == "RUN_FINISHED"
    assert last["outcome"]["type"] == "interrupt"
    interrupt = last["outcome"]["interrupts"][0]
    return stream, interrupt["id"]


def resume(client: TestClient, interrupt_id: str, payload: dict) -> list[dict]:
    response = client.post(
        URL,
        json=run_input(
            run_id="run-2",
            resume=[{"interruptId": interrupt_id, "status": "resolved", "payload": payload}],
        ),
    )
    assert response.status_code == 200
    return events(response)


def test_borrow_pauses_the_run_and_does_not_run_the_tool(monkeypatch):
    called: list[tuple[str, dict]] = []
    model = scripted_model(
        tool_call_message("borrow_book", {"book_id": "b1"}),
        AIMessage(content="Borrowed."),
    )
    client = make_client(monkeypatch, model, [borrow_tool(called), search_tool(called)])

    stream, _interrupt_id = pause_events(client)

    assert called == []
    last = stream[-1]
    assert last["outcome"]["type"] == "interrupt"
    raw = last["outcome"]["interrupts"][0]["metadata"]["langgraph"]["raw"]
    assert raw["action_requests"][0]["name"] == "borrow_book"
    assert raw["action_requests"][0]["args"] == {"book_id": "b1"}
    assert raw["review_configs"][0]["allowed_decisions"] == ["approve", "edit", "reject"]


def test_approve_runs_the_tool_with_the_original_arguments(monkeypatch):
    called: list[tuple[str, dict]] = []
    model = scripted_model(
        tool_call_message("borrow_book", {"book_id": "b1"}),
        AIMessage(content="Borrowed successfully."),
    )
    client = make_client(monkeypatch, model, [borrow_tool(called), search_tool(called)])

    stream, interrupt_id = pause_events(client)
    assert called == []

    resumed = resume(client, interrupt_id, {"decisions": [{"type": "approve"}]})

    assert called == [("borrow_book", {"book_id": "b1"})]
    assert resumed[-1]["type"] == "RUN_FINISHED"
    assert (resumed[-1].get("outcome") or {}).get("type") != "interrupt"
    text = "".join(e["delta"] for e in resumed if e["type"] == "TEXT_MESSAGE_CONTENT")
    assert "Borrowed successfully." in text
    tool_results = [m for m in model.seen[-1] if isinstance(m, ToolMessage)]
    assert [r.content for r in tool_results] == ["Loan created for b1; due in 14 days."]


def test_edit_runs_the_tool_with_the_edited_arguments(monkeypatch):
    called: list[tuple[str, dict]] = []
    model = scripted_model(
        tool_call_message("borrow_book", {"book_id": "b1"}),
        AIMessage(content="Edited and borrowed."),
    )
    client = make_client(monkeypatch, model, [borrow_tool(called), search_tool(called)])

    stream, interrupt_id = pause_events(client)
    assert called == []

    resumed = resume(
        client,
        interrupt_id,
        {
            "decisions": [
                {
                    "type": "edit",
                    "edited_action": {"name": "borrow_book", "args": {"book_id": "b2"}},
                }
            ]
        },
    )

    assert called == [("borrow_book", {"book_id": "b2"})]
    assert resumed[-1]["type"] == "RUN_FINISHED"
    assert (resumed[-1].get("outcome") or {}).get("type") != "interrupt"
    tool_results = [m for m in model.seen[-1] if isinstance(m, ToolMessage)]
    assert len(tool_results) == 1
    assert "human reviewer replaced this tool call" in str(tool_results[0].content)
    assert 'Executed instead: borrow_book with arguments {"book_id": "b2"}.' in str(tool_results[0].content)
    assert "Loan created for b2; due in 14 days." in str(tool_results[0].content)


def test_reject_never_runs_the_tool_and_tells_the_model(monkeypatch):
    called: list[tuple[str, dict]] = []
    model = scripted_model(
        tool_call_message("borrow_book", {"book_id": "b1"}),
        AIMessage(content="Okay, I did not borrow it."),
    )
    client = make_client(monkeypatch, model, [borrow_tool(called), search_tool(called)])

    stream, interrupt_id = pause_events(client)
    assert called == []

    resumed = resume(
        client,
        interrupt_id,
        {"decisions": [{"type": "reject", "message": "No thanks"}]},
    )

    assert called == []
    assert resumed[-1]["type"] == "RUN_FINISHED"
    assert (resumed[-1].get("outcome") or {}).get("type") != "interrupt"
    text = "".join(e["delta"] for e in resumed if e["type"] == "TEXT_MESSAGE_CONTENT")
    assert "Okay, I did not borrow it." in text
    tool_results = [m for m in model.seen[-1] if isinstance(m, ToolMessage)]
    assert len(tool_results) == 1
    assert "reject" in str(tool_results[0].content).lower()
    assert "No thanks" in str(tool_results[0].content)


def test_read_only_tools_do_not_pause(monkeypatch):
    called: list[tuple[str, dict]] = []
    model = scripted_model(
        tool_call_message("search_books", {"query": "python"}),
        AIMessage(content="Found Fluent Python."),
    )
    client = make_client(monkeypatch, model, [borrow_tool(called), search_tool(called)])

    response = client.post(URL, json=run_input("Which Python books exist?"))
    assert response.status_code == 200
    stream = events(response)

    assert called == [("search_books", {"query": "python"})]
    last = stream[-1]
    assert last["type"] == "RUN_FINISHED"
    assert (last.get("outcome") or {}).get("type") != "interrupt"
    assert all(e["type"] != "RUN_FINISHED" or (e.get("outcome") or {}).get("type") != "interrupt" for e in stream)
    text = "".join(e["delta"] for e in stream if e["type"] == "TEXT_MESSAGE_CONTENT")
    assert "Found Fluent Python." in text
