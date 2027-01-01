"""Chat gateway and conversation API."""
import logging

from asgiref.sync import sync_to_async
from django.conf import settings
from django.http import JsonResponse, StreamingHttpResponse
from rest_framework import status
from rest_framework.parsers import JSONParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.renderers import BaseRenderer
from rest_framework.views import APIView

from apps.chat import services
from apps.chat.serializers import (
    ConversationDetailSerializer,
    ConversationRenameSerializer,
    ConversationSerializer,
)
from apps.chat.services.agui import RunState, prepare_run, stream_run
from apps.chat.tasks import schedule_title
from apps.core.pagination import EnvelopePagination

logger = logging.getLogger(__name__)

SSE_HEADERS = {"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"}

ERROR_STATUS = {
    "conversation_not_found": status.HTTP_404_NOT_FOUND,
    "title_required": status.HTTP_400_BAD_REQUEST,
    "title_too_long": status.HTTP_400_BAD_REQUEST,
}


def _conversation_error(exc: services.ConversationError) -> JsonResponse:
    return JsonResponse(
        {"error": exc.message, "code": exc.code},
        status=ERROR_STATUS.get(exc.code, status.HTTP_400_BAD_REQUEST),
    )


class EventStreamRenderer(BaseRenderer):
    """SSE renderer so DRF content negotiation accepts `text/event-stream`."""

    media_type = "text/event-stream"
    format = "event-stream"
    charset = "utf-8"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        return data


def _error(message: str, code: str, http_status: int) -> JsonResponse:
    # JsonResponse: this view only knows how to render SSE, but the client must be able to read the error.
    return JsonResponse({"error": message, "code": code}, status=http_status)


def _after_run(conversation_id, user_id: int, payload: dict, assistant_text: str) -> None:
    """Persist the turn and queue the title job (runs in a worker thread)."""
    conversation, _created = services.record_turn(
        conversation_id,
        user_id=user_id,
        user_text=services.last_user_message(payload),
        assistant_text=assistant_text,
    )
    if conversation is not None and not (conversation.title or "").strip():
        schedule_title(conversation.pk)


class AgentAguiView(APIView):
    """POST /api/v1/chat/agui: AG-UI entry point used by CopilotKit's `HttpAgent`."""

    permission_classes = [IsAuthenticated]
    throttle_scope = "agent"
    renderer_classes = [EventStreamRenderer]
    parser_classes = [JSONParser]

    def post(self, request):
        # DRF bypasses DATA_UPLOAD_MAX_MEMORY_SIZE for JSON: bound the body BEFORE reading it.
        limit = int(getattr(settings, "CHAT_BODY_MAX_BYTES", 5 * 1024 * 1024))
        try:
            size = int(request.META.get("CONTENT_LENGTH") or 0)
        except ValueError:
            size = 0
        if size > limit:
            return _error("The message is too large.", "body_too_large", status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)

        payload = request.data if isinstance(request.data, dict) else {}
        try:
            ctx = prepare_run(user=request.user, payload=payload)
        except ValueError as exc:
            return _error(str(exc), "invalid_payload", status.HTTP_400_BAD_REQUEST)

        # A client id is not an authorisation: 404 when the UUID belongs to someone else.
        # Non-UUID thread ids (scripts, legacy tests) stay ephemeral instead of failing.
        client_thread_id = str(payload.get("threadId") or "").strip()
        conversation = None
        if services.is_uuid(client_thread_id):
            try:
                conversation = services.ensure_conversation(request.user, client_thread_id)
            except services.ConversationError as exc:
                return _error(exc.message, exc.code, status.HTTP_404_NOT_FOUND)

        state = RunState()

        async def stream():
            # ASYNC generator on purpose: under ASGI a sync generator is fully
            # consumed before the first byte is sent.
            async for chunk in stream_run(ctx, state):
                yield chunk
            if conversation is not None:
                try:
                    await sync_to_async(_after_run, thread_sensitive=True)(
                        conversation.pk, request.user.pk, ctx.payload, state.assistant_text
                    )
                except Exception:  # never break the completed stream over bookkeeping
                    logger.exception("Could not save the transcript of conversation %s", conversation.pk)

        response = StreamingHttpResponse(stream(), content_type="text/event-stream")
        for key, value in SSE_HEADERS.items():
            response[key] = value
        return response


class ConversationListView(APIView):
    """GET /api/v1/chat/conversations: the signed-in user's conversations, most recent first."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        paginator = EnvelopePagination()
        queryset = services.list_conversations(request.user)
        page = paginator.paginate_queryset(queryset, request, view=self)
        return paginator.get_paginated_response(ConversationSerializer(page, many=True).data)


class ConversationDetailView(APIView):
    """GET / PATCH / DELETE /api/v1/chat/conversations/<id>."""

    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        try:
            conversation = services.get_conversation(request.user, pk)
        except services.ConversationError as exc:
            return _conversation_error(exc)
        return JsonResponse(ConversationDetailSerializer(conversation).data)

    def patch(self, request, pk):
        serializer = ConversationRenameSerializer(data=request.data if isinstance(request.data, dict) else {})
        if not serializer.is_valid():
            errors = serializer.errors
            title_errors = errors.get("title")
            if title_errors:
                return JsonResponse(
                    {"error": "A conversation needs a title (120 characters max).", "code": "title_required", "details": errors},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return JsonResponse({"error": "Validation failed.", "code": "VALIDATION_ERROR", "details": errors}, status=400)
        try:
            conversation = services.rename(request.user, pk, serializer.validated_data["title"])
        except services.ConversationError as exc:
            return _conversation_error(exc)
        return JsonResponse(ConversationSerializer(conversation).data)

    def delete(self, request, pk):
        try:
            services.delete(request.user, pk)
        except services.ConversationError as exc:
            return _conversation_error(exc)
        return JsonResponse({}, status=status.HTTP_204_NO_CONTENT)
