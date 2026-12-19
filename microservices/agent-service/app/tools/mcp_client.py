"""Minimal MCP client: one short stateless session per tool call."""
import httpx
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client

from app.config import get_settings
from app.delegation import get_delegation


async def call_tool(name: str, arguments: dict, *, delegation: str | None = None) -> str:
    """Run one MCP tool on Django and return its text.

    `delegation` is the signed identity token Django stamped on the run: it is
    forwarded as a header, never as a model-chosen tool argument. When omitted,
    it is read from the current request's ContextVar (set by DelegationMiddleware).
    """
    settings = get_settings()
    token = get_delegation() if delegation is None else delegation
    headers = {
        "X-Internal-Token": settings.internal_token,
        "X-Agent-Delegation": token,
    }
    async with httpx.AsyncClient(headers=headers, timeout=30) as http:
        async with streamable_http_client(settings.mcp_server_url, http_client=http) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.call_tool(name, arguments)
    return "\n".join(block.text for block in result.content if getattr(block, "text", None))
