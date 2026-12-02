"""Local-only CRM identity/reference boundary; no CRM business database access."""
from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, NotFound
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema
from drf_spectacular.types import OpenApiTypes

from .access import get_actor_employee
from .capabilities import MANAGE_ACCESS
from .models import CRMAccessGrant, Employee, EmploymentTransition, Team
from .services import audit


def local_gate():
    if settings.APP_ENV == 'production' and settings.IDENTITY_MODE == 'native' and not settings.MOCK_IDENTITY_ENABLED:
        return
    if settings.APP_ENV not in {"development", "test"}:
        raise NotFound()


UNITS = ('FB', 'GG')


def unit_scope(actor):
    """``{team_uuid: unit}`` when the actor may see only one Ads unit of a split Team (ADR-0092).

    Leaders, Test and anyone without an Ads Facebook/Google title see every unit of their Team."""
    from .job_titles import ADS_FACEBOOK, ADS_GOOGLE
    team = actor.team if actor.team_id else None
    if not team or not team.ads_unit_split or actor.rank in {'leader', 'manager', 'ceo'}:
        return {}
    unit = {ADS_FACEBOOK: 'FB', ADS_GOOGLE: 'GG'}.get(actor.job_title)
    return {str(team.pk): unit} if unit else {}


def team_market(markets):
    """``{'market': code, 'markets': [codes]}``; market is empty unless every member with a market agrees."""
    codes = sorted(markets)
    return {"market": codes[0] if len(codes) == 1 else "", "markets": codes}


def crm_context(user):
    local_gate()
    actor = get_actor_employee(user)
    grant = CRMAccessGrant.objects.filter(employee=actor).first()
    expanded = getattr(settings, 'CRM_TEAM_READ_ACCESS', False)
    if not expanded and (not grant or not grant.role):
        raise PermissionDenied("Bạn chưa được cấp quyền MRECRM. Liên hệ CEO.")
    role = grant.role if grant and grant.role else 'viewer'
    if role == "ceo" and (actor.rank != "ceo" or not user.has_perm(MANAGE_ACCESS)):
        raise PermissionDenied("Quyền CEO không còn hợp lệ.")
    teams = Team.objects.filter(is_active=True)
    write_teams = teams
    if role == "leader":
        teams = teams.filter(leaderships__leader=actor)
    elif role == "ads":
        teams = teams.filter(pk=actor.team_id)
    elif role == 'viewer':
        teams = teams.none()
    write_teams = teams if role != 'viewer' else teams.none()
    company_read = role in {'ceo', 'accountant'}
    if expanded:
        company_read = actor.rank == 'ceo' or str(actor.team_id) in getattr(settings, 'CRM_COMPANY_READ_TEAM_UUIDS', ())
        teams = Team.objects.filter(is_active=True)
        if not company_read:
            readable = Q(pk=actor.team_id)
            if actor.rank == 'leader':
                readable |= Q(leaderships__leader=actor)
            teams = teams.filter(readable).distinct()
            if not actor.team_id:
                teams = teams.none()
        write_teams = write_teams.filter(pk__in=teams.values('pk'))
    team_ids = list(teams.values_list("pk", flat=True))
    employees = Employee.objects.filter(team_id__in=team_ids, employment_status__in=["probation", "official"]).select_related('identity_user')
    # User 26/11/2026: the join day lets CRM reports leave a new person out of months before they joined.
    # ADR-0121: ads_code is the code on forms and campaign names (BHANH); CRM's code table follows it.
    performance_employees = [{"uuid": str(e.pk), "code": e.employee_code, "ads_code": e.ads_code, "name": e.display_name, "job_title": e.job_title, "market": e.market, "rank": e.rank, "team_uuid": str(e.team_id),
                              "joined_on": e.joined_on.isoformat() if e.joined_on else None} for e in employees]
    # Plan approved 20/11/2026: people who left (or are paused) keep the costs of the days they ran. Sent for cost
    # attribution, and (ADR-0114) for Webcake/LadiPage orders up to the leave day; never for pickers, rankings or
    # permissions. Codes are never reissued (HR rule).
    former = Employee.objects.filter(team_id__in=team_ids, employment_status__in=["terminated", "paused"])
    left = {}
    for employee_id, status, at in (EmploymentTransition.objects.filter(employee__in=former, to_status__in=["terminated", "paused"])
                                    .order_by("effective_at").values_list("employee_id", "to_status", "effective_at")):
        left[(employee_id, status)] = timezone.localdate(at) if timezone.is_aware(at) else at.date()
    former_employees = [{"uuid": str(e.pk), "code": e.employee_code, "ads_code": e.ads_code, "name": e.display_name, "job_title": e.job_title,
                         "team_uuid": str(e.team_id), "status": e.employment_status,
                         "left_on": left[(e.pk, e.employment_status)].isoformat() if (e.pk, e.employment_status) in left else None}
                        for e in former.order_by("employee_code")]
    # ADR-0087: a Team's market is the market its members share; mixed Teams are flagged, never guessed.
    team_markets = {}
    for e in employees:
        if e.market:
            team_markets.setdefault(str(e.team_id), set()).add(e.market)
    # ADR-0092: a split Team is shown as two Ads units; staff with an Ads Facebook/Google title see only their unit.
    shape = lambda t: {"uuid": str(t.pk), "code": t.code, "name": t.name, "units": list(UNITS) if t.ads_unit_split else [],
                       **team_market(team_markets.get(str(t.pk), set()))}
    if role == "ads" and not expanded:
        employees = employees.filter(pk=actor.pk)
    # Presentation preference only; never extend the authorized team queryset.
    home = teams.filter(pk=actor.team_id).first()
    prefer_edu = actor.rank == 'ceo' or (actor.team_id and actor.team.code.upper() == 'BACKOFFICE')
    default_team = teams.filter(code__iexact='EDU').first() if prefer_edu else home
    return {
        "employee_uuid": str(actor.pk), "display_name": actor.display_name, "role": role,
        "unit_scope": unit_scope(actor),
        "mkt_sales_gross": user.is_superuser is True,
        "team_uuid": str(actor.team_id) if actor.team_id else None,
        "default_team_uuid": str(default_team.pk) if default_team else None,
        "company_scope": company_read,
        "team_read_access": expanded,
        "scope_version": 2 if expanded else 1,
        "can_read_contacts": expanded or role != 'ads',
        "write_teams": [shape(t) for t in write_teams],
        "webcake_teams": [shape(t) for t in teams if str(t.pk) not in getattr(settings, "CRM_COMPANY_READ_TEAM_UUIDS", ())],
        "teams": [shape(t) for t in teams],
        "employees": [{"uuid": str(e.pk), "code": e.employee_code, "ads_code": e.ads_code, "name": e.display_name, "job_title": e.job_title, "market": e.market, "rank": e.rank, "team_uuid": str(e.team_id), "webcake_eligible": bool(e.identity_user_id and e.identity_user.is_active)} for e in employees],
        "performance_employees": performance_employees,
        "former_employees": former_employees,
    }


class CRMContextView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response(crm_context(request.user))

    @extend_schema(request=None, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        # DRF SessionAuthentication enforces CSRF before this read-only POST.
        return Response(crm_context(request.user))


class CRMGrantInput(serializers.Serializer):
    employee_uuid = serializers.UUIDField()
    role = serializers.ChoiceField(choices=["", "ceo", "leader", "accountant", "ads"], allow_blank=True)
    version = serializers.IntegerField(min_value=0)


class CRMGrantView(APIView):
    def check_actor(self, request):
        local_gate()
        actor = get_actor_employee(request.user)
        if actor.rank != "ceo" or not request.user.has_perm(MANAGE_ACCESS):
            raise PermissionDenied("Chỉ CEO được cấp quyền CRM.")
        return actor

    @extend_schema(responses={200: {"type": "array", "items": {"type": "object"}}})
    def get(self, request):
        self.check_actor(request)
        grants = {g.employee_id: g for g in CRMAccessGrant.objects.all()}
        return Response([{
            "employee_uuid": str(e.pk), "employee_code": e.employee_code,
            "display_name": e.display_name, "team_name": e.team.name if e.team else "",
            "role": grants[e.pk].role if e.pk in grants else "",
            "version": grants[e.pk].version if e.pk in grants else 0,
            "eligible": bool(e.identity_user_id and e.identity_user.is_active and e.employment_status in {"probation", "official"}),
        } for e in Employee.objects.select_related("team", "identity_user")])

    @extend_schema(request=CRMGrantInput, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        actor = self.check_actor(request)
        data = CRMGrantInput(data=request.data)
        data.is_valid(raise_exception=True)
        with transaction.atomic():
            employee = get_object_or_404(Employee.objects.select_for_update(), pk=data.validated_data["employee_uuid"])
            grant = CRMAccessGrant.objects.filter(employee=employee).first()
            if data.validated_data["version"] != (grant.version if grant else 0):
                return Response({"detail": "Quyền đã thay đổi. Tải lại trước khi lưu."}, status=409)
            role = data.validated_data["role"]
            if role and (not employee.identity_user_id or not employee.identity_user.is_active or employee.employment_status not in {"probation", "official"}):
                raise serializers.ValidationError("Nhân sự cần tài khoản và employment hợp lệ.")
            if role == "ceo" and employee.rank != "ceo":
                raise serializers.ValidationError("Gói CEO chỉ cấp cho nhân sự CEO.")
            if employee.pk == actor.pk:
                raise PermissionDenied("Không tự thay đổi quyền CRM của chính mình.")
            before = grant.role if grant else ""
            if grant:
                grant.role = role
                grant.version += 1
                grant.save()
            else:
                grant = CRMAccessGrant.objects.create(employee=employee, role=role)
            audit(actor=request.user, action="people.crm_access.changed", target=employee, changes={"from": before, "to": role})
        return Response({"role": grant.role, "version": grant.version})
