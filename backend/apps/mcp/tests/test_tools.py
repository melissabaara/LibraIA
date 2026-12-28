"""The MCP read tools: identity checked on every call, permissions inherited, rows bounded."""
import json
import uuid
from datetime import timedelta
from types import SimpleNamespace

import pytest
from django.core import signing
from django.utils import timezone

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


@pytest.fixture
def lent_book(reader, bob):
    book = Book.objects.create(
        title="Fluent Python", author="Luciano Ramalho", isbn="978-1491946008", year=2022, copies=2
    )
    mine = Loan.objects.create(book=book, borrower=reader, due_at=timezone.now() - timedelta(days=1))
    Loan.objects.create(book=book, borrower=bob, due_at=timezone.now() + timedelta(days=2))
    return book, mine


@pytest.fixture
def active_loans(reader, bob):
    now = timezone.now()
    mine_book = Book.objects.create(title="Reader's book", author="A", copies=5)
    bob_book = Book.objects.create(title="Bob's book", author="B", copies=5)
    returned_book = Book.objects.create(title="Returned book", author="C", copies=5)
    mine = Loan.objects.create(book=mine_book, borrower=reader, borrowed_at=now, due_at=now - timedelta(days=1))
    Loan.objects.create(book=bob_book, borrower=bob, borrowed_at=now, due_at=now + timedelta(days=2))
    Loan.objects.create(
        book=returned_book, borrower=reader, borrowed_at=now, due_at=now + timedelta(days=2), returned_at=now
    )
    return mine


@pytest.fixture
def projects(reader, bob, library_admin):
    mine = Project.objects.create(owner=reader, name="My project", description="Mine")
    other = Project.objects.create(owner=bob, name="Bob project", description="Bob's")
    admin_project = Project.objects.create(owner=library_admin, name="Admin project", description="Admin's")
    return mine, other, admin_project


@pytest.fixture
def task_data(reader, bob):
    project = Project.objects.create(owner=reader, name="Reader's project")
    other_project = Project.objects.create(owner=bob, name="Bob's project")
    todo = Task.objects.create(project=project, title="Write tests", description="pytest covers it", status=Task.Status.TODO)
    doing = Task.objects.create(
        project=project,
        title="Read docs",
        description="manual",
        status=Task.Status.DOING,
        due_date=timezone.localdate(),
    )
    done = Task.objects.create(project=project, title="Done task", description="", status=Task.Status.DONE)
    foreign = Task.objects.create(project=other_project, title="Bob's task", description="private", status=Task.Status.TODO)
    return {
        "project": project,
        "other_project": other_project,
        "todo": todo,
        "doing": doing,
        "done": done,
        "foreign": foreign,
    }


class TestGetBook:
    def test_returns_details_and_availability(self, reader, lent_book):
        book, _loan = lent_book
        data = json.loads(server.get_book(ctx_for(reader), str(book.pk)))
        assert data == {
            "type": "book",
            "item": {
                "id": str(book.pk),
                "title": "Fluent Python",
                "author": "Luciano Ramalho",
                "isbn": "978-1491946008",
                "year": 2022,
                "copies": 2,
                "available": 0,
                "document": None,
            },
        }

    def test_unknown_or_invalid_id_is_a_refusal_not_an_exception(self, reader):
        for book_id in (str(uuid.uuid4()), "not-a-uuid"):
            data = json.loads(server.get_book(ctx_for(reader), book_id))
            assert data["ok"] is False
            assert data["code"] == "book_not_found"
            assert data["error"]


class TestListMyLoans:
    def test_shows_only_the_users_active_loans(self, reader, active_loans):
        data = json.loads(server.list_my_loans(ctx_for(reader)))
        assert data["type"] == "loans"
        assert data["total"] == 1
        assert len(data["items"]) == 1
        row = data["items"][0]
        assert row["id"] == str(active_loans.pk)
        assert row["book"] == str(active_loans.book.pk)
        assert row["book_title"] == "Reader's book"
        assert row["book_author"] == "A"
        assert row["book_isbn"] == ""
        assert row["due_at"] == active_loans.due_at.isoformat().replace("+00:00", "Z")
        assert row["is_overdue"] is True
        assert row["borrower"] == "reader"
        assert set(row) == {
            "id",
            "book",
            "book_title",
            "book_author",
            "book_isbn",
            "borrower",
            "borrowed_at",
            "due_at",
            "returned_at",
            "is_overdue",
        }

    def test_admin_sees_every_active_loan(self, library_admin, active_loans):
        data = json.loads(server.list_my_loans(ctx_for(library_admin)))
        assert {row["book_title"] for row in data["items"]} == {"Reader's book", "Bob's book"}

    def test_is_bounded_to_twenty_rows(self, reader):
        now = timezone.now()
        for i in range(25):
            book = Book.objects.create(title=f"Book {i:02d}", author="A", copies=1)
            Loan.objects.create(book=book, borrower=reader, due_at=now + timedelta(days=i + 1))
        data = json.loads(server.list_my_loans(ctx_for(reader)))
        assert len(data["items"]) == 20
        assert data["total"] == 25


class TestListMyProjects:
    def test_shows_only_the_users_projects(self, reader, projects):
        mine, _other, _admin_project = projects
        data = json.loads(server.list_my_projects(ctx_for(reader)))
        assert data["type"] == "projects"
        assert data["total"] == 1
        row = data["items"][0]
        assert {key: row[key] for key in ("id", "name", "description", "owner", "task_count", "open_count")} == {
            "id": str(mine.pk),
            "name": "My project",
            "description": "Mine",
            "owner": "reader",
            "task_count": 0,
            "open_count": 0,
        }
        assert set(row) == {"id", "name", "description", "owner", "task_count", "open_count", "created_at"}

    def test_admin_sees_every_project(self, library_admin, projects):
        data = json.loads(server.list_my_projects(ctx_for(library_admin)))
        assert {row["name"] for row in data["items"]} == {"My project", "Bob project", "Admin project"}

    def test_is_bounded_to_twenty_rows(self, reader):
        Project.objects.bulk_create([Project(owner=reader, name=f"Project {i:02d}") for i in range(25)])
        data = json.loads(server.list_my_projects(ctx_for(reader)))
        assert len(data["items"]) == 20
        assert data["total"] == 25


class TestListMyTasks:
    def test_shows_only_the_users_tasks(self, reader, task_data):
        data = json.loads(server.list_my_tasks(ctx_for(reader)))
        assert data["type"] == "tasks"
        assert data["total"] == 3
        by_title = {row["title"]: row for row in data["items"]}
        assert set(by_title) == {"Write tests", "Read docs", "Done task"}
        assert by_title["Read docs"]["status"] == "DOING"
        assert by_title["Read docs"]["project"] == str(task_data["project"].pk)
        assert by_title["Read docs"]["project_name"] == "Reader's project"
        assert by_title["Read docs"]["due_date"] == timezone.localdate().isoformat()
        assert by_title["Write tests"]["due_date"] is None
        assert set(by_title["Write tests"]) == {
            "id",
            "project",
            "project_name",
            "title",
            "description",
            "status",
            "due_date",
            "completed_at",
            "created_at",
            "attachments",
        }

    def test_filters_by_status_text_and_project(self, reader, task_data):
        def items(call):
            return call["items"]

        assert [row["title"] for row in items(json.loads(server.list_my_tasks(ctx_for(reader), status="DOING")))] == ["Read docs"]
        assert [row["title"] for row in items(json.loads(server.list_my_tasks(ctx_for(reader), query="pytest")))] == ["Write tests"]
        rows = items(json.loads(server.list_my_tasks(ctx_for(reader), project_id=str(task_data["project"].pk))))
        assert {row["title"] for row in rows} == {"Write tests", "Read docs", "Done task"}
        # Another user's project never reveals its tasks.
        rows = items(json.loads(server.list_my_tasks(ctx_for(reader), project_id=str(task_data["other_project"].pk))))
        assert rows == []

    def test_admin_sees_every_task(self, library_admin, task_data):
        data = json.loads(server.list_my_tasks(ctx_for(library_admin)))
        assert {row["title"] for row in data["items"]} == {"Write tests", "Read docs", "Done task", "Bob's task"}

    def test_invalid_status_and_invalid_project_are_refusals(self, reader, task_data):
        data = json.loads(server.list_my_tasks(ctx_for(reader), status="NOPE"))
        assert data["ok"] is False and data["code"] == "invalid_status"
        data = json.loads(server.list_my_tasks(ctx_for(reader), project_id="not-a-uuid"))
        assert data["ok"] is False and data["code"] == "project_not_found"

    def test_is_bounded_to_twenty_rows(self, reader):
        project = Project.objects.create(owner=reader, name="Many tasks")
        Task.objects.bulk_create([Task(project=project, title=f"Task {i:02d}") for i in range(25)])
        data = json.loads(server.list_my_tasks(ctx_for(reader)))
        assert len(data["items"]) == 20
        assert data["total"] == 25


class TestSearchBooks:
    def test_returns_bounded_catalogue_rows(self, reader):
        Book.objects.bulk_create([Book(title=f"Catalogue {i:02d}", author="A", copies=1) for i in range(25)])
        data = json.loads(server.search_books(ctx_for(reader)))
        assert data["type"] == "books"
        assert data["total"] == 25
        assert len(data["items"]) == 20
        assert set(data["items"][0]) == {"id", "title", "author", "isbn", "year", "copies", "available", "document"}

    def test_query_and_availability_filters(self, reader, lent_book):
        book, _loan = lent_book
        data = json.loads(server.search_books(ctx_for(reader), query="python"))
        assert data == {
            "type": "books",
            "items": [
                {
                    "id": str(book.pk),
                    "title": book.title,
                    "author": book.author,
                    "isbn": "978-1491946008",
                    "year": 2022,
                    "copies": 2,
                    "available": 0,
                    "document": None,
                }
            ],
            "total": 1,
        }
        data = json.loads(server.search_books(ctx_for(reader), query="python", only_available=True))
        assert data == {"type": "books", "items": [], "total": 0}  # every copy is currently lent


class TestEveryToolChecksIdentity:
    def test_missing_delegation_is_refused_by_all_tools(self, reader):
        anonymous = ctx_for(None)
        calls = [
            lambda: server.search_books(anonymous),
            lambda: server.get_book(anonymous, str(uuid.uuid4())),
            lambda: server.list_my_loans(anonymous),
            lambda: server.list_my_projects(anonymous),
            lambda: server.list_my_tasks(anonymous),
        ]
        for call in calls:
            with pytest.raises(PermissionError):
                call()

    @pytest.mark.parametrize("internal", [None, "wrong-token"])
    def test_bad_internal_token_is_refused_by_all_tools(self, reader, internal):
        headers = {"x-agent-delegation": signing.dumps({"u": str(reader.pk)}, salt=server.DELEGATION_SALT)}
        if internal is not None:
            headers["x-internal-token"] = internal
        bad = SimpleNamespace(headers=headers)
        calls = [
            lambda: server.search_books(bad),
            lambda: server.get_book(bad, str(uuid.uuid4())),
            lambda: server.list_my_loans(bad),
            lambda: server.list_my_projects(bad),
            lambda: server.list_my_tasks(bad),
        ]
        for call in calls:
            with pytest.raises(PermissionError):
                call()
