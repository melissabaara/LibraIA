from django.contrib import admin

from .models import Reminder


@admin.register(Reminder)
class ReminderAdmin(admin.ModelAdmin):
    list_display = ("title", "owner", "remind_at", "book")
    list_filter = ("remind_at",)
    search_fields = ("title", "owner__username")
    raw_id_fields = ("owner", "book")
