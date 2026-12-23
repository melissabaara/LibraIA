"""Reading-reminder REST API: authentication, ownership, filters and rule refusals."""
from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.library.models import Book
from apps.reading import services
from apps.reading.models import Reminder

pytestmark = pytest.mark.django_db
URL = "/api/v1/reading/reminders"


def client_for(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def iso(moment):
    return moment.isoformat()


@pytest.fixture
def future():
    return timezone.now() + timedelta(days=2)


@pytest.fixture
def reminder(admin, future):
    return services.create_reminder(admin, title="Read Fluent Python", remind_at=future)


class TestAuthenticationAndOwnership:
    def test_requires_authentication(self):
        assert APIClient().get(URL).status_code in (401, 403)
        assert APIClient().post(URL, {"title": "x", "remind_at": iso(timezone.now() + timedelta(days=1))}, format="json").status_code in (401, 403)

    def test_users_never_see_or_change_each_others_reminders(self, admin, bob, reminder):
        bob_client = client_for(bob)
        assert bob_client.get(URL).json()["count"] == 0
        assert bob_client.get(f"{URL}/{reminder.pk}").status_code == 404
        assert bob_client.patch(f"{URL}/{reminder.pk}", {"title": "hacked"}, format="json").status_code == 404
        assert bob_client.delete(f"{URL}/{reminder.pk}").status_code == 404
        assert Reminder.objects.filter(pk=reminder.pk, title="Read Fluent Python").exists()

    def test_library_admins_do_not_see_other_users_reminders(self, admin, library_admin, reminder):
        assert client_for(library_admin).get(URL).json()["count"] == 0


class TestCreate:
    def test_create_returns_the_reminder_and_sets_the_owner(self, admin, future):
        response = client_for(admin).post(
            URL, {"title": "Read chapter 3", "note": "Evening", "remind_at": iso(future)}, format="json"
        )
        assert response.status_code == 201
        body = response.json()
        assert body["title"] == "Read chapter 3"
        assert body["note"] == "Evening"
        assert body["book"] is None and body["book_title"] is None
        assert Reminder.objects.get(pk=body["id"]).owner == admin

    def test_create_with_a_catalogue_book(self, admin, future):
        book = Book.objects.create(title="Fluent Python", author="Luciano Ramalho")
        response = client_for(admin).post(
            URL, {"title": "Read it", "remind_at": iso(future), "book": str(book.pk)}, format="json"
        )
        assert response.status_code == 201
        assert response.json()["book"] == str(book.pk)
        assert response.json()["book_title"] == "Fluent Python"

    def test_unknown_book_is_a_refusal(self, admin, future):
        response = client_for(admin).post(
            URL, {"title": "Read it", "remind_at": iso(future), "book": "00000000-0000-0000-0000-000000000000"}, format="json"
        )
        assert response.status_code == 400 and response.json()["code"] == "book_not_found"

    def test_past_date_is_refused(self, admin):
        response = client_for(admin).post(
            URL, {"title": "Too late", "remind_at": iso(timezone.now() - timedelta(hours=1))}, format="json"
        )
        assert response.status_code == 400 and response.json()["code"] == "remind_at_in_past"
        assert not Reminder.objects.exists()

    def test_blank_title_is_refused(self, admin, future):
        response = client_for(admin).post(URL, {"title": "   ", "remind_at": iso(future)}, format="json")
        assert response.status_code == 400 and response.json()["code"] == "title_required"

    def test_duplicate_is_a_conflict(self, admin, future):
        payload = {"title": "Read Fluent Python", "remind_at": iso(future)}
        assert client_for(admin).post(URL, payload, format="json").status_code == 201
        response = client_for(admin).post(URL, {**payload, "title": "read fluent python"}, format="json")
        assert response.status_code == 409 and response.json()["code"] == "duplicate_reminder"
        assert Reminder.objects.count() == 1


class TestListUpdateDelete:
    def test_filters_by_text_and_upcoming(self, admin, future):
        soon = services.create_reminder(admin, title="Soon", remind_at=timezone.now() + timedelta(days=1))
        Reminder.objects.create(owner=admin, title="Old", remind_at=timezone.now() - timedelta(days=1))
        client = client_for(admin)
        assert [row["id"] for row in client.get(URL, {"q": "soon"}).json()["results"]] == [str(soon.pk)]
        assert [row["id"] for row in client.get(URL, {"upcoming": "1"}).json()["results"]] == [str(soon.pk)]
        assert client.get(URL).json()["count"] == 2

    def test_patch_updates_fields(self, admin, reminder, future):
        book = Book.objects.create(title="Fluent Python", author="Luciano Ramalho")
        new_time = future + timedelta(hours=3)
        response = client_for(admin).patch(
            f"{URL}/{reminder.pk}", {"title": "Read chapter 2", "remind_at": iso(new_time), "book": str(book.pk)}, format="json"
        )
        assert response.status_code == 200
        body = response.json()
        assert body["title"] == "Read chapter 2" and body["book_title"] == "Fluent Python"
        reminder.refresh_from_db()
        assert reminder.remind_at == new_time and reminder.book == book

    def test_patch_refuses_duplicate_and_past_date(self, admin, reminder, future):
        services.create_reminder(admin, title="Read Fluent Python", remind_at=future + timedelta(hours=1))
        client = client_for(admin)
        duplicate = client.patch(f"{URL}/{reminder.pk}", {"remind_at": iso(future + timedelta(hours=1))}, format="json")
        assert duplicate.status_code == 409 and duplicate.json()["code"] == "duplicate_reminder"
        past = client.patch(f"{URL}/{reminder.pk}", {"remind_at": iso(timezone.now() - timedelta(hours=1))}, format="json")
        assert past.status_code == 400 and past.json()["code"] == "remind_at_in_past"

    def test_delete_removes_the_reminder(self, admin, reminder):
        assert client_for(admin).delete(f"{URL}/{reminder.pk}").status_code == 204
        assert not Reminder.objects.filter(pk=reminder.pk).exists()
