"""MCP server served next to Django (mounted on /api/v1/mcp in config/asgi.py).

Tools are thin wrappers over the SAME functions the REST API uses (`apps.*.services`):
the permissions and business rules stay in one place. The model never touches the
database: it asks for a tool by name and Django runs the matching function.
"""
import json

from django.conf import settings
from mcp.server.mcpserver import Context, MCPServer

from apps.library import services as library

mcp_server = MCPServer(
    "libraia",
    title=settings.PRODUCT_NAME,
    instructions=(
        "Internal server. Tools act on behalf of the user identified by the request "
        "headers: NEVER ask the model for a user id."
    ),
)


def search_books(ctx: Context, query: str = "", only_available: bool = False) -> str:
    """Search the library catalogue by title, author, ISBN or document text.

    Use it whenever the user asks which books exist or whether a book is available.
    Returns at most 20 books.
    """
    books = library.search_books(query, only_available)[:20]
    return json.dumps(
        [{"id": str(b.id), "title": b.title, "author": b.author, "available": b.available} for b in books]
    )


mcp_server.tool(name="search_books", title="Search books", structured_output=False)(search_books)
