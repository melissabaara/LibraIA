"""Signed identity of the user, relayed from Django to the MCP server.

Django stamps `X-Agent-Delegation` on every run. Tool functions run deeper in
the graph and cannot read the HTTP request, so an ASGI middleware stores the
header in a ContextVar for the duration of the request. A ContextVar (never a
global variable) is safe for concurrent users.
"""
from __future__ import annotations

from contextvars import ContextVar
from typing import Any

current_delegation: ContextVar[str] = ContextVar("current_delegation", default="")


def get_delegation() -> str:
    """The signed delegation token of the request being served (or "")."""
    return current_delegation.get()


class DelegationMiddleware:
    """ASGI middleware: expose `X-Agent-Delegation` in `current_delegation`."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive, send) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        headers = {key.lower(): value for key, value in scope.get("headers", [])}
        raw = headers.get(b"x-agent-delegation", b"")
        token = current_delegation.set(raw.decode("latin-1"))
        try:
            await self.app(scope, receive, send)
        finally:
            current_delegation.reset(token)
