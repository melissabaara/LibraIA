from django.contrib import admin

from apps.chat.models import ChatMessage, Conversation


class ChatMessageInline(admin.TabularInline):
    model = ChatMessage
    extra = 0
    readonly_fields = ("role", "content", "created_at")
    can_delete = False


@admin.register(Conversation)
class ConversationAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "title", "last_message_at", "created_at")
    search_fields = ("title", "user__username", "user__email")
    list_filter = ("user",)
    inlines = (ChatMessageInline,)
