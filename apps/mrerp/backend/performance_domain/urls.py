from django.urls import path
from rest_framework.routers import DefaultRouter
from .views import ReviewViewSet, ReviewOptionsView, ReviewContextView
from .milestones import MilestonesView
router = DefaultRouter()
router.register("reviews", ReviewViewSet, basename="performance-review")
urlpatterns = [path("milestones/", MilestonesView.as_view()), path("options/", ReviewOptionsView.as_view()), path("context/", ReviewContextView.as_view())] + router.urls
