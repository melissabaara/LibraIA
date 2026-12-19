"""Tools the agent can call, exposed by the Django MCP server.

The agent never queries the database: each LangChain tool opens a short MCP
session back to Django, where the business rules and permissions live.
"""
from langchain_core.tools import BaseTool, StructuredTool

from app.delegation import get_delegation
from app.tools.mcp_client import call_tool


async def _search_books(query: str = "", only_available: bool = False) -> str:
    """Search the library catalogue by title, author, ISBN or document text.

    Use it whenever the user asks which books exist or whether a book is available.
    Returns at most 20 books.
    """
    return await call_tool(
        "search_books",
        {"query": query, "only_available": only_available},
        delegation=get_delegation(),
    )


def build_tools() -> list[BaseTool]:
    return [
        StructuredTool.from_function(
            coroutine=_search_books,
            name="search_books",
            description=(
                "Search the library catalogue by title, author, ISBN or document text. "
                "Use it whenever the user asks which books exist or whether a book is available. "
                "Never invent a book title: answer from the tool result."
            ),
        )
    ]
