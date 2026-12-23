"""Reading-reminder business rules, in ONE place (REST views and agent tools share them).

Rules never trust the caller: `user` is an EXPLICIT parameter of every function. It
comes from the authenticated request (or from the identity Django stamped on the
agent run), never from an argument the model could choose.

Who can do what:
- EVERYONE manages their own reminders (create, edit, delete).
- Another user's reminder does not exist for you ("not found", never "forbidden").
- A reminder must be scheduled in the future and cannot be duplicated (same owner,
  same title ignoring case, same `remind_at`).
"""
from __future__ import annotations

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q, QuerySet
from django.utils import timezone

from apps.library.models import Book
from apps.reading.models import Reminder

UNSET = object()  # "argument not given": different from None (= clear it)


class ReminderError(Exception):
    """A business rule refused the action. `code` is stable, `message` is for humans."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code, self.message = code, message


def visible_reminders(user) -> QuerySet[Reminder]:
    """Reminders `user` may READ and CHANGE: their own only."""
    return Reminder.objects.select_related("book", "owner").filter(owner=user)


def search_reminders(user, *, query: str = "", upcoming: bool = False) -> QuerySet[Reminder]:
    reminders = visible_reminders(user)
    if query.strip():
        term = query.strip()
        reminders = reminders.filter(
            Q(title__icontains=term) | Q(note__icontains=term) | Q(book__title__icontains=term)
        )
    if upcoming:
        reminders = reminders.filter(remind_at__gt=timezone.now())
    return reminders


def _get_owned(user, reminder_id) -> Reminder:
    try:
        reminder = visible_reminders(user).filter(pk=reminder_id).first()
    except (ValidationError, ValueError, TypeError):
        reminder = None
    if reminder is None:
        raise ReminderError("reminder_not_found", "This reminder does not exist.")
    return reminder


def _clean_title(title: str) -> str:
    cleaned = (title or "").strip()
    if not cleaned:
        raise ReminderError("title_required", "A reminder needs a title.")
    return cleaned


def _future(remind_at):
    if remind_at is None:
        raise ReminderError("remind_at_required", "A reminder needs a date and time.")
    if timezone.is_naive(remind_at):
        remind_at = timezone.make_aware(remind_at, timezone.get_current_timezone())
    if remind_at <= timezone.now():
        raise ReminderError("remind_at_in_past", "The reminder must be in the future.")
    return remind_at


def _resolve_book(book_id):
    """The catalogue is shared; an empty value means no book. Unknown id -> refusal."""
    if book_id in (None, ""):
        return None
    try:
        book = Book.objects.filter(pk=book_id).first()
    except (ValidationError, ValueError, TypeError):
        book = None
    if book is None:
        raise ReminderError("book_not_found", "This book does not exist.")
    return book


def _check_duplicate(user, title: str, remind_at, *, exclude_id=None) -> None:
    duplicates = Reminder.objects.filter(owner=user, title__iexact=title, remind_at=remind_at)
    if exclude_id is not None:
        duplicates = duplicates.exclude(pk=exclude_id)
    if duplicates.exists():
        raise ReminderError("duplicate_reminder", "You already have this reminder at the same time.")


def create_reminder(user, *, title: str, remind_at, note: str = "", book_id=None) -> Reminder:
    """Create a reminder for `user` (future date, no duplicate)."""
    title = _clean_title(title)
    remind_at = _future(remind_at)
    book = _resolve_book(book_id)
    _check_duplicate(user, title, remind_at)
    try:
        with transaction.atomic():
            return Reminder.objects.create(
                owner=user, title=title, remind_at=remind_at, note=note, book=book
            )
    except IntegrityError:
        raise ReminderError("duplicate_reminder", "You already have this reminder at the same time.") from None


def update_reminder(
    user,
    reminder_id,
    *,
    title: str | None = None,
    note: str | None = None,
    remind_at=UNSET,
    book_id=UNSET,
) -> Reminder:
    """Change one of `user`'s reminders. Omitted fields are left unchanged."""
    reminder = _get_owned(user, reminder_id)
    if title is not None:
        reminder.title = _clean_title(title)
    if note is not None:
        reminder.note = note
    if remind_at is not UNSET:
        reminder.remind_at = _future(remind_at)
    if book_id is not UNSET:
        reminder.book = _resolve_book(book_id)
    # The final state must still obey the rules (future + no duplicate).
    reminder.remind_at = _future(reminder.remind_at)
    _check_duplicate(user, reminder.title, reminder.remind_at, exclude_id=reminder.pk)
    try:
        with transaction.atomic():
            reminder.save()
    except IntegrityError:
        raise ReminderError("duplicate_reminder", "You already have this reminder at the same time.") from None
    return reminder


def delete_reminder(user, reminder_id) -> None:
    """Delete one of `user`'s reminders (owner only)."""
    reminder = _get_owned(user, reminder_id)
    reminder.delete()
