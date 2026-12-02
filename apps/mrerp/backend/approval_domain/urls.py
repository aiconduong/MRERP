from django.urls import path
from rest_framework.routers import DefaultRouter

from .views import (
    ArchiveView, ArchiveZipView, CategoriesView, CategoryDetailView, DelegationView, FileDownloadView, FilePreviewView, FormOptionsView, OfficialRequestViewSet,
    PositionsView, ResourceTypeDetailView, ResourceTypesView,
)

router = DefaultRouter()
router.register("requests", OfficialRequestViewSet, basename="official-request")

urlpatterns = [
    path("form-options/", FormOptionsView.as_view()),
    path("files/<uuid:file_uuid>/download/", FileDownloadView.as_view()),
    path("files/<uuid:file_uuid>/preview/", FilePreviewView.as_view()),
    path("archive/", ArchiveView.as_view()),
    path("archive/zip/", ArchiveZipView.as_view()),
    path("settings/positions/", PositionsView.as_view()),
    path("settings/resource-types/", ResourceTypesView.as_view()),
    path("settings/resource-types/<uuid:type_uuid>/", ResourceTypeDetailView.as_view()),
    path("settings/delegation/", DelegationView.as_view()),
    path("settings/categories/", CategoriesView.as_view()),
    path("settings/categories/<uuid:category_uuid>/", CategoryDetailView.as_view()),
    *router.urls,
]
