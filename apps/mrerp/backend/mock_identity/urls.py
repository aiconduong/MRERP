from django.urls import path
from django.conf import settings

from identity_domain.view_as import ViewAsOptionsView, ViewAsView

from .views import DebugSwitchView, LoginView, LogoutView, SessionView

urlpatterns = [
    path("session/", SessionView.as_view(), name="session"),
    path("login/", LoginView.as_view(), name="login"),
    path("logout/", LogoutView.as_view(), name="logout"),
    path("view-as/", ViewAsView.as_view(), name="view-as"),
    path("view-as/options/", ViewAsOptionsView.as_view(), name="view-as-options"),
]
if settings.APP_ENV in {'development', 'test'} and settings.MOCK_IDENTITY_ENABLED and settings.IDENTITY_MODE == 'mock':
    urlpatterns.append(path('debug/switch/', DebugSwitchView.as_view(), name='debug-switch'))
