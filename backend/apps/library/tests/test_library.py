"""Library rules (services) and API (who can do what)."""
from datetime import timedelta

import pytest
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from apps.library import services
from apps.library.models import Book, Loan

pytestmark = pytest.mark.django_db
BOOKS, LOANS = "/api/v1/library/books", "/api/v1/library/loans"


@pytest.fixture
def librarian(make_user):
    return make_user("lib", role="admin")


@pytest.fixture
def book(db):
    return Book.objects.create(title="Fluent Python", author="Luciano Ramalho", year=2022, copies=1)


def client_for(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


class TestRules:
    def test_borrowing_takes_a_copy_and_sets_the_due_date(self, admin, book):
        loan = services.borrow_book(admin, book.pk, days=7)
        assert loan.is_active and not loan.is_overdue
        assert abs((loan.due_at - loan.borrowed_at) - timedelta(days=7)) < timedelta(seconds=1)
        assert services.books_with_availability().get(pk=book.pk).available == 0

    def test_the_last_copy_cannot_be_borrowed_twice(self, admin, bob, book):
        services.borrow_book(admin, book.pk)
        with pytest.raises(services.LibraryError) as error:
            services.borrow_book(bob, book.pk)
        assert error.value.code == "no_copy_left"

    def test_a_user_cannot_hold_two_copies_of_a_title(self, admin):
        book = Book.objects.create(title="Two copies", author="x", copies=2)
        services.borrow_book(admin, book.pk)
        with pytest.raises(services.LibraryError) as error:
            services.borrow_book(admin, book.pk)
        assert error.value.code == "already_borrowed"

    def test_returning_frees_the_copy_and_is_not_repeatable(self, admin, bob, book):
        loan = services.borrow_book(admin, book.pk)
        services.return_loan(admin, loan.pk)
        assert services.books_with_availability().get(pk=book.pk).available == 1
        with pytest.raises(services.LibraryError) as error:
            services.return_loan(admin, loan.pk)
        assert error.value.code == "already_returned"
        services.borrow_book(bob, book.pk)  # the freed copy can be lent again

    def test_one_cannot_return_someone_elses_loan(self, admin, bob, book):
        loan = services.borrow_book(admin, book.pk)
        with pytest.raises(services.LibraryError) as error:
            services.return_loan(bob, loan.pk)
        assert error.value.code == "loan_not_found"  # not "forbidden": it does not exist for bob

    def test_unknown_book(self, admin):
        with pytest.raises(services.LibraryError) as error:
            services.borrow_book(admin, "00000000-0000-0000-0000-000000000000")
        assert error.value.code == "book_not_found"

    def test_overdue_loans_are_flagged(self, admin, book):
        loan = Loan.objects.create(book=book, borrower=admin, due_at=timezone.now() - timedelta(days=1))
        assert loan.is_overdue

    def test_loan_carries_the_book_isbn_for_its_cover(self, admin, book):
        book.isbn = "9781492056355"
        book.save(update_fields=["isbn"])
        response = client_for(admin).post(f"{BOOKS}/{book.pk}/borrow")
        assert response.status_code == 201 and response.json()["book_isbn"] == "9781492056355"

    def test_search_by_title_author_and_availability(self, admin, book):
        Book.objects.create(title="Refactoring", author="Martin Fowler", copies=1)
        assert [b.title for b in services.search_books("fowler")] == ["Refactoring"]
        services.borrow_book(admin, book.pk)
        assert [b.title for b in services.search_books(only_available=True)] == ["Refactoring"]


class TestApi:
    def test_requires_authentication(self):
        assert APIClient().get(BOOKS).status_code in (401, 403)

    def test_everybody_reads_the_catalogue_with_availability(self, admin, book):
        body = client_for(admin).get(BOOKS).json()
        assert body["results"][0]["title"] == "Fluent Python" and body["results"][0]["available"] == 1

    def test_only_admins_change_the_catalogue(self, admin, librarian):
        payload = {"title": "New", "author": "A", "copies": 2}
        assert client_for(admin).post(BOOKS, payload, format="json").status_code == 403
        created = client_for(librarian).post(BOOKS, payload, format="json")
        assert created.status_code == 201 and created.json()["available"] == 2
        assert client_for(admin).delete(f"{BOOKS}/{created.json()['id']}").status_code == 403

    def test_borrow_then_conflict_then_return(self, admin, bob, book):
        borrowed = client_for(admin).post(f"{BOOKS}/{book.pk}/borrow")
        assert borrowed.status_code == 201
        refused = client_for(bob).post(f"{BOOKS}/{book.pk}/borrow")
        assert refused.status_code == 409 and refused.json()["code"] == "no_copy_left"
        returned = client_for(admin).post(f"{LOANS}/{borrowed.json()['id']}/return")
        assert returned.status_code == 200 and returned.json()["returned_at"]

    def test_loans_are_private_but_admins_see_all(self, admin, bob, librarian, book):
        services.borrow_book(admin, book.pk)
        assert client_for(admin).get(LOANS).json()["count"] == 1
        assert client_for(bob).get(LOANS).json()["count"] == 0
        assert client_for(librarian).get(LOANS).json()["count"] == 1

    def test_returning_someone_elses_loan_is_a_404(self, admin, bob, book):
        loan = services.borrow_book(admin, book.pk)
        assert client_for(bob).post(f"{LOANS}/{loan.pk}/return").status_code == 404

    def test_search_filters(self, admin, book):
        Book.objects.create(title="Refactoring", author="Fowler", copies=1)
        assert client_for(admin).get(BOOKS, {"q": "fowler"}).json()["count"] == 1
        services.borrow_book(admin, book.pk)
        assert client_for(admin).get(BOOKS, {"available": "1"}).json()["count"] == 1
        assert client_for(admin).get(LOANS, {"active": "1"}).json()["count"] == 1


class TestBookDocument:
    """A book carries ONE document, attached through a provisional upload."""

    def provisional(self, user, content=b"# Notes\n\nA short summary about borrowing."):
        from apps.documents.tests.helpers import upload

        response = client_for(user).post("/api/v1/documents", {**upload("notes.md", content), "provisional": "1"}, format="multipart")
        assert response.status_code == 201
        return response.json()["id"]

    def test_a_reader_cannot_create_a_book_even_with_a_document(self, bob):
        doc = self.provisional(bob)
        response = client_for(bob).post(BOOKS, {"title": "X", "author": "A", "document_id": doc}, format="json")
        assert response.status_code == 403
        assert not Book.objects.filter(title="X").exists()

    def test_an_admin_creates_a_book_with_its_document(self, librarian):
        from apps.documents.models import Document

        doc = self.provisional(librarian)
        response = client_for(librarian).post(BOOKS, {"title": "X", "author": "A", "document_id": doc}, format="json")
        assert response.status_code == 201
        body = response.json()
        assert body["document"]["id"] == doc and body["document"]["filename"] == "notes.md"
        assert set(body["document"]) == {"id", "title", "filename", "content_type", "size", "status"}
        assert Document.objects.get(pk=doc).expires_at is None  # confirmed by the book

    def test_a_reader_reads_the_document_summary_and_the_file(self, librarian, bob):
        doc = self.provisional(librarian)
        book = client_for(librarian).post(BOOKS, {"title": "X", "author": "A", "document_id": doc}, format="json").json()
        assert client_for(bob).get(f"{BOOKS}/{book['id']}").json()["document"]["id"] == doc
        assert client_for(bob).get(f"/api/v1/documents/{doc}/file").status_code == 200

    def test_somebody_elses_upload_cannot_be_attached(self, librarian, bob):
        doc = self.provisional(bob)
        response = client_for(librarian).post(BOOKS, {"title": "X", "author": "A", "document_id": doc}, format="json")
        assert response.status_code == 400 and response.json()["code"] == "document_not_found"
        assert not Book.objects.filter(title="X").exists()  # nothing half-created

    def test_unknown_document_id_is_refused(self, librarian):
        payload = {"title": "X", "author": "A", "document_id": "00000000-0000-0000-0000-000000000000"}
        assert client_for(librarian).post(BOOKS, payload, format="json").status_code == 400

    def test_replacing_the_document_deletes_the_old_one(self, librarian):
        from apps.documents.models import Document

        first, second = self.provisional(librarian), self.provisional(librarian, b"second")
        book = client_for(librarian).post(BOOKS, {"title": "X", "author": "A", "document_id": first}, format="json").json()
        updated = client_for(librarian).patch(f"{BOOKS}/{book['id']}", {"document_id": second}, format="json")
        assert updated.status_code == 200 and updated.json()["document"]["id"] == second
        assert not Document.objects.filter(pk=first).exists()

    def test_patching_without_document_id_keeps_the_file(self, librarian):
        doc = self.provisional(librarian)
        book = client_for(librarian).post(BOOKS, {"title": "X", "author": "A", "document_id": doc}, format="json").json()
        assert client_for(librarian).patch(f"{BOOKS}/{book['id']}", {"title": "Y"}, format="json").json()["document"]["id"] == doc
        # Re-sending the SAME id (a form saved unchanged) is a no-op, not an error.
        assert client_for(librarian).patch(f"{BOOKS}/{book['id']}", {"document_id": doc}, format="json").status_code == 200

    def test_null_removes_the_document(self, librarian):
        from apps.documents.models import Document

        doc = self.provisional(librarian)
        book = client_for(librarian).post(BOOKS, {"title": "X", "author": "A", "document_id": doc}, format="json").json()
        body = client_for(librarian).patch(f"{BOOKS}/{book['id']}", {"document_id": None}, format="json").json()
        assert body["document"] is None and not Document.objects.filter(pk=doc).exists()

    def test_deleting_a_book_deletes_its_document(self, librarian):
        from apps.documents.models import Document

        doc = self.provisional(librarian)
        book = client_for(librarian).post(BOOKS, {"title": "X", "author": "A", "document_id": doc}, format="json").json()
        assert client_for(librarian).delete(f"{BOOKS}/{book['id']}").status_code == 204
        assert not Document.objects.filter(pk=doc).exists()

    def test_a_book_with_loans_cannot_be_deleted(self, librarian, admin, book):
        services.borrow_book(admin, book.pk)
        response = client_for(librarian).delete(f"{BOOKS}/{book.pk}")
        assert response.status_code == 409 and response.json()["code"] == "book_has_loans"
        assert Book.objects.filter(pk=book.pk).exists()

    def test_readers_cannot_update_or_delete(self, bob, book):
        assert client_for(bob).patch(f"{BOOKS}/{book.pk}", {"title": "Hacked"}, format="json").status_code == 403
        assert client_for(bob).delete(f"{BOOKS}/{book.pk}").status_code == 403

    def test_services_check_the_role_themselves(self, bob):
        """The agent calls services directly: the rule must not live only in the view."""
        with pytest.raises(services.LibraryError) as error:
            services.create_book(bob, title="X", author="A")
        assert error.value.code == "forbidden"

    def test_search_matches_the_text_of_the_book_document(self, librarian, book):
        doc = self.provisional(librarian, b"A guide to quokkas and wombats.")
        client_for(librarian).patch(f"{BOOKS}/{book.pk}", {"document_id": doc}, format="json")
        assert client_for(librarian).get(BOOKS, {"q": "wombats"}).json()["count"] == 1
        assert client_for(librarian).get(BOOKS, {"q": "zebra"}).json()["count"] == 0


def test_seed_is_idempotent(admin, make_user):
    make_user("librarian", role="admin")
    call_command("seed_demo_library")
    call_command("seed_demo_library")
    assert Book.objects.count() == 10
    assert Book.objects.exclude(isbn="").count() == 10  # every demo book has a real cover
    assert Book.objects.get(title="Fluent Python").isbn == "9781492056355"
    assert Book.objects.filter(document__isnull=False).count() == 3
    assert Book.objects.get(title="Refactoring").document.chunks.exists()
    assert Loan.objects.filter(borrower=admin, returned_at__isnull=True).count() == 1


@pytest.mark.django_db(transaction=True)
def test_two_people_racing_for_the_last_copy_cannot_both_win(admin, bob, book):
    """Needs a real database lock: skipped on SQLite, meaningful on PostgreSQL (the compose database)."""
    from concurrent.futures import ThreadPoolExecutor

    from django.db import connection, connections

    if connection.vendor != "postgresql":
        pytest.skip("row locks need PostgreSQL")

    def attempt(user):
        try:
            services.borrow_book(user, book.pk)
            return "ok"
        except services.LibraryError as exc:
            return exc.code
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = sorted(pool.map(attempt, [admin, bob]))
    assert results == ["no_copy_left", "ok"]
