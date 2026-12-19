"""Library business rules, in ONE place.

The REST views call these functions, and so will your agent tools (exercises 1-3).
That is the whole point: a rule such as "no copy left" or "only an admin edits the
catalogue" lives here once, so an action started by a human and one started by the
agent can never disagree.

Rules never trust the caller: `user` is an EXPLICIT parameter of every function. It
comes from the authenticated request (or from the identity Django stamped on the
agent run), never from an argument the model could choose. A document id received
from a client is never used directly: it goes through
`documents.provisional.attachable_document`.
"""
from __future__ import annotations

from datetime import timedelta

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, F, ProtectedError, Q, QuerySet
from django.utils import timezone

from apps.documents import lifecycle, provisional, search
from apps.library.models import Book, Loan
from apps.users.roles import is_library_admin

DEFAULT_LOAN_DAYS = 14
UNSET = object()  # "the caller did not mention the document": different from None (= remove it)


class LibraryError(Exception):
    """A business rule refused the action. `code` is stable, `message` is for humans."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code, self.message = code, message


def books_with_availability() -> QuerySet[Book]:
    """Every book annotated with `available` = copies - copies currently out."""
    out = Count("loans", filter=Q(loans__returned_at__isnull=True))
    return (
        Book.objects.select_related("document")
        .annotate(on_loan=out)
        .annotate(available=F("copies") - F("on_loan"))
        .order_by("title", "pk")  # explicit: annotate() with a Count drops the default ordering
    )


def search_books(query: str = "", only_available: bool = False) -> QuerySet[Book]:
    """Catalogue search. Matches title, author, ISBN and the text of the book's document."""
    books = books_with_availability()
    if query.strip():
        term = query.strip()
        books = books.filter(
            Q(title__icontains=term)
            | Q(author__icontains=term)
            | Q(isbn__icontains=term)
            | Q(document__text__icontains=term)
        )
    if only_available:
        books = books.filter(available__gt=0)
    return books

def get_book(book_id) -> Book | None:
    """One book with its availability (`available`), or None if the id is unknown or invalid."""
    try:
        return books_with_availability().filter(pk=book_id).first()
    except (ValidationError, ValueError, TypeError):
        return None

def visible_loans(user) -> QuerySet[Loan]:
    """Admins see every loan, everybody else only their own."""
    loans = Loan.objects.select_related("book", "borrower")
    return loans if is_library_admin(user) else loans.filter(borrower=user)


# --- Catalogue management (admins) ---------------------------------------------


def _require_admin(user) -> None:
    if not is_library_admin(user):
        raise LibraryError("forbidden", "Only a library admin can change the catalogue.")


def _attach_document(user, document_id):
    """The user's own upload, made permanent. Call inside the transaction of the book."""
    document = provisional.attachable_document(user, document_id)
    if document is None:
        raise LibraryError("document_not_found", "This document does not exist.")
    provisional.confirm(document)
    return document


def _after_commit_reindex(document) -> None:
    """The file just became public (a book's): refresh its search entry (Typesense `shared` flag)."""
    transaction.on_commit(lambda: search.refresh_index(document.pk))


@transaction.atomic
def create_book(user, *, title: str, author: str, isbn: str = "", year: int | None = None, copies: int = 1, document_id=None) -> Book:
    """Add a book to the catalogue (admin). `document_id` is a provisional upload of the admin."""
    _require_admin(user)
    document = _attach_document(user, document_id) if document_id else None
    book = Book.objects.create(title=title, author=author, isbn=isbn, year=year, copies=copies, document=document)
    if document:
        _after_commit_reindex(document)
    return book


@transaction.atomic
def update_book(user, book_id, *, document_id=UNSET, **fields) -> Book:
    """Change a book (admin). `document_id`: omit = keep, None = remove, an id = replace the file.

    Removing or replacing the file deletes the previous document when nothing else uses it.
    """
    _require_admin(user)
    book = Book.objects.select_for_update(of=("self",)).select_related("document").filter(pk=book_id).first()
    if book is None:
        raise LibraryError("book_not_found", "This book does not exist.")
    for name, value in fields.items():
        setattr(book, name, value)

    previous = book.document
    if document_id is not UNSET and (previous is None or str(document_id) != str(previous.pk)):
        book.document = _attach_document(user, document_id) if document_id else None
    book.save()
    if book.document and book.document != previous:
        _after_commit_reindex(book.document)
    if previous and book.document != previous:
        lifecycle.delete_if_unattached(previous)
    return book


@transaction.atomic
def delete_book(user, book_id) -> None:
    """Remove a book and its file (admin). A book that was ever lent cannot be deleted."""
    _require_admin(user)
    book = Book.objects.filter(pk=book_id).select_related("document").first()
    if book is None:
        raise LibraryError("book_not_found", "This book does not exist.")
    document = book.document
    try:
        book.delete()
    except ProtectedError:
        raise LibraryError("book_has_loans", "This book has loans: it cannot be deleted.") from None
    lifecycle.delete_if_unattached(document)


# --- Borrowing (every signed-in user) ----------------------------------------------


@transaction.atomic
def borrow_book(user, book_id, days: int = DEFAULT_LOAN_DAYS) -> Loan:
    """Lend one copy of a book to `user`.

    The book row is locked for the duration of the transaction: two people
    borrowing the last copy at the same moment cannot both succeed.
    """
    book = Book.objects.select_for_update().filter(pk=book_id).first()
    if book is None:
        raise LibraryError("book_not_found", "This book does not exist.")
    if Loan.objects.filter(book=book, borrower=user, returned_at__isnull=True).exists():
        raise LibraryError("already_borrowed", "You already have a copy of this book.")
    if book.loans.filter(returned_at__isnull=True).count() >= book.copies:
        raise LibraryError("no_copy_left", "No copy of this book is available right now.")
    now = timezone.now()
    return Loan.objects.create(book=book, borrower=user, borrowed_at=now, due_at=now + timedelta(days=days))


@transaction.atomic
def return_loan(user, loan_id) -> Loan:
    """Mark a loan as returned. Only the borrower (or an admin) may do it."""
    loan = visible_loans(user).select_for_update(of=("self",)).filter(pk=loan_id).first()
    if loan is None:
        raise LibraryError("loan_not_found", "This loan does not exist.")
    if loan.returned_at is not None:
        raise LibraryError("already_returned", "This book was already returned.")
    loan.returned_at = timezone.now()
    loan.save(update_fields=["returned_at", "updated_at"])
    return loan
