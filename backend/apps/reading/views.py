from rest_framework import status, viewsets
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.reading import services
from apps.reading.serializers import ReminderSerializer

# Business rule -> HTTP status.
ERROR_STATUS = {
    "reminder_not_found": status.HTTP_404_NOT_FOUND,
    "duplicate_reminder": status.HTTP_409_CONFLICT,
}


def reminder_error_response(exc: services.ReminderError) -> Response:
    return Response({"error": exc.message, "code": exc.code}, status=ERROR_STATUS.get(exc.code, status.HTTP_400_BAD_REQUEST))


class ReminderViewSet(viewsets.ModelViewSet):
    """Your reading reminders (everyone sees and manages their own only).

    GET/POST /reading/reminders, GET/PATCH/PUT/DELETE /reading/reminders/<id>.
    Filters: ?q=text&upcoming=1
    """

    serializer_class = ReminderSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        params = self.request.query_params
        return services.search_reminders(
            self.request.user,
            query=params.get("q", ""),
            upcoming=params.get("upcoming") in ("1", "true"),
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            reminder = services.create_reminder(
                request.user,
                title=data["title"],
                remind_at=data["remind_at"],
                note=data.get("note", ""),
                book_id=data.get("book_id"),
            )
        except services.ReminderError as exc:
            return reminder_error_response(exc)
        reminder = services.visible_reminders(request.user).get(pk=reminder.pk)
        return Response(self.get_serializer(reminder).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        reminder = self.get_object()
        serializer = self.get_serializer(reminder, data=request.data, partial=kwargs.get("partial", False))
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        fields = {name: data[name] for name in ("title", "note", "remind_at", "book_id") if name in data}
        try:
            updated = services.update_reminder(request.user, reminder.pk, **fields)
        except services.ReminderError as exc:
            return reminder_error_response(exc)
        updated = services.visible_reminders(request.user).get(pk=updated.pk)
        return Response(self.get_serializer(updated).data)

    def destroy(self, request, *args, **kwargs):
        reminder = self.get_object()
        try:
            services.delete_reminder(request.user, reminder.pk)
        except services.ReminderError as exc:
            return reminder_error_response(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)
