"""Reading-reminder rules: future date, no duplicate, owner only."""
from datetime import timedelta

import pytest
from django.utils import timezone

from apps.library.models import Book
from apps.reading import services
from apps.reading.models import Reminder

pytestmark = pytest.mark.django_db


@pytest.fixture
def future():
    return timezone.now() + timedelta(days=2)


@pytest.fixture
def reminder(admin, future):
    return services.create_reminder(admin, title="Read Fluent Python", remind_at=future)


class TestCreate:
    def test_creates_a_reminder_for_its_owner(self, admin, future):
        created = services.create_reminder(admin, title="  Read Fluent Python  ", remind_at=future, note="chapter 3")
        assert created.owner == admin
        assert created.title == "Read Fluent Python"
        assert created.remind_at == future
        assert created.note == "chapter 3"
        assert created.book is None

    def test_can_attach_a_catalogue_book(self, admin, future):
        book = Book.objects.create(title="Fluent Python", author="Luciano Ramalho")
        created = services.create_reminder(admin, title="Read it", remind_at=future, book_id=book.pk)
        assert created.book == book

    def test_unknown_book_is_refused(self, admin, future):
        with pytest.raises(services.ReminderError) as error:
            services.create_reminder(admin, title="x", remind_at=future, book_id="not-a-uuid")
        assert error.value.code == "book_not_found"

    def test_title_is_required(self, admin, future):
        with pytest.raises(services.ReminderError) as error:
            services.create_reminder(admin, title="   ", remind_at=future)
        assert error.value.code == "title_required"

    def test_date_must_be_in_the_future(self, admin):
        with pytest.raises(services.ReminderError) as error:
            services.create_reminder(admin, title="x", remind_at=timezone.now() - timedelta(minutes=1))
        assert error.value.code == "remind_at_in_past"

    def test_naive_datetime_is_accepted_and_made_aware(self, admin):
        naive = (timezone.now() + timedelta(days=1)).replace(tzinfo=None)
        created = services.create_reminder(admin, title="x", remind_at=naive)
        assert timezone.is_aware(created.remind_at)

    def test_duplicate_title_at_the_same_time_is_refused(self, admin, future):
        services.create_reminder(admin, title="Read Fluent Python", remind_at=future)
        with pytest.raises(services.ReminderError) as error:
            services.create_reminder(admin, title="  read fluent python ", remind_at=future)
        assert error.value.code == "duplicate_reminder"

    def test_same_title_at_another_time_is_allowed(self, admin, future):
        services.create_reminder(admin, title="Read Fluent Python", remind_at=future)
        other = services.create_reminder(admin, title="Read Fluent Python", remind_at=future + timedelta(hours=1))
        assert other.pk

    def test_same_title_and_time_for_another_user_is_allowed(self, admin, bob, future):
        services.create_reminder(admin, title="Read Fluent Python", remind_at=future)
        other = services.create_reminder(bob, title="Read Fluent Python", remind_at=future)
        assert other.owner == bob

    def test_database_constraint_rejects_an_exact_duplicate(self, admin, future):
        Reminder.objects.create(owner=admin, title="x", remind_at=future)
        from django.db import IntegrityError, transaction

        with pytest.raises(IntegrityError):
            with transaction.atomic():
                Reminder.objects.create(owner=admin, title="x", remind_at=future)


class TestOwnership:
    def test_users_see_only_their_own_reminders(self, admin, bob, reminder):
        services.create_reminder(bob, title="Bob reminder", remind_at=timezone.now() + timedelta(days=1))
        assert list(services.visible_reminders(admin)) == [reminder]
        assert [r.title for r in services.visible_reminders(bob)] == ["Bob reminder"]

    def test_another_users_reminder_does_not_exist(self, admin, bob, reminder):
        with pytest.raises(services.ReminderError) as update_error:
            services.update_reminder(bob, reminder.pk, title="hacked")
        assert update_error.value.code == "reminder_not_found"
        with pytest.raises(services.ReminderError) as delete_error:
            services.delete_reminder(bob, reminder.pk)
        assert delete_error.value.code == "reminder_not_found"
        assert Reminder.objects.filter(pk=reminder.pk, title="Read Fluent Python").exists()

    def test_library_admins_do_not_see_other_users_reminders(self, admin, library_admin, reminder):
        assert list(services.visible_reminders(library_admin)) == []


class TestUpdateAndDelete:
    def test_update_changes_only_provided_fields(self, admin, reminder, future):
        book = Book.objects.create(title="Fluent Python", author="Luciano Ramalho")
        updated = services.update_reminder(
            admin, reminder.pk, title="Read chapter 3", remind_at=future + timedelta(hours=2), book_id=book.pk
        )
        assert updated.title == "Read chapter 3"
        assert updated.remind_at == future + timedelta(hours=2)
        assert updated.book == book

    def test_update_clears_book_with_null(self, admin, future):
        book = Book.objects.create(title="Fluent Python", author="Luciano Ramalho")
        created = services.create_reminder(admin, title="x", remind_at=future, book_id=book.pk)
        updated = services.update_reminder(admin, created.pk, book_id=None)
        assert updated.book is None

    def test_update_refuses_past_date(self, admin, reminder):
        with pytest.raises(services.ReminderError) as error:
            services.update_reminder(admin, reminder.pk, remind_at=timezone.now() - timedelta(hours=1))
        assert error.value.code == "remind_at_in_past"

    def test_update_refuses_duplicate(self, admin, reminder, future):
        services.create_reminder(admin, title="Other", remind_at=future + timedelta(hours=1))
        with pytest.raises(services.ReminderError) as error:
            services.update_reminder(admin, reminder.pk, title="OTHER", remind_at=future + timedelta(hours=1))
        assert error.value.code == "duplicate_reminder"

    def test_update_allows_renaming_without_collision(self, admin, reminder):
        updated = services.update_reminder(admin, reminder.pk, title="Renamed")
        assert updated.title == "Renamed"

    def test_delete_removes_own_reminder(self, admin, reminder):
        services.delete_reminder(admin, reminder.pk)
        assert not Reminder.objects.filter(pk=reminder.pk).exists()


class TestSearch:
    def test_filters_by_text_and_upcoming_only(self, admin):
        soon = services.create_reminder(admin, title="Soon", remind_at=timezone.now() + timedelta(days=1))
        past = Reminder.objects.create(owner=admin, title="Old", remind_at=timezone.now() - timedelta(days=1))
        assert list(services.search_reminders(admin, query="soon")) == [soon]
        assert list(services.search_reminders(admin, upcoming=True)) == [soon]
        assert past not in services.search_reminders(admin, upcoming=True)
