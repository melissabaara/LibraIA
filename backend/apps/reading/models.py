from django.conf import settings
from django.db import models

from apps.core.models import TimeStampedModel


class Reminder(TimeStampedModel):
    """A personal reading reminder owned by one user.

    `remind_at` is in the future when it is created (see `apps.reading.services`).
    The same user cannot have the same reminder twice at the same time.
    """

    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reading_reminders")
    title = models.CharField(max_length=255)
    note = models.TextField(blank=True)
    remind_at = models.DateTimeField()
    book = models.ForeignKey(
        "library.Book", null=True, blank=True, on_delete=models.SET_NULL, related_name="reminders"
    )

    class Meta:
        ordering = ["remind_at", "title"]
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "title", "remind_at"],
                name="unique_reminder_per_owner_title_and_time",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.title} ({self.remind_at.isoformat()})"
