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


async def _get_book(book_id: str) -> str:
    """Get one book's full details and availability from its id.

    Use it when the user asks about a specific book (ISBN, year, copies,
    availability). `book_id` must be an id returned by search_books.
    """
    return await call_tool("get_book", {"book_id": book_id}, delegation=get_delegation())


async def _list_my_loans() -> str:
    """List the current user's active (not returned) loans with due dates and overdue flags.

    Use it when the user asks what they have borrowed, when it is due, or
    whether they are late.
    """
    return await call_tool("list_my_loans", {}, delegation=get_delegation())


async def _list_my_projects() -> str:
    """List the current user's projects with their descriptions.

    Use it when the user asks which projects they have, or before listing tasks.
    """
    return await call_tool("list_my_projects", {}, delegation=get_delegation())


async def _list_my_tasks(status: str = "", query: str = "", project_id: str = "") -> str:
    """List the current user's tasks, optionally filtered by status, text or project.

    `status` is one of TODO, DOING, DONE. `query` matches title and description.
    `project_id` is an id returned by list_my_projects.
    """
    return await call_tool(
        "list_my_tasks",
        {"status": status, "query": query, "project_id": project_id},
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
        ),
        StructuredTool.from_function(
            coroutine=_get_book,
            name="get_book",
            description=(
                "Get one book's full details (ISBN, year, copies, availability) from its id. "
                "Use it when the user asks about a specific book. `book_id` comes from search_books."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_list_my_loans,
            name="list_my_loans",
            description=(
                "List the current user's active loans with their due dates and whether they are overdue. "
                "Use it when the user asks what they have borrowed or when to return it."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_list_my_projects,
            name="list_my_projects",
            description=(
                "List the current user's projects. "
                "Use it when the user asks which projects they have or to find a project id."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_list_my_tasks,
            name="list_my_tasks",
            description=(
                "List the current user's tasks, optionally filtered by status (TODO, DOING, DONE), "
                "search text or project id. Use it when the user asks what they have to do."
            ),
        ),
    ]