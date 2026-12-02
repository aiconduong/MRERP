from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from people_domain.crm_bridge import CRMContextView, CRMGrantView
from rewards_domain.crm_context import RewardsCRMContextView
from people_domain.crm_automation import AutomationContextView
from people_domain.archived_profiles import ArchivedEmployeeView

urlpatterns = [
    path('api/v1/auth/oidc/', include('identity_domain.urls')),
    path("api/v1/integrations/crm/context/", CRMContextView.as_view()),
    path("api/v1/integrations/crm/automation-context/", AutomationContextView.as_view()),
    path("api/v1/integrations/crm/rewards-context/", RewardsCRMContextView.as_view()),
    path("api/v1/people/access/crm/", CRMGrantView.as_view()),
    path("api/v1/people/employees/archived/", ArchivedEmployeeView.as_view()),
    path("api/v1/public/recruitment/", include("recruitment_domain.public_urls")),
    path("api/v1/performance/", include("performance_domain.urls")),
    path("admin/", admin.site.urls),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
    path("api/v1/auth/", include("mock_identity.urls")),
    path("api/v1/people/", include("people_domain.urls")),
    path("api/v1/leave/", include("leave_domain.urls")),
    path("api/v1/dashboard/", include("dashboard_domain.urls")),
    path("api/v1/feed/", include("feed_domain.urls")),
    path("api/v1/tasks/", include("task_domain.urls")),
    path("api/v1/settings/", include("preferences_domain.urls")),
    path("api/v1/recruitment/", include("recruitment_domain.urls")),
    path("api/v1/documents/", include("documents_domain.urls")),
    path("api/v1/rewards/", include("rewards_domain.urls")),
    path("api/v1/approvals/", include("approval_domain.urls")),
]
