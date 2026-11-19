"""ADR-0095: an Admin (superuser) may *view* ERP as another person to check what they see. Read-only, audited.

The real session stays the Admin's. While viewing, every unsafe method is refused by the server and the CRM
bridges are closed, so nothing can be done in someone else's name (CRM writes do not pass through ERP).
"""
import logging
import time
import uuid as uuid_lib

from django.http import JsonResponse
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

logger = logging.getLogger(__name__)
SESSION_KEY = "view_as"
MAX_SECONDS = 60 * 60
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
# Leaving view-as and logging out must work while viewing; everything else that writes is refused.
WRITE_ALLOWED = {"/api/v1/auth/view-as/", "/api/v1/auth/logout/"}
# Bridges another product could use to act as the viewed person.
CLOSED_PREFIXES = ("/api/v1/integrations/", "/api/v1/people/access/crm/")


def _target_user(user_id):
    from django.contrib.auth import get_user_model

    return (get_user_model().objects.filter(pk=user_id, is_active=True, employee_profile__employment_status__in=["probation", "official"])
            .select_related("employee_profile").first())


class ViewAsMiddleware:
    """Runs after the native session check, so the Admin's own session is validated first."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        state = request.session.get(SESSION_KEY) if hasattr(request, "session") else None
        if not state:
            return self.get_response(request)
        real = request.user
        target = None
        if real.is_authenticated and real.is_superuser and isinstance(state, dict) and time.time() - state.get("started", 0) < MAX_SECONDS:
            target = _target_user(state.get("user_id"))
        if target is None or target.pk == real.pk:
            request.session.pop(SESSION_KEY, None)
            return self.get_response(request)
        request.real_user = real
        request.user = target
        request._cached_user = target
        if request.path.startswith(CLOSED_PREFIXES):
            return JsonResponse({"detail": "Đang xem như người khác: không mở sản phẩm khác.", "code": "view_as_read_only"}, status=403)
        if request.method not in SAFE_METHODS and request.path not in WRITE_ALLOWED:
            return JsonResponse({"detail": "Đang xem như người khác: chỉ xem, không thao tác được.", "code": "view_as_read_only"}, status=403)
        response = self.get_response(request)
        response["Cache-Control"] = "no-store"
        return response


def real_user(request):
    return getattr(request._request if hasattr(request, "_request") else request, "real_user", None) or request.user


def view_as_payload(request):
    """Extra session fields: who is really logged in, and whether they may use view-as."""
    real = real_user(request)
    viewing = real is not request.user and getattr(real, "pk", None) != getattr(request.user, "pk", None)
    out = {"can_view_as": bool(real.is_authenticated and real.is_superuser), "view_as": None}
    if viewing:
        employee = getattr(real, "employee_profile", None)
        out["view_as"] = {"real_username": real.username, "real_name": (employee.display_name or employee.employee_code) if employee else real.username,
                          "real_code": employee.employee_code if employee else None}
    return out


class ViewAsRequestSerializer(serializers.Serializer):
    employee_uuid = serializers.UUIDField()


class ViewAsOptionSerializer(serializers.Serializer):
    uuid = serializers.UUIDField()
    code = serializers.CharField()
    name = serializers.CharField()
    team = serializers.CharField(allow_null=True)


def _require_admin(request):
    real = real_user(request)
    if not (real.is_authenticated and real.is_superuser):
        raise PermissionDenied("Chỉ Admin được xem như người khác.")
    return real


class ViewAsOptionsView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=ViewAsOptionSerializer(many=True))
    def get(self, request):
        _require_admin(request)
        from people_domain.models import Employee

        people = (Employee.objects.filter(identity_user__is_active=True, employment_status__in=["probation", "official"])
                  .select_related("team").order_by("employee_code"))
        return Response([{"uuid": str(e.pk), "code": e.employee_code, "name": e.display_name or e.employee_code, "team": e.team.name if e.team_id else None} for e in people])


class ViewAsView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=ViewAsRequestSerializer, responses={200: None, 400: None, 403: None})
    def post(self, request):
        real = _require_admin(request)
        payload = ViewAsRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        from people_domain.models import Employee
        from people_domain.services import audit

        target = Employee.objects.filter(pk=payload.validated_data["employee_uuid"], identity_user__is_active=True,
                                         employment_status__in=["probation", "official"]).select_related("identity_user").first()
        if target is None or target.identity_user_id == real.pk:
            raise ValidationError({"employee_uuid": "Chọn một nhân sự khác đang có tài khoản hoạt động."})
        request.session[SESSION_KEY] = {"user_id": target.identity_user_id, "started": time.time(), "id": uuid_lib.uuid4().hex}
        audit(actor=real, action="identity.view_as.started", target=target, changes={"read_only": True})
        logger.info("view-as started", extra={"admin": real.username, "target": target.employee_code})
        return Response({"detail": f"Đang xem như {target.display_name or target.employee_code} (chỉ xem)."})

    @extend_schema(responses={204: None})
    def delete(self, request):
        real = real_user(request)
        state = request.session.pop(SESSION_KEY, None)
        if state and real.is_authenticated:
            from people_domain.models import Employee
            from people_domain.services import audit

            target = Employee.objects.filter(identity_user_id=state.get("user_id") if isinstance(state, dict) else None).first()
            if target is not None:
                audit(actor=real, action="identity.view_as.ended", target=target, changes={})
        return Response(status=status.HTTP_204_NO_CONTENT)
