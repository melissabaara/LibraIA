"""The MCP write tools: owner permissions, admin-only catalogue changes, refusals returned."""
import json
import uuid
from datetime import date
from types import SimpleNamespace

import pytest
from django.core import signing

from apps.library.models import Book, Loan
from apps.mcp import server
from apps.tasks.models import Project, Task

pytestmark = pytest.mark.django_db
INTERNAL = "internal-token-for-tests"


@pytest.fixture(autouse=True)
def mcp_settings(settings):
    settings.INTERNAL_TOKEN = INTERNAL


def ctx_for(user=None, *, internal=INTERNAL):
    headers = {"x-internal-token": internal}
    if user is not None:
        headers["x-agent-delegation"] = signing.dumps({"u": str(user.pk)}, salt=server.DELEGATION_SALT)
    return SimpleNamespace(headers=headers)


def call(tool, user, *args, **kwargs):
    return json.loads(tool(ctx_for(user), *args, **kwargs))


@pytest.fixture
def book():
    return Book.objects.create(title="Fluent Python", author="Luciano Ramalho", isbn="978-1491946008", year=2022, copies=1)


@pytest.fixture
def projects(reader, bob, library_admin):
    return (
        Project.objects.create(owner=reader, name="Reader project"),
        Project.objects.create(owner=bob, name="Bob project"),
        Project.objects.create(owner=library_admin, name="Admin project"),
    )


WRITE_CALLS = (
    ("borrow_book", lambda ctx: server.borrow_book(ctx, str(uuid.uuid4()))),
    ("return_book", lambda ctx: server.return_book(ctx, str(uuid.uuid4()))),
    ("create_book", lambda ctx: server.create_book(ctx, title="X", author="Y")),
    ("delete_book", lambda ctx: server.delete_book(ctx, str(uuid.uuid4()))),
    ("create_task", lambda ctx: server.create_task(ctx, str(uuid.uuid4()), "x")),
    ("update_task", lambda ctx: server.update_task(ctx, str(uuid.uuid4()), title="x")),
    ("delete_task", lambda ctx: server.delete_task(ctx, str(uuid.uuid4()))),
)


class TestWriteToolsIdentity:
    @pytest.mark.parametrize("name,call_tool", WRITE_CALLS, ids=[name for name, _ in WRITE_CALLS])
    def test_missing_delegation_is_refused(self, name, call_tool):
        with pytest.raises(PermissionError):
            call_tool(ctx_for(None))

    @pytest.mark.parametrize("name,call_tool", WRITE_CALLS, ids=[name for name, _ in WRITE_CALLS])
    def test_bad_internal_token_is_refused(self, reader, name, call_tool):
        with pytest.raises(PermissionError):
            call_tool(ctx_for(reader, internal="wrong-token"))


class TestBorrowAndReturn:
    def test_reader_borrows_and_returns_their_own_loan(self, reader, book):
        borrowed = call(server.borrow_book, reader, str(book.pk))
        assert borrowed["ok"] is True
        loan = Loan.objects.get(pk=borrowed["loan_id"])
        assert loan.borrower == reader and loan.returned_at is None
        assert borrowed["due_at"] == loan.due_at.isoformat()

        returned = call(server.return_book, reader, str(loan.pk))
        assert returned["ok"] is True and returned["loan_id"] == str(loan.pk)
        loan.refresh_from_db()
        assert loan.returned_at is not None
        assert returned["returned_at"] == loan.returned_at.isoformat()

    def test_borrow_refusals_are_returned_as_json(self, reader, bob, book):
        first = call(server.borrow_book, reader, str(book.pk))
        assert first["ok"] is True

        again = call(server.borrow_book, reader, str(book.pk))
        assert again["ok"] is False and again["code"] == "already_borrowed"

        taken = call(server.borrow_book, bob, str(book.pk))
        assert taken["ok"] is False and taken["code"] == "no_copy_left"

        for book_id in (str(uuid.uuid4()), "not-a-uuid"):
            missing = call(server.borrow_book, bob, book_id)
            assert missing["ok"] is False and missing["code"] == "book_not_found"

    def test_reader_cannot_return_someone_elses_loan(self, reader, bob, book):
        borrowed = call(server.borrow_book, reader, str(book.pk))
        loan = Loan.objects.get(pk=borrowed["loan_id"])

        refused = call(server.return_book, bob, str(loan.pk))
        assert refused["ok"] is False and refused["code"] == "loan_not_found"
        loan.refresh_from_db()
        assert loan.returned_at is None

    def test_admin_can_return_another_users_loan(self, reader, library_admin, book):
        borrowed = call(server.borrow_book, reader, str(book.pk))
        returned = call(server.return_book, library_admin, borrowed["loan_id"])
        assert returned["ok"] is True

    def test_returning_twice_and_unknown_loans_are_refused(self, reader, book):
        borrowed = call(server.borrow_book, reader, str(book.pk))
        assert call(server.return_book, reader, borrowed["loan_id"])["ok"] is True

        twice = call(server.return_book, reader, borrowed["loan_id"])
        assert twice["ok"] is False and twice["code"] == "already_returned"

        for loan_id in (str(uuid.uuid4()), "not-a-uuid"):
            missing = call(server.return_book, reader, loan_id)
            assert missing["ok"] is False and missing["code"] == "loan_not_found"


class TestBookAdminPermissions:
    def test_reader_cannot_create_or_delete_books(self, reader, book):
        created = call(server.create_book, reader, title="Clean Code", author="Robert C. Martin")
        assert created["ok"] is False and created["code"] == "forbidden"
        assert not Book.objects.filter(title="Clean Code").exists()

        deleted = call(server.delete_book, reader, str(book.pk))
        assert deleted["ok"] is False and deleted["code"] == "forbidden"
        assert Book.objects.filter(pk=book.pk).exists()

    def test_library_admin_creates_and_deletes_a_book(self, library_admin):
        created = call(
            server.create_book,
            library_admin,
            title="Clean Code",
            author="Robert C. Martin",
            isbn="978-0132350884",
            year=2008,
            copies=3,
        )
        assert created["ok"] is True
        book = Book.objects.get(pk=created["book_id"])
        assert (book.title, book.author, book.isbn, book.year, book.copies) == (
            "Clean Code",
            "Robert C. Martin",
            "978-0132350884",
            2008,
            3,
        )

        deleted = call(server.delete_book, library_admin, str(book.pk))
        assert deleted == {"ok": True, "book_id": str(book.pk)}
        assert not Book.objects.filter(pk=book.pk).exists()

    def test_admin_cannot_delete_a_lent_book_or_unknown_id(self, reader, library_admin, book):
        assert call(server.borrow_book, reader, str(book.pk))["ok"] is True

        refused = call(server.delete_book, library_admin, str(book.pk))
        assert refused["ok"] is False and refused["code"] == "book_has_loans"
        assert Book.objects.filter(pk=book.pk).exists()

        for book_id in (str(uuid.uuid4()), "not-a-uuid"):
            missing = call(server.delete_book, library_admin, book_id)
            assert missing["ok"] is False and missing["code"] == "book_not_found"


class TestTaskPermissions:
    def test_reader_creates_a_task_in_their_own_project(self, reader, projects):
        mine, _other, _admin_project = projects
        created = call(
            server.create_task,
            reader,
            str(mine.pk),
            "Write tests",
            description="pytest covers it",
            due_date="2026-12-31",
        )
        assert created["ok"] is True
        task = Task.objects.get(pk=created["task_id"])
        assert task.project == mine
        assert task.title == "Write tests" and task.description == "pytest covers it"
        assert task.status == Task.Status.TODO and task.due_date == date(2026, 12, 31)

    def test_reader_cannot_create_a_task_in_someone_elses_project(self, reader, projects):
        _mine, other, _admin_project = projects
        refused = call(server.create_task, reader, str(other.pk), "Intruder")
        assert refused["ok"] is False and refused["code"] == "project_not_found"
        assert not Task.objects.filter(title="Intruder").exists()

        for project_id in (str(uuid.uuid4()), "not-a-uuid"):
            missing = call(server.create_task, reader, project_id, "Missing")
            assert missing["ok"] is False and missing["code"] == "project_not_found"

    def test_create_task_refuses_blank_title_and_bad_due_date(self, reader, projects):
        mine, _other, _admin_project = projects
        blank = call(server.create_task, reader, str(mine.pk), "   ")
        assert blank["ok"] is False and blank["code"] == "title_required"

        bad_date = call(server.create_task, reader, str(mine.pk), "Task", due_date="31/12/2026")
        assert bad_date["ok"] is False and bad_date["code"] == "invalid_due_date"
        assert not Task.objects.exists()

    def test_reader_updates_their_own_task_and_clears_due_date(self, reader, projects):
        mine, _other, _admin_project = projects
        task = Task.objects.create(project=mine, title="Old title", description="old", due_date=date(2026, 1, 1))

        updated = call(
            server.update_task,
            reader,
            str(task.pk),
            title="  New title  ",
            description="new",
            status="DONE",
            due_date="2027-01-15",
        )
        assert updated["ok"] is True
        task.refresh_from_db()
        assert task.title == "New title" and task.description == "new"
        assert task.status == Task.Status.DONE and task.completed_at is not None
        assert task.due_date == date(2027, 1, 15)

        reopened = call(server.update_task, reader, str(task.pk), status="TODO", due_date="")
        assert reopened["ok"] is True
        task.refresh_from_db()
        assert task.status == Task.Status.TODO and task.completed_at is None
        assert task.due_date is None

    def test_reader_cannot_update_or_delete_a_foreign_task(self, reader, projects):
        _mine, other, _admin_project = projects
        foreign = Task.objects.create(project=other, title="Bob task")

        refused = call(server.update_task, reader, str(foreign.pk), title="Hacked")
        assert refused["ok"] is False and refused["code"] == "task_not_found"
        deleted = call(server.delete_task, reader, str(foreign.pk))
        assert deleted["ok"] is False and deleted["code"] == "task_not_found"
        foreign.refresh_from_db()
        assert foreign.title == "Bob task"

    def test_update_task_refuses_invalid_fields_and_foreign_projects(self, reader, projects):
        mine, other, _admin_project = projects
        task = Task.objects.create(project=mine, title="Task")

        blank = call(server.update_task, reader, str(task.pk), title="   ")
        assert blank["ok"] is False and blank["code"] == "title_required"

        bad_status = call(server.update_task, reader, str(task.pk), status="NOPE")
        assert bad_status["ok"] is False and bad_status["code"] == "invalid_status"

        bad_date = call(server.update_task, reader, str(task.pk), due_date="31/12/2026")
        assert bad_date["ok"] is False and bad_date["code"] == "invalid_due_date"

        foreign_project = call(server.update_task, reader, str(task.pk), project_id=str(other.pk))
        assert foreign_project["ok"] is False and foreign_project["code"] == "project_not_found"

        invalid_project = call(server.update_task, reader, str(task.pk), project_id="not-a-uuid")
        assert invalid_project["ok"] is False and invalid_project["code"] == "project_not_found"

        task.refresh_from_db()
        assert task.title == "Task" and task.project == mine and task.status == Task.Status.TODO

    def test_reader_deletes_their_own_task(self, reader, projects):
        mine, _other, _admin_project = projects
        task = Task.objects.create(project=mine, title="Delete me")
        deleted = call(server.delete_task, reader, str(task.pk))
        assert deleted == {"ok": True, "task_id": str(task.pk)}
        assert not Task.objects.filter(pk=task.pk).exists()

        for task_id in (str(uuid.uuid4()), "not-a-uuid"):
            missing = call(server.delete_task, reader, task_id)
            assert missing["ok"] is False and missing["code"] == "task_not_found"

    def test_library_admin_reads_but_cannot_change_other_users_tasks(self, library_admin, projects):
        _mine, other, admin_project = projects
        foreign = Task.objects.create(project=other, title="Bob task")
        own = Task.objects.create(project=admin_project, title="Admin task")

        refused_update = call(server.update_task, library_admin, str(foreign.pk), title="Changed")
        assert refused_update["ok"] is False and refused_update["code"] == "task_not_found"
        refused_delete = call(server.delete_task, library_admin, str(foreign.pk))
        assert refused_delete["ok"] is False and refused_delete["code"] == "task_not_found"
        foreign.refresh_from_db()
        assert foreign.title == "Bob task"

        updated = call(server.update_task, library_admin, str(own.pk), status="DONE")
        assert updated["ok"] is True
        deleted = call(server.delete_task, library_admin, str(own.pk))
        assert deleted["ok"] is True
        assert not Task.objects.filter(pk=own.pk).exists()
