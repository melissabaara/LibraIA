"""Delegation relay in the agent: middleware, ContextVar and MCP calls."""
import asyncio
from contextlib import asynccontextmanager
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.delegation import DelegationMiddleware, current_delegation, get_delegation

seen = {}


def test_get_delegation_defaults_to_empty_string():
    assert get_delegation() == ""


async def test_middleware_exposes_the_header_to_nested_tasks_and_resets():
    observed = {}

    async def inner_app(scope, receive, send):
        observed["handler"] = get_delegation()

        async def child():
            await asyncio.sleep(0)
            observed["child"] = get_delegation()

        await asyncio.create_task(child())

    middleware = DelegationMiddleware(inner_app)
    scope = {"type": "http", "headers": [(b"x-agent-delegation", b"signed-token")]}
    await middleware(scope, None, None)
    assert observed == {"handler": "signed-token", "child": "signed-token"}
    assert get_delegation() == ""


async def test_middleware_ignores_non_http_scopes():
    observed = []

    async def inner_app(scope, receive, send):
        observed.append(get_delegation())

    middleware = DelegationMiddleware(inner_app)
    await middleware({"type": "lifespan"}, None, None)
    assert observed == [""]


async def test_concurrent_requests_do_not_share_their_token():
    observed = []
    both_inside = asyncio.Event()

    async def inner_app(scope, receive, send):
        token = scope["headers"][0][1].decode()
        observed.append((token, get_delegation()))
        if len(observed) == 2:
            both_inside.set()
        await asyncio.wait_for(both_inside.wait(), 2)
        await asyncio.sleep(0)  # let the other request run between the two reads
        observed.append((token, get_delegation()))

    middleware = DelegationMiddleware(inner_app)

    async def request(token):
        scope = {"type": "http", "headers": [(b"x-agent-delegation", token.encode())]}
        await middleware(scope, None, None)

    await asyncio.gather(request("token-a"), request("token-b"))
    assert all(actual == expected for expected, actual in observed)
    assert {token for token, _actual in observed} == {"token-a", "token-b"}
    assert get_delegation() == ""


def test_middleware_wraps_a_mounted_sub_application():
    """Same shape as app.main: root middleware + mounted AG-UI sub-application."""
    sub = FastAPI()

    @sub.get("/stream")
    async def stream():
        async def child():
            await asyncio.sleep(0)
            return get_delegation()

        return {"in_handler": get_delegation(), "in_child": await asyncio.create_task(child())}

    root = FastAPI()
    root.add_middleware(DelegationMiddleware)
    root.mount("/api/v1/agui", sub)

    response = TestClient(root).get("/api/v1/agui/stream", headers={"X-Agent-Delegation": "mounted-token"})
    assert response.status_code == 200
    assert response.json() == {"in_handler": "mounted-token", "in_child": "mounted-token"}
    assert get_delegation() == ""


class FakeAsyncClient:
    instances = []

    def __init__(self, *, headers=None, timeout=None, **kwargs):
        self.headers = headers
        self.timeout = timeout
        FakeAsyncClient.instances.append(self)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


class FakeSession:
    def __init__(self, read, write):
        self.read = read
        self.write = write

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def initialize(self):
        pass

    async def call_tool(self, name, arguments):
        seen["call"] = (name, arguments)
        return SimpleNamespace(
            content=[SimpleNamespace(text="line one"), SimpleNamespace(text=""), SimpleNamespace(text="line two")]
        )


@asynccontextmanager
async def fake_streamable_http_client(url, http_client=None):
    seen["url"] = url
    seen["http_client"] = http_client
    yield ("read-stream", "write-stream")


def patch_mcp_client(monkeypatch, mcp_client):
    seen.clear()
    FakeAsyncClient.instances.clear()
    monkeypatch.setattr(
        mcp_client,
        "get_settings",
        lambda: SimpleNamespace(internal_token="internal-secret", mcp_server_url="http://backend:8500/api/v1/mcp"),
    )
    monkeypatch.setattr(mcp_client.httpx, "AsyncClient", FakeAsyncClient)
    monkeypatch.setattr(mcp_client, "streamable_http_client", fake_streamable_http_client)
    monkeypatch.setattr(mcp_client, "ClientSession", FakeSession)


async def test_call_tool_sends_the_delegation_from_the_context(monkeypatch):
    from app.tools import mcp_client

    patch_mcp_client(monkeypatch, mcp_client)

    token = current_delegation.set("signed-from-context")
    try:
        text = await mcp_client.call_tool("list_my_loans", {"x": 1})
    finally:
        current_delegation.reset(token)

    assert text == "line one\nline two"
    assert seen["call"] == ("list_my_loans", {"x": 1})
    assert seen["url"] == "http://backend:8500/api/v1/mcp"
    assert isinstance(seen["http_client"], FakeAsyncClient)
    assert FakeAsyncClient.instances[0].headers == {
        "X-Internal-Token": "internal-secret",
        "X-Agent-Delegation": "signed-from-context",
    }
    assert get_delegation() == ""


async def test_call_tool_prefers_an_explicit_delegation(monkeypatch):
    from app.tools import mcp_client

    patch_mcp_client(monkeypatch, mcp_client)

    token = current_delegation.set("from-context")
    try:
        await mcp_client.call_tool("get_book", {"book_id": "abc"}, delegation="explicit-token")
    finally:
        current_delegation.reset(token)

    assert FakeAsyncClient.instances[0].headers["X-Agent-Delegation"] == "explicit-token"


async def test_build_tools_exposes_the_read_and_write_tools_and_forwards_the_delegation(monkeypatch):
    from app import tools as tools_module

    calls = []

    async def fake_call_tool(name, arguments, *, delegation=None):
        calls.append((name, arguments, delegation))
        return "[]"

    monkeypatch.setattr(tools_module, "call_tool", fake_call_tool)
    built = {tool.name: tool for tool in tools_module.build_tools()}
    assert set(built) == {
        "search_books",
        "get_book",
        "borrow_book",
        "return_book",
        "create_book",
        "delete_book",
        "list_my_loans",
        "list_my_projects",
        "list_my_tasks",
        "create_task",
        "update_task",
        "delete_task",
        "list_reminders",
        "create_reminder",
        "update_reminder",
        "delete_reminder",
    }
    assert all(tool.description for tool in built.values())

    token = current_delegation.set("tool-token")
    try:
        await built["search_books"].ainvoke({"query": "python", "only_available": True})
        await built["get_book"].ainvoke({"book_id": "book-id"})
        await built["borrow_book"].ainvoke({"book_id": "book-id"})
        await built["return_book"].ainvoke({"loan_id": "loan-id"})
        await built["create_book"].ainvoke(
            {"title": "Clean Code", "author": "R. Martin", "isbn": "123", "year": 2008, "copies": 2}
        )
        await built["create_book"].ainvoke({"title": "Minimal", "author": "A"})
        await built["delete_book"].ainvoke({"book_id": "book-id"})
        await built["list_my_loans"].ainvoke({})
        await built["list_my_projects"].ainvoke({})
        await built["list_my_tasks"].ainvoke({"status": "TODO", "query": "tests", "project_id": "project-id"})
        await built["create_task"].ainvoke({"project_id": "project-id", "title": "New task"})
        await built["update_task"].ainvoke({"task_id": "task-id", "status": "DONE"})
        await built["delete_task"].ainvoke({"task_id": "task-id"})
        await built["list_reminders"].ainvoke({"query": "python", "upcoming": True})
        await built["create_reminder"].ainvoke(
            {"title": "Read Fluent Python", "remind_at": "2026-12-25T18:00", "note": "Evening", "book_id": "book-id"}
        )
        await built["update_reminder"].ainvoke({"reminder_id": "reminder-id", "title": "Read chapter 2"})
        await built["delete_reminder"].ainvoke({"reminder_id": "reminder-id"})
    finally:
        current_delegation.reset(token)

    assert calls == [
        ("search_books", {"query": "python", "only_available": True}, "tool-token"),
        ("get_book", {"book_id": "book-id"}, "tool-token"),
        ("borrow_book", {"book_id": "book-id"}, "tool-token"),
        ("return_book", {"loan_id": "loan-id"}, "tool-token"),
        (
            "create_book",
            {"title": "Clean Code", "author": "R. Martin", "isbn": "123", "copies": 2, "year": 2008},
            "tool-token",
        ),
        ("create_book", {"title": "Minimal", "author": "A", "isbn": "", "copies": 1}, "tool-token"),
        ("delete_book", {"book_id": "book-id"}, "tool-token"),
        ("list_my_loans", {}, "tool-token"),
        ("list_my_projects", {}, "tool-token"),
        ("list_my_tasks", {"status": "TODO", "query": "tests", "project_id": "project-id"}, "tool-token"),
        (
            "create_task",
            {"project_id": "project-id", "title": "New task", "description": "", "due_date": ""},
            "tool-token",
        ),
        ("update_task", {"task_id": "task-id", "status": "DONE"}, "tool-token"),
        ("delete_task", {"task_id": "task-id"}, "tool-token"),
        ("list_reminders", {"query": "python", "upcoming": True}, "tool-token"),
        (
            "create_reminder",
            {"title": "Read Fluent Python", "remind_at": "2026-12-25T18:00", "note": "Evening", "book_id": "book-id"},
            "tool-token",
        ),
        ("update_reminder", {"reminder_id": "reminder-id", "title": "Read chapter 2"}, "tool-token"),
        ("delete_reminder", {"reminder_id": "reminder-id"}, "tool-token"),
    ]