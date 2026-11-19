import logging

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout
from django.middleware.csrf import get_token
from django.db.models import Q
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from django.views.decorators.debug import sensitive_post_parameters
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .serializers import DebugSwitchRequestSerializer, LoginRequestSerializer, SessionResponseSerializer, LogoutResponseSerializer


logger = logging.getLogger(__name__)
DEBUG_PERSONAS = (
    {"username": "ceo.demo", "label": "CEO · Toàn quyền People"},
    {"username": "hr.demo", "label": "HR · People"},
    {"username": "theanh", "label": "Leader · Thế Anh · EDU"},
    {"username": "datnt", "label": "Staff · DATNT · EDU"},
    {"username": "linhtx", "label": "Staff · LINHTX · EDU"},
)
DEBUG_PERSONA_GROUP = "Local Debug Personas"


def debug_identity_enabled():
    return settings.IDENTITY_MODE == 'mock' and settings.APP_ENV in {"development", "test"} and settings.MOCK_IDENTITY_ENABLED


def available_debug_users():
    return get_user_model().objects.filter(
        Q(username__in=[p['username'] for p in DEBUG_PERSONAS]) | Q(groups__name=DEBUG_PERSONA_GROUP),
        is_active=True, employee_profile__isnull=False,
        employee_profile__employment_status__in=['probation', 'official'],
        employee_profile__incoming_handover__isnull=True,
    ).distinct()


def available_debug_personas():
    presets = {p['username']: p for p in DEBUG_PERSONAS}
    roles = (('People CEO', 'CEO'), ('People HR', 'HCNS'), ('People Leader', 'Leader'), ('People Staff', 'Staff'))
    personas = []
    for user in available_debug_users().select_related('employee_profile').prefetch_related('groups'):
        groups = {group.name for group in user.groups.all()}
        order, role = next(((index, label) for index, (group, label) in enumerate(roles) if group in groups), (len(roles), 'Nhân sự'))
        name = user.employee_profile.display_name.strip() or user.employee_profile.employee_code
        persona = presets.get(user.username, {'username': user.username, 'label': f'{role} · {name}'})
        personas.append((order, name, user.pk, persona))
    return [item[3] for item in sorted(personas, key=lambda item: item[:3])]


def actor_payload(user):
    employee = getattr(user, "employee_profile", None)
    account_state = getattr(employee, "account_state", None) if employee else None
    payload = {
        "auth_method": settings.IDENTITY_MODE,
        "authenticated": user.is_authenticated,
        "username": user.username,
        "employee_uuid": str(employee.pk) if employee else None,
        "employee_code": employee.employee_code if employee else None,
        "display_name": (employee.display_name or employee.employee_code) if employee else user.username,
        "rank": employee.rank if employee else None,
        "capabilities": sorted(user.get_all_permissions()),
        "product_entitlements": ["assetcontrol"] if user.has_perm("people_domain.access_assetcontrol") else [],
        "must_change_password": bool(account_state and account_state.must_change_password),
    }
    if debug_identity_enabled():
        payload["mock_identity"] = True
        payload["debug_personas"] = available_debug_personas()
    return payload


@method_decorator(ensure_csrf_cookie, name="dispatch")
class SessionView(APIView):
    permission_classes = [AllowAny]

    @extend_schema(responses=SessionResponseSerializer)
    def get(self, request):
        payload = actor_payload(request.user) if request.user.is_authenticated else {"authenticated": False}
        if request.user.is_authenticated:
            from identity_domain.view_as import view_as_payload
            payload.update(view_as_payload(request))
        payload["csrf_token"] = get_token(request)
        payload['csrf_cookie_name'] = settings.CSRF_COOKIE_NAME
        payload['auth_method'] = settings.IDENTITY_MODE
        payload['debug_available'] = debug_identity_enabled()
        payload["mock_identity"] = debug_identity_enabled()
        if debug_identity_enabled():
            payload["debug_personas"] = available_debug_personas()
        return Response(payload)


@method_decorator(csrf_protect, name="dispatch")
@method_decorator(sensitive_post_parameters('password'), name='dispatch')
class LoginView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    @extend_schema(request=LoginRequestSerializer, responses=SessionResponseSerializer)
    def post(self, request):
        native = settings.IDENTITY_MODE == 'native'
        if not native and not debug_identity_enabled():
            return Response({"detail": "Mock Identity không được bật."}, status=status.HTTP_404_NOT_FOUND)
        username = str(request.data.get("username", "")).strip()
        password = str(request.data.get("password", ""))
        if native:
            from identity_domain.native import check_login_rate
            denied = check_login_rate(request, username)
            if denied is not None:
                return denied
        user = authenticate(request, username=username, password=password)
        if user is None or not user.is_active:
            return Response({"detail": "Tài khoản hoặc mật khẩu không đúng."}, status=status.HTTP_401_UNAUTHORIZED)
        if not hasattr(user, "employee_profile"):
            return Response({"detail": "Tài khoản hoặc mật khẩu không đúng."}, status=status.HTTP_401_UNAUTHORIZED)
        if native and user.employee_profile.employment_status not in {'probation', 'official'}:
            return Response({"detail": "Tài khoản hoặc mật khẩu không đúng."}, status=401)
        login(request, user)
        if native:
            from identity_domain.native import start_session
            start_session(request)
        return Response(actor_payload(user))


class DebugSwitchView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=DebugSwitchRequestSerializer, responses=SessionResponseSerializer)
    def post(self, request):
        if not debug_identity_enabled():
            return Response({"detail": "Debug Identity không được bật."}, status=status.HTTP_404_NOT_FOUND)
        serializer = DebugSwitchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        allowed_usernames = {persona["username"] for persona in DEBUG_PERSONAS} | {persona["username"] for persona in available_debug_personas()}
        username = serializer.validated_data["username"]
        if username not in allowed_usernames:
            return Response({"username": "Persona không nằm trong allow-list debug."}, status=status.HTTP_400_BAD_REQUEST)
        user = available_debug_users().filter(username=username).first()
        if user is None or not hasattr(user, "employee_profile"):
            return Response({"detail": "Persona debug chưa được seed hoặc không hợp lệ."}, status=status.HTTP_409_CONFLICT)
        source_username = request.user.username
        login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        logger.info("Mock Identity persona switched", extra={"source_username": source_username, "target_username": username})
        return Response(actor_payload(user))


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=None, responses={200: LogoutResponseSerializer, 204: None})
    def post(self, request):
        if settings.IDENTITY_MODE == 'oidc':
            from identity_domain.views import logout_response
            return logout_response(request)
        logout(request)
        return Response(status=status.HTTP_204_NO_CONTENT)
