from rest_framework.routers import SimpleRouter

from apps.reading.views import ReminderViewSet

router = SimpleRouter(trailing_slash=False)
router.register("reading/reminders", ReminderViewSet, basename="reading-reminder")

urlpatterns = router.urls
