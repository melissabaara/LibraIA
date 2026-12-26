"""Demo catalogue + one loan + a small document for three books, so the Library page is not empty.

Idempotent: re-running does not duplicate anything.
    uv run python manage.py seed_demo_library
"""
import io
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.documents import storage
from apps.documents.models import Document
from apps.documents.tasks import process_document
from apps.library.models import Book, Loan

BOOKS = [
    # title, author, year, copies, isbn (used by the Bookstore to show the real cover)
    ("Designing Data-Intensive Applications", "Martin Kleppmann", 2017, 2, "9781449373320"),
    ("Fluent Python", "Luciano Ramalho", 2022, 1, "9781492056355"),
    ("Clean Architecture", "Robert C. Martin", 2017, 1, "9780134494326"),
    ("The Pragmatic Programmer", "Andrew Hunt, David Thomas", 2019, 3, "9780135957059"),
    ("Refactoring", "Martin Fowler", 2018, 1, "9780134757599"),
    ("Building Microservices", "Sam Newman", 2021, 2, "9781492034025"),
    ("Python Crash Course", "Eric Matthes", 2023, 2, "9781718502703"),
    ("Django for Professionals", "William S. Vincent", 2022, 1, "9781081582166"),
    ("Architecture Patterns with Python", "Harry Percival, Bob Gregory", 2020, 1, "9781492052203"),
    ("Staff Engineer", "Will Larson", 2021, 1, "9781736417911"),
]

# Books that get a generated reading-notes document (Markdown: headings become chunk headings).
NOTES = {
    "Fluent Python": "Python data model, sequences, functions as objects, decorators, concurrency",
    "Refactoring": "code smells, small safe steps, tests as a safety net, a catalogue of refactorings",
    "Staff Engineer": "the staff role, setting direction, writing, influencing without authority",
}


def notes_markdown(title: str, topics: str) -> str:
    blank = chr(10) * 2
    sections = blank.join(
        f"## {topic.strip().capitalize()}{blank}{title} covers {topic.strip()} with worked examples. "
        "Read this part with a notebook open and try every example yourself."
        for topic in topics.split(",")
    )
    return f"# {title}: reading notes{blank}{sections}{chr(10)}"


class Command(BaseCommand):
    help = "Create a demo catalogue (10 books) and one loan for admin."

    def handle(self, *args, **options):
        for title, author, year, copies, isbn in BOOKS:
            book, created = Book.objects.get_or_create(
                title=title, defaults={"author": author, "isbn": isbn, "year": year, "copies": copies}
            )
            if not created and not book.isbn:
                # Existing demo rows (seeded before ISBNs were added) get their cover too.
                book.isbn = isbn
                book.save(update_fields=["isbn", "updated_at"])

        admin = get_user_model().objects.filter(username="admin").first()
        if admin is not None:
            book = Book.objects.get(title="Fluent Python")  # its single copy is now out
            now = timezone.now()
            Loan.objects.get_or_create(
                book=book, borrower=admin, returned_at=None, defaults={"borrowed_at": now, "due_at": now + timedelta(days=14)}
            )
        self.attach_demo_documents()
        self.stdout.write(f"{Book.objects.count()} books in the catalogue")

    def attach_demo_documents(self) -> None:
        """Give three books a document (needs the `librarian` account to own it)."""
        owner = get_user_model().objects.filter(username="librarian").first()
        if owner is None:
            self.stdout.write("no document attached: run seed_demo_users first")
            return
        for title, topics in NOTES.items():
            book = Book.objects.filter(title=title, document__isnull=True).first()
            if book is None:
                continue  # missing, or already has its document: idempotent
            data = notes_markdown(title, topics).encode()
            stored = storage.save(io.BytesIO(data), "md")
            document = Document.objects.create(
                owner=owner,
                title=f"{title}: reading notes",
                filename=f"{title.lower().replace(' ', '-')}-notes.md",
                content_type="text/plain",
                size=stored.size,
                sha256=stored.sha256,
                storage_key=stored.key,
            )
            process_document.apply(args=[str(document.pk)])  # extract + chunk now, no worker needed
            book.document = document
            book.save(update_fields=["document", "updated_at"])
