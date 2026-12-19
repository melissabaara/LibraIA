"""MCP server served next to Django (mounted on /api/v1/mcp in config/asgi.py).

Tools are thin wrappers over the SAME functions the REST API uses (`apps.*.services`):
the permissions and business rules stay in one place. The model never touches the
database: it asks for a tool by name and Django runs the matching function.
"""
import json
import secrets

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core import signing
from django.core.exceptions import ValidationError
from mcp.server.mcpserver import Context, MCPServer

from apps.library import services as library

# Must match `apps/chat/services/agui.py`: Django signs, the MCP server verifies.
DELEGATION_SALT = "agent-delegation"
DELEGATION_MAX_AGE = 300  # seconds

mcp_server = MCPServer(
    "libraia",
    title=settings.PRODUCT_NAME,
    instructions=(
        "Internal server. Tools act on behalf of the user identified by the request "
        "headers: NEVER ask the model for a user id."
    ),
)


def request_header(ctx: Context, name: str) -> str:
    """One HTTP header of the current request, matched case-insensitively ("" if absent)."""
    headers = ctx.headers or {}
    wanted = name.lower()
    for key, value in headers.items():
        if key.lower() == wanted:
            return value
    return ""


def require_internal(ctx: Context) -> None:
    """Only agent-service (which holds X-Internal-Token) may call these tools."""
    expected = (settings.INTERNAL_TOKEN or "").strip()
    if not expected:
        # Fail closed: no configured token means nobody is authenticated.
        raise PermissionError("internal token not configured")
    if not secrets.compare_digest(request_header(ctx, "x-internal-token"), expected):
        raise PermissionError("invalid internal token")


def user_from_context(ctx: Context):
    """The Django user Django signed for this run. Never a tool argument.

    Raises PermissionError when the internal token is wrong/absent, when the
    delegation token is missing, forged, expired, or names an inactive/unknown
    user. The model can never choose the identity: it is not a tool argument.
    """
    require_internal(ctx)
    token = request_header(ctx, "x-agent-delegation")
    try:
        data = signing.loads(token, salt=DELEGATION_SALT, max_age=DELEGATION_MAX_AGE)
    except signing.BadSignature:
        raise PermissionError("invalid delegation") from None
    user_id = data.get("u") if isinstance(data, dict) else None
    if not user_id:
        raise PermissionError("invalid delegation")
    try:
        user = get_user_model().objects.filter(pk=user_id, is_active=True).first()
    except (ValidationError, ValueError, TypeError):
        user = None
    if user is None:
        raise PermissionError("invalid delegation")
    return user


def search_books(ctx: Context, query: str = "", only_available: bool = False) -> str:
    """Search the library catalogue by title, author, ISBN or document text.

    Use it whenever the user asks which books exist or whether a book is available.
    Returns at most 20 books.
    """
    user_from_context(ctx)
    books = library.search_books(query, only_available)[:20]
    return json.dumps(
        [{"id": str(b.id), "title": b.title, "author": b.author, "available": b.available} for b in books]
    )


mcp_server.tool(name="search_books", title="Search books", structured_output=False)(search_books)
