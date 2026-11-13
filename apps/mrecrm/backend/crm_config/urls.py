from django.urls import path, include
from drf_spectacular.views import SpectacularAPIView
from .health import readiness

urlpatterns = [path('healthz/', readiness), path("api/v1/crm/", include("crm_domain.urls")), path("api/crm/schema/", SpectacularAPIView.as_view())]
