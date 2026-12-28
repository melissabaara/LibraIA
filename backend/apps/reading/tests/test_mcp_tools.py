"""MCP reminder tools: identity from the signed token, owner-only rules, bounded output."""
import json
import logging
import uuid
from datetime import timedelta
from types import SimpleNamespace

import pytest
from django.core import signing
from django.utils import timezone

from apps.library.models import Book
from apps.mcp import server
from apps.reading import services
from apps.reading.models import Reminder

pytestmark = pytest.mark.django_db
INTERNAL = "internal-token-for-tests"
LOGGER = "apps.mcp.server"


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
def future():
    return timezone.now() + timedelta(days=2)


class TestIdentity:
    @pytest.mark.parametrize(
        "call_tool",
        [
            lambda ctx: server.list_reminders(ctx),
            lambda ctx: server.create_reminder(ctx, "x", (timezone.now() + timedelta(days=1)).isoformat()),
            lambda ctx: server.update_reminder(ctx, str(uuid.uuid4()), title="x"),
            lambda ctx: server.delete_reminder(ctx, str(uuid.uuid4())),
        ],
        ids=["list_reminders", "create_reminder", "update_reminder", "delete_reminder"],
    )
    def test_missing_delegation_is_refused(self, call_tool):
        with pytest.raises(PermissionError):
            call_tool(ctx_for(None))

    @pytest.mark.parametrize(
        "call_tool",
        [
            lambda ctx: server.list_reminders(ctx),
            lambda ctx: server.create_reminder(ctx, "x", (timezone.now() + timedelta(days=1)).isoformat()),
            lambda ctx: server.update_reminder(ctx, str(uuid.uuid4()), title="x"),
            lambda ctx: server.delete_reminder(ctx, str(uuid.uuid4())),
        ],
        ids=["list_reminders", "create_reminder", "update_reminder", "delete_reminder"],
    )
    def test_bad_internal_token_is_refused(self, reader, call_tool):
        with pytest.raises(PermissionError):
            call_tool(ctx_for(reader, internal="wrong-token"))


class TestListReminders:
    def test_lists_only_the_users_reminders(self, reader, bob, future):
        mine = services.create_reminder(reader, title="Mine", remind_at=future, note="Evening")
        services.create_reminder(bob, title="Bob's", remind_at=future)
        data = call(server.list_reminders, reader)
        assert data["type"] == "reminders"
        assert data["total"] == 1
        row = data["items"][0]
        assert row["id"] == str(mine.pk)
        assert row["title"] == "Mine"
        assert row["note"] == "Evening"
        assert row["remind_at"] == mine.remind_at.isoformat().replace("+00:00", "Z")
        assert row["book"] is None
        assert row["book_title"] is None
        assert set(row) == {"id", "title", "note", "remind_at", "book", "book_title", "created_at", "updated_at"}

    def test_filters_by_text_and_upcoming(self, reader, future):
        soon = services.create_reminder(reader, title="Read Python", remind_at=timezone.now() + timedelta(days=1))
        old = Reminder.objects.create(owner=reader, title="Old Python", remind_at=timezone.now() - timedelta(days=1))
        assert {row["id"] for row in call(server.list_reminders, reader, query="python")["items"]} == {
            str(soon.pk),
            str(old.pk),
        }
        assert [row["id"] for row in call(server.list_reminders, reader, upcoming=True)["items"]] == [str(soon.pk)]
        assert [row["id"] for row in call(server.list_reminders, reader, query="python", upcoming=True)["items"]] == [
            str(soon.pk)
        ]

    def test_is_bounded_to_twenty_rows(self, reader, future):
        Reminder.objects.bulk_create(
            [Reminder(owner=reader, title=f"Reminder {i:02d}", remind_at=future + timedelta(hours=i)) for i in range(25)]
        )
        data = call(server.list_reminders, reader)
        assert len(data["items"]) == 20
        assert data["total"] == 25


class TestCreateReminder:
    def test_creates_a_reminder_and_links_a_book(self, reader, future):
        book = Book.objects.create(title="Fluent Python", author="Luciano Ramalho")
        result = call(
            server.create_reminder,
            reader,
            title="Read Fluent Python",
            remind_at=future.isoformat(),
            note="Chapter 3",
            book_id=str(book.pk),
        )
        assert result["ok"] is True
        reminder = Reminder.objects.get(pk=result["reminder_id"])
        assert reminder.owner == reader and reminder.title == "Read Fluent Python"
        assert reminder.book == book and reminder.note == "Chapter 3"
        assert result["remind_at"] == reminder.remind_at.isoformat()

    def test_malformed_date_is_a_refusal(self, reader):
        result = call(server.create_reminder, reader, title="x", remind_at="tomorrow evening")
        assert result["ok"] is False and result["code"] == "invalid_remind_at"

    def test_past_date_blank_title_and_duplicate_are_refusals(self, reader, future):
        past = call(
            server.create_reminder,
            reader,
            title="x",
            remind_at=(timezone.now() - timedelta(hours=1)).isoformat(),
        )
        assert past["code"] == "remind_at_in_past"
        blank = call(server.create_reminder, reader, title="   ", remind_at=future.isoformat())
        assert blank["code"] == "title_required"
        assert call(server.create_reminder, reader, title="Read", remind_at=future.isoformat())["ok"] is True
        duplicate = call(server.create_reminder, reader, title=" read ", remind_at=future.isoformat())
        assert duplicate["ok"] is False and duplicate["code"] == "duplicate_reminder"

    def test_unknown_book_is_a_refusal(self, reader, future):
        result = call(
            server.create_reminder,
            reader,
            title="x",
            remind_at=future.isoformat(),
            book_id=str(uuid.uuid4()),
        )
        assert result["ok"] is False and result["code"] == "book_not_found"

    def test_the_call_is_logged_with_the_user_id(self, caplog, reader, future):
        with caplog.at_level(logging.INFO, logger=LOGGER):
            call(server.create_reminder, reader, title="x", remind_at=future.isoformat())
        assert f"mcp tool=create_reminder user_id={reader.pk} outcome=ok" in [
            record.getMessage() for record in caplog.records if record.name == LOGGER
        ]


class TestUpdateAndDeleteReminder:
    def test_update_changes_only_provided_fields(self, reader, future):
        book = Book.objects.create(title="Fluent Python", author="Luciano Ramalho")
        created = services.create_reminder(reader, title="Read", remind_at=future, book_id=book.pk)
        new_time = future + timedelta(hours=2)
        result = call(
            server.update_reminder,
            reader,
            str(created.pk),
            title="Read chapter 2",
            remind_at=new_time.isoformat(),
            book_id="",
        )
        assert result["ok"] is True
        created.refresh_from_db()
        assert created.title == "Read chapter 2"
        assert created.remind_at == new_time
        assert created.book is None

    def test_update_refuses_foreign_reminder_and_bad_date(self, reader, bob, future):
        created = services.create_reminder(reader, title="Read", remind_at=future)
        foreign = call(server.update_reminder, bob, str(created.pk), title="hacked")
        assert foreign["ok"] is False and foreign["code"] == "reminder_not_found"
        bad_date = call(server.update_reminder, reader, str(created.pk), remind_at="not-a-date")
        assert bad_date["ok"] is False and bad_date["code"] == "invalid_remind_at"
        past = call(
            server.update_reminder,
            reader,
            str(created.pk),
            remind_at=(timezone.now() - timedelta(hours=1)).isoformat(),
        )
        assert past["ok"] is False and past["code"] == "remind_at_in_past"

    def test_delete_removes_only_own_reminder(self, reader, bob, future):
        created = services.create_reminder(reader, title="Read", remind_at=future)
        foreign = call(server.delete_reminder, bob, str(created.pk))
        assert foreign["ok"] is False and foreign["code"] == "reminder_not_found"
        assert Reminder.objects.filter(pk=created.pk).exists()
        deleted = call(server.delete_reminder, reader, str(created.pk))
        assert deleted == {"ok": True, "reminder_id": str(created.pk)}
        assert not Reminder.objects.filter(pk=created.pk).exists()

    def test_unknown_reminder_is_a_refusal(self, reader):
        missing = str(uuid.uuid4())
        assert call(server.delete_reminder, reader, missing)["code"] == "reminder_not_found"
        assert call(server.update_reminder, reader, missing, title="x")["code"] == "reminder_not_found"
