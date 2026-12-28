"""MCP server served next to Django (mounted on /api/v1/mcp in config/asgi.py).

Tools are thin wrappers over the SAME functions the REST API uses (`apps.*.services`):
the permissions and business rules stay in one place. The model never touches the
database: it asks for a tool by name and Django runs the matching function.
"""
import functools
import json
import logging
import secrets
from datetime import date, datetime
from uuid import UUID

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core import signing
from django.core.exceptions import ValidationError
from django.core.serializers.json import DjangoJSONEncoder
from django.db.models import Count, Q
from mcp.server.mcpserver import Context, MCPServer

from apps.library import services as library
from apps.library.serializers import BookSerializer, LoanSerializer
from apps.reading import services as reading
from apps.reading.serializers import ReminderSerializer
from apps.tasks import services as tasks
from apps.tasks.models import Task
from apps.tasks.serializers import ProjectSerializer, TaskSerializer

# Must match `apps/chat/services/agui.py`: Django signs, the MCP server verifies.
DELEGATION_SALT = "agent-delegation"
DELEGATION_MAX_AGE = 300  # seconds

MAX_ROWS = 20

logger = logging.getLogger(__name__)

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


def _refusal(code: str, error: str) -> str:
    """A refusal the model can read and explain: {"ok": false, "code": ..., "error": ...}."""
    return json.dumps({"ok": False, "code": code, "error": error})


def _dump(data) -> str:
    """Serialize serializer output to JSON, encoding UUIDs and datetimes like DRF does."""
    return json.dumps(data, cls=DjangoJSONEncoder)


def _log_outcome(result: str) -> str:
    """Short outcome label for the tool-call log: "ok" or "refused:<code>"."""
    try:
        data = json.loads(result)
    except (TypeError, ValueError):
        return "ok"
    if isinstance(data, dict) and data.get("ok") is False:
        return f"refused:{data.get('code', 'unknown')}"
    return "ok"


def logged_tool(func):
    """Log every tool call with the authenticated user id (never the arguments)."""

    @functools.wraps(func)
    def wrapper(ctx: Context, *args, **kwargs):
        try:
            user = user_from_context(ctx)
        except Exception:
            logger.warning("mcp tool=%s user_id=- outcome=unauthorized", func.__name__)
            raise
        try:
            result = func(ctx, *args, **kwargs)
        except Exception:
            logger.warning("mcp tool=%s user_id=%s outcome=error", func.__name__, user.pk, exc_info=True)
            raise
        logger.info("mcp tool=%s user_id=%s outcome=%s", func.__name__, user.pk, _log_outcome(result))
        return result

    return wrapper


@logged_tool
def search_books(ctx: Context, query: str = "", only_available: bool = False) -> str:
    """Search the library catalogue by title, author, ISBN or document text.

    Use it whenever the user asks which books exist or whether a book is available.
    Returns at most 20 books, as `{"type": "books", "items": [...], "total": N}`
    where each item has the same shape as `GET /api/library/books`.
    """
    user_from_context(ctx)
    books = library.search_books(query, only_available)
    total = books.count()
    items = BookSerializer(books[:MAX_ROWS], many=True).data
    return _dump({"type": "books", "items": items, "total": total})


@logged_tool
def get_book(ctx: Context, book_id: str) -> str:
    """Get one book's full details and availability from its id.

    Use it when the user asks about a specific book (ISBN, year, copies, availability)
    or to confirm details of a book returned by search_books.
    `book_id` must be an id returned by search_books.
    Returns `{"type": "book", "item": {...}}` with the same shape as the REST API.
    """
    user_from_context(ctx)
    book = library.get_book(book_id)
    if book is None:
        return _refusal("book_not_found", "This book does not exist.")
    return _dump({"type": "book", "item": BookSerializer(book).data})


@logged_tool
def list_my_loans(ctx: Context) -> str:
    """List the current user's active (not yet returned) loans.

    Use it when the user asks what they have borrowed, when a loan is due, or
    whether they are late. Returns at most 20 loans as
    `{"type": "loans", "items": [...], "total": N}` using the REST loan serializer.
    """
    user = user_from_context(ctx)
    loans = library.visible_loans(user).filter(returned_at__isnull=True)
    total = loans.count()
    items = LoanSerializer(loans[:MAX_ROWS], many=True).data
    return _dump({"type": "loans", "items": items, "total": total})


@logged_tool
def list_my_projects(ctx: Context) -> str:
    """List the current user's projects (names and descriptions).

    Use it when the user asks which projects they have, or before filtering
    tasks with list_my_tasks. Returns at most 20 projects as
    `{"type": "projects", "items": [...], "total": N}` using the REST serializer.
    """
    user = user_from_context(ctx)
    projects = (
        tasks.visible_projects(user)
        .select_related("owner")
        .annotate(task_count=Count("tasks"), open_count=Count("tasks", filter=~Q(tasks__status=Task.Status.DONE)))
        .order_by("name", "pk")
    )
    total = projects.count()
    items = ProjectSerializer(projects[:MAX_ROWS], many=True).data
    return _dump({"type": "projects", "items": items, "total": total})


@logged_tool
def list_my_tasks(ctx: Context, status: str = "", query: str = "", project_id: str = "") -> str:
    """List the current user's tasks, optionally filtered by status, text or project.

    Use it when the user asks what they have to do, their pending tasks, or the
    tasks of a project. `status` is one of TODO, DOING, DONE. `query` matches
    the title and description. `project_id` is an id returned by list_my_projects.
    Returns at most 20 tasks as `{"type": "tasks", "items": [...], "total": N}`
    using the REST task serializer.
    """
    user = user_from_context(ctx)
    if status and status not in Task.Status.values:
        return _refusal("invalid_status", f"Status must be one of {', '.join(Task.Status.values)}.")
    try:
        found = tasks.search_tasks(user, project=project_id or None, status=status, query=query)
        total = found.count()
        items = TaskSerializer(found[:MAX_ROWS], many=True).data
    except (ValidationError, ValueError, TypeError):
        return _refusal("project_not_found", "This project does not exist.")
    return _dump({"type": "tasks", "items": items, "total": total})


@logged_tool
def borrow_book(ctx: Context, book_id: str) -> str:
    """Borrow one copy of a book for the current user.

    Use it when the user asks to borrow a specific book. `book_id` must be an id
    returned by search_books or get_book. Returns the loan id and due date, or a
    refusal (`book_not_found`, `already_borrowed`, `no_copy_left`).
    """
    user = user_from_context(ctx)
    try:
        loan = library.borrow_book(user, book_id)
    except library.LibraryError as exc:
        return _refusal(exc.code, exc.message)
    except (ValidationError, ValueError, TypeError):
        return _refusal("book_not_found", "This book does not exist.")
    return json.dumps(
        {
            "ok": True,
            "loan_id": str(loan.id),
            "due_at": loan.due_at.isoformat(),
        }
    )


@logged_tool
def return_book(ctx: Context, loan_id: str) -> str:
    """Return an active loan (mark the borrowed book as returned) for the current user.

    Use it when the user asks to return a book they borrowed. `loan_id` is an id
    returned by list_my_loans. A reader can only return their own loans; an admin
    can return any loan. Returns the returned loan id and return time, or a refusal
    (`loan_not_found`, `already_returned`).
    """
    user = user_from_context(ctx)
    try:
        loan = library.return_loan(user, loan_id)
    except library.LibraryError as exc:
        return _refusal(exc.code, exc.message)
    except (ValidationError, ValueError, TypeError):
        return _refusal("loan_not_found", "This loan does not exist.")
    return json.dumps(
        {
            "ok": True,
            "loan_id": str(loan.id),
            "returned_at": loan.returned_at.isoformat(),
        }
    )

@logged_tool
def create_book(
    ctx: Context,
    title: str,
    author: str,
    isbn: str = "",
    year: int | None = None,
    copies: int = 1,
) -> str:
    """Add a book to the library catalogue. Only library admins can do this.

    Use it when the user asks to add a new book. Returns the new book id, or a
    refusal (`forbidden` for a non-admin, `document_not_found`).
    """
    user = user_from_context(ctx)
    try:
        book = library.create_book(
            user,
            title=title,
            author=author,
            isbn=isbn,
            year=year,
            copies=copies,
        )
    except library.LibraryError as exc:
        return _refusal(exc.code, exc.message)
    return json.dumps({"ok": True, "book_id": str(book.id)})


@logged_tool
def delete_book(ctx: Context, book_id: str) -> str:
    """Delete a book from the library catalogue. Only library admins can do this.

    `book_id` is an id returned by search_books or get_book. A book that has ever
    been lent cannot be deleted. Returns a refusal (`forbidden`, `book_not_found`,
    `book_has_loans`) when the action is not allowed.
    """
    user = user_from_context(ctx)
    try:
        library.delete_book(user, book_id)
    except library.LibraryError as exc:
        return _refusal(exc.code, exc.message)
    except (ValidationError, ValueError, TypeError):
        return _refusal("book_not_found", "This book does not exist.")
    return json.dumps({"ok": True, "book_id": str(book_id)})


def _parse_due_date(value: str) -> date | None:
    """ISO date (YYYY-MM-DD), or None when blank; raises ValueError when malformed."""
    value = value.strip()
    return date.fromisoformat(value) if value else None


@logged_tool
def create_task(
    ctx: Context,
    project_id: str,
    title: str,
    description: str = "",
    due_date: str = "",
) -> str:
    """Create a task in one of the current user's projects.

    Use it when the user asks to add a task. `project_id` must come from
    list_my_projects; `due_date` is an optional ISO date (YYYY-MM-DD). Returns
    the new task id, or a refusal (`project_not_found`, `title_required`,
    `invalid_due_date`).
    """
    user = user_from_context(ctx)
    try:
        due = _parse_due_date(due_date)
    except ValueError:
        return _refusal("invalid_due_date", "Due date must be an ISO date (YYYY-MM-DD).")
    try:
        task = tasks.create_task(
            user,
            project_id=project_id,
            title=title,
            description=description,
            due_date=due,
        )
    except tasks.TaskError as exc:
        return _refusal(exc.code, exc.message)
    except (ValidationError, ValueError, TypeError):
        return _refusal("project_not_found", "This project does not exist.")
    return json.dumps({"ok": True, "task_id": str(task.id)})


@logged_tool
def update_task(
    ctx: Context,
    task_id: str,
    title: str | None = None,
    description: str | None = None,
    status: str | None = None,
    due_date: str | None = None,
    project_id: str | None = None,
) -> str:
    """Update one of the current user's tasks.

    Only the fields provided are changed. `task_id` comes from list_my_tasks.
    `status` is TODO, DOING or DONE. `due_date` is an ISO date (YYYY-MM-DD), or
    an empty string to clear it. `project_id` moves the task to one of the
    user's projects. Returns the task id, or a refusal (`task_not_found`,
    `title_required`, `invalid_status`, `invalid_due_date`, `project_not_found`).
    """
    user = user_from_context(ctx)
    fields = {}
    if title is not None:
        fields["title"] = title
    if description is not None:
        fields["description"] = description
    if status is not None:
        fields["status"] = status
    if due_date is not None:
        try:
            fields["due_date"] = _parse_due_date(due_date)
        except ValueError:
            return _refusal("invalid_due_date", "Due date must be an ISO date (YYYY-MM-DD).")
    if project_id is not None:
        try:
            UUID(project_id)
        except (ValueError, TypeError, AttributeError):
            return _refusal("project_not_found", "This project does not exist.")
        fields["project_id"] = project_id
    try:
        task = tasks.update_task(user, task_id, **fields)
    except tasks.TaskError as exc:
        return _refusal(exc.code, exc.message)
    except (ValidationError, ValueError, TypeError):
        return _refusal("task_not_found", "This task does not exist.")
    return json.dumps({"ok": True, "task_id": str(task.id)})


@logged_tool
def delete_task(ctx: Context, task_id: str) -> str:
    """Delete one of the current user's tasks.

    `task_id` comes from list_my_tasks. Returns the deleted task id, or a refusal
    (`task_not_found`).
    """
    user = user_from_context(ctx)
    try:
        tasks.delete_task(user, task_id)
    except tasks.TaskError as exc:
        return _refusal(exc.code, exc.message)
    except (ValidationError, ValueError, TypeError):
        return _refusal("task_not_found", "This task does not exist.")
    return json.dumps({"ok": True, "task_id": str(task_id)})

def _parse_remind_at(value: str) -> datetime:
    """ISO date-time (YYYY-MM-DDTHH:MM[:SS]); raises ValueError when malformed."""
    return datetime.fromisoformat(value.strip())


@logged_tool
def list_reminders(ctx: Context, query: str = "", upcoming: bool = False) -> str:
    """List the current user's reading reminders, optionally filtered by text or upcoming only.

    Use it when the user asks what reminders they have, what is coming up, or to find
    a reminder id. Returns at most 20 reminders as
    `{"type": "reminders", "items": [...], "total": N}` using the REST serializer.
    """
    user = user_from_context(ctx)
    reminders = reading.search_reminders(user, query=query, upcoming=upcoming)
    total = reminders.count()
    items = ReminderSerializer(reminders[:MAX_ROWS], many=True).data
    return _dump({"type": "reminders", "items": items, "total": total})


@logged_tool
def create_reminder(
    ctx: Context,
    title: str,
    remind_at: str,
    note: str = "",
    book_id: str = "",
) -> str:
    """Create a reading reminder for the current user.

    `remind_at` is an ISO date-time in the future (for example 2026-12-25T18:00:00).
    `book_id` is optional and comes from search_books. Returns the new reminder id, or
    a refusal (`title_required`, `invalid_remind_at`, `remind_at_in_past`,
    `duplicate_reminder`, `book_not_found`).
    """
    user = user_from_context(ctx)
    try:
        moment = _parse_remind_at(remind_at)
    except (ValueError, TypeError):
        return _refusal("invalid_remind_at", "The reminder date must be an ISO date and time (YYYY-MM-DDTHH:MM).")
    try:
        reminder = reading.create_reminder(
            user,
            title=title,
            remind_at=moment,
            note=note,
            book_id=book_id or None,
        )
    except reading.ReminderError as exc:
        return _refusal(exc.code, exc.message)
    return json.dumps({"ok": True, "reminder_id": str(reminder.id), "remind_at": reminder.remind_at.isoformat()})


@logged_tool
def update_reminder(
    ctx: Context,
    reminder_id: str,
    title: str | None = None,
    note: str | None = None,
    remind_at: str | None = None,
    book_id: str | None = None,
) -> str:
    """Update one of the current user's reading reminders.

    Only the provided fields change. `reminder_id` comes from list_reminders.
    `remind_at` is an ISO date-time in the future. Pass an empty `book_id` to detach
    the book. Returns the reminder id, or a refusal (`reminder_not_found`,
    `title_required`, `invalid_remind_at`, `remind_at_in_past`, `duplicate_reminder`,
    `book_not_found`).
    """
    user = user_from_context(ctx)
    fields = {}
    if title is not None:
        fields["title"] = title
    if note is not None:
        fields["note"] = note
    if remind_at is not None:
        try:
            fields["remind_at"] = _parse_remind_at(remind_at)
        except (ValueError, TypeError):
            return _refusal("invalid_remind_at", "The reminder date must be an ISO date and time (YYYY-MM-DDTHH:MM).")
    if book_id is not None:
        fields["book_id"] = book_id or None
    try:
        reminder = reading.update_reminder(user, reminder_id, **fields)
    except reading.ReminderError as exc:
        return _refusal(exc.code, exc.message)
    return json.dumps({"ok": True, "reminder_id": str(reminder.id)})


@logged_tool
def delete_reminder(ctx: Context, reminder_id: str) -> str:
    """Delete one of the current user's reading reminders.

    `reminder_id` comes from list_reminders. Returns the deleted reminder id, or a
    refusal (`reminder_not_found`).
    """
    user = user_from_context(ctx)
    try:
        reading.delete_reminder(user, reminder_id)
    except reading.ReminderError as exc:
        return _refusal(exc.code, exc.message)
    return json.dumps({"ok": True, "reminder_id": str(reminder_id)})


mcp_server.tool(name="search_books", title="Search books", structured_output=False)(search_books)
mcp_server.tool(name="get_book", title="Get book", structured_output=False)(get_book)
mcp_server.tool(name="list_my_loans", title="List my loans", structured_output=False)(list_my_loans)
mcp_server.tool(name="list_my_projects", title="List my projects", structured_output=False)(list_my_projects)
mcp_server.tool(name="list_my_tasks", title="List my tasks", structured_output=False)(list_my_tasks)
mcp_server.tool(name="borrow_book", title="Borrow book", structured_output=False)(borrow_book)
mcp_server.tool(name="return_book", title="Return book", structured_output=False)(return_book)
mcp_server.tool(name="create_book", title="Create book", structured_output=False)(create_book)
mcp_server.tool(name="delete_book", title="Delete book", structured_output=False)(delete_book)
mcp_server.tool(name="create_task", title="Create task", structured_output=False)(create_task)
mcp_server.tool(name="update_task", title="Update task", structured_output=False)(update_task)
mcp_server.tool(name="delete_task", title="Delete task", structured_output=False)(delete_task)
mcp_server.tool(name="list_reminders", title="List reminders", structured_output=False)(list_reminders)
mcp_server.tool(name="create_reminder", title="Create reminder", structured_output=False)(create_reminder)
mcp_server.tool(name="update_reminder", title="Update reminder", structured_output=False)(update_reminder)
mcp_server.tool(name="delete_reminder", title="Delete reminder", structured_output=False)(delete_reminder)