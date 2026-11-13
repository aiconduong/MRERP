from django.urls import path
from .views import StartView, CallbackView, PasswordView, BackchannelView, ProviderLogoutView

urlpatterns = [path('start/', StartView.as_view()), path('callback/', CallbackView.as_view()), path('password/', PasswordView.as_view()), path('backchannel-logout/', BackchannelView.as_view()), path('logout/', ProviderLogoutView.as_view())]
