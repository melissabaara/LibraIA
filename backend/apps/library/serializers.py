from rest_framework import serializers

from apps.documents.serializers import DocumentSummarySerializer
from apps.library.models import Book, Loan


class BookSerializer(serializers.ModelSerializer):
    """A book as the front sees it.

    Reading: `document` is a summary of the file (or null) so the front can preview it.
    Writing: send `document_id` = the id of a PROVISIONAL upload of yours
    (`POST /documents` with `provisional=1`); `null` removes the file.
    """

    # Annotated by `services.books_with_availability()`.
    available = serializers.IntegerField(read_only=True)
    document = DocumentSummarySerializer(read_only=True)
    document_id = serializers.UUIDField(write_only=True, required=False, allow_null=True)

    class Meta:
        model = Book
        fields = ("id", "title", "author", "isbn", "year", "copies", "available", "document", "document_id")
        read_only_fields = ("id", "available", "document")


class LoanSerializer(serializers.ModelSerializer):
    book_title = serializers.CharField(source="book.title", read_only=True)
    book_author = serializers.CharField(source="book.author", read_only=True)
    book_isbn = serializers.CharField(source="book.isbn", read_only=True)
    borrower = serializers.CharField(source="borrower.username", read_only=True)
    is_overdue = serializers.BooleanField(read_only=True)

    class Meta:
        model = Loan
        fields = (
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
        )
        read_only_fields = fields
