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


async def _borrow_book(book_id: str) -> str:
    """Borrow one copy of a book for the current user.

    `book_id` comes from search_books or get_book. Use it when the user asks to
    borrow a specific book.
    """
    return await call_tool("borrow_book", {"book_id": book_id}, delegation=get_delegation())


async def _return_book(loan_id: str) -> str:
    """Return an active loan of the current user.

    `loan_id` comes from list_my_loans. Use it when the user asks to return a book.
    """
    return await call_tool("return_book", {"loan_id": loan_id}, delegation=get_delegation())


async def _create_book(
    title: str,
    author: str,
    isbn: str = "",
    year: int | None = None,
    copies: int = 1,
) -> str:
    """Add a book to the library catalogue (library admins only).

    Use it when an admin asks to add a new book. Readers are refused by Django.
    """
    arguments = {"title": title, "author": author, "isbn": isbn, "copies": copies}
    if year is not None:
        arguments["year"] = year
    return await call_tool("create_book", arguments, delegation=get_delegation())


async def _delete_book(book_id: str) -> str:
    """Delete a book from the library catalogue (library admins only).

    `book_id` comes from search_books or get_book. A book that has loans cannot be deleted.
    """
    return await call_tool("delete_book", {"book_id": book_id}, delegation=get_delegation())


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


async def _create_task(
    project_id: str,
    title: str,
    description: str = "",
    due_date: str = "",
) -> str:
    """Create a task in one of the current user's projects.

    `project_id` must come from list_my_projects; `due_date` is an optional ISO date
    (YYYY-MM-DD). Use it when the user asks to add a task.
    """
    return await call_tool(
        "create_task",
        {
            "project_id": project_id,
            "title": title,
            "description": description,
            "due_date": due_date,
        },
        delegation=get_delegation(),
    )


async def _update_task(
    task_id: str,
    title: str | None = None,
    description: str | None = None,
    status: str | None = None,
    due_date: str | None = None,
    project_id: str | None = None,
) -> str:
    """Update one of the current user's tasks.

    Only the fields provided are changed. `status` is TODO, DOING or DONE.
    `due_date` is an ISO date (YYYY-MM-DD), or an empty string to clear it.
    `project_id` moves the task to one of the user's projects.
    """
    arguments = {"task_id": task_id}
    for name, value in (
        ("title", title),
        ("description", description),
        ("status", status),
        ("due_date", due_date),
        ("project_id", project_id),
    ):
        if value is not None:
            arguments[name] = value
    return await call_tool("update_task", arguments, delegation=get_delegation())


async def _delete_task(task_id: str) -> str:
    """Delete one of the current user's tasks from its id."""
    return await call_tool("delete_task", {"task_id": task_id}, delegation=get_delegation())


async def _list_reminders(query: str = "", upcoming: bool = False) -> str:
    """List the current user's reading reminders, optionally filtered by text or upcoming only.

    Use it when the user asks what reminders they have or what is coming up.
    `upcoming=true` keeps only reminders in the future.
    """
    return await call_tool(
        "list_reminders",
        {"query": query, "upcoming": upcoming},
        delegation=get_delegation(),
    )


async def _create_reminder(
    title: str,
    remind_at: str,
    note: str = "",
    book_id: str = "",
) -> str:
    """Create a reading reminder for the current user.

    `remind_at` is an ISO date-time in the future (YYYY-MM-DDTHH:MM). `book_id` is
    optional and comes from search_books. Use it when the user asks to be reminded.
    """
    return await call_tool(
        "create_reminder",
        {"title": title, "remind_at": remind_at, "note": note, "book_id": book_id},
        delegation=get_delegation(),
    )


async def _update_reminder(
    reminder_id: str,
    title: str | None = None,
    note: str | None = None,
    remind_at: str | None = None,
    book_id: str | None = None,
) -> str:
    """Update one of the current user's reading reminders.

    Only the fields provided are changed. `reminder_id` comes from list_reminders;
    `remind_at` is an ISO date-time in the future; pass an empty `book_id` to detach
    the book.
    """
    arguments = {"reminder_id": reminder_id}
    for name, value in (
        ("title", title),
        ("note", note),
        ("remind_at", remind_at),
        ("book_id", book_id),
    ):
        if value is not None:
            arguments[name] = value
    return await call_tool("update_reminder", arguments, delegation=get_delegation())


async def _delete_reminder(reminder_id: str) -> str:
    """Delete one of the current user's reading reminders from its id."""
    return await call_tool("delete_reminder", {"reminder_id": reminder_id}, delegation=get_delegation())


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
            coroutine=_borrow_book,
            name="borrow_book",
            description=(
                "Borrow one copy of a book for the current user. "
                "`book_id` comes from search_books or get_book. "
                "Use it when the user asks to borrow a specific book."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_return_book,
            name="return_book",
            description=(
                "Return an active loan of the current user. "
                "`loan_id` comes from list_my_loans. Use it when the user asks to return a book."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_create_book,
            name="create_book",
            description=(
                "Add a book to the library catalogue (library admins only). "
                "Use it when an admin asks to add a new book. Readers are refused by Django."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_delete_book,
            name="delete_book",
            description=(
                "Delete a book from the library catalogue (library admins only). "
                "`book_id` comes from search_books or get_book. A book with loans cannot be deleted."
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
        StructuredTool.from_function(
            coroutine=_create_task,
            name="create_task",
            description=(
                "Create a task in one of the current user's projects. "
                "`project_id` comes from list_my_projects; `due_date` is an optional ISO date (YYYY-MM-DD). "
                "Use it when the user asks to add a task."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_update_task,
            name="update_task",
            description=(
                "Update one of the current user's tasks (title, description, status TODO/DOING/DONE, due date, project). "
                "Only provided fields change; pass an empty due_date to clear it."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_delete_task,
            name="delete_task",
            description=(
                "Delete one of the current user's tasks from its id. "
                "Use it when the user asks to remove a task."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_list_reminders,
            name="list_reminders",
            description=(
                "List the current user's reading reminders, optionally filtered by text or upcoming only. "
                "Use it when the user asks what reminders they have or what is coming up."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_create_reminder,
            name="create_reminder",
            description=(
                "Create a reading reminder for the current user. "
                "`remind_at` is an ISO date-time in the future (YYYY-MM-DDTHH:MM); "
                "`book_id` is optional and comes from search_books."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_update_reminder,
            name="update_reminder",
            description=(
                "Update one of the current user's reading reminders (title, note, future date/time, book). "
                "Only provided fields change; pass an empty book_id to detach the book."
            ),
        ),
        StructuredTool.from_function(
            coroutine=_delete_reminder,
            name="delete_reminder",
            description=(
                "Delete one of the current user's reading reminders from its id. "
                "Use it when the user asks to remove a reminder."
            ),
        ),
    ]