"""Minimal MCP client: one short stateless session per tool call."""
import httpx
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client

from app.config import get_settings


async def call_tool(name: str, arguments: dict, *, delegation: str) -> str:
    """Run one MCP tool on Django and return its text.

    `delegation` is the signed identity token Django stamped on the run: it is
    forwarded as a header, never as a model-chosen tool argument.
    """
    settings = get_settings()
    headers = {
        "X-Internal-Token": settings.internal_token,
        "X-Agent-Delegation": delegation,
    }
    async with httpx.AsyncClient(headers=headers, timeout=30) as http:
        async with streamable_http_client(settings.mcp_server_url, http_client=http) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.call_tool(name, arguments)
    return "\n".join(block.text for block in result.content if getattr(block, "text", None))
