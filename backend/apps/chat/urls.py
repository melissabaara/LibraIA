from django.urls import path

from apps.chat.views import AgentAguiView, ConversationDetailView, ConversationListView

urlpatterns = [
    path("agui", AgentAguiView.as_view(), name="chat-agui"),
    path("conversations", ConversationListView.as_view(), name="chat-conversation-list"),
    path("conversations/<uuid:pk>", ConversationDetailView.as_view(), name="chat-conversation-detail"),
]
