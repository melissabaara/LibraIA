from rest_framework import serializers

from apps.reading.models import Reminder


class ReminderSerializer(serializers.ModelSerializer):
    """A reading reminder. `book` is an optional catalogue book id."""

    book = serializers.UUIDField(source="book_id", required=False, allow_null=True)
    book_title = serializers.SerializerMethodField()

    class Meta:
        model = Reminder
        fields = ("id", "title", "note", "remind_at", "book", "book_title", "created_at", "updated_at")
        read_only_fields = ("id", "book_title", "created_at", "updated_at")
        extra_kwargs = {"title": {"trim_whitespace": False}}

    def get_book_title(self, obj: Reminder) -> str | None:
        return obj.book.title if obj.book else None
