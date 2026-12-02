from rest_framework.exceptions import PermissionDenied

from django.db.models import Q

from .capabilities import CHANGE_EMPLOYEE, VIEW_COMPANY_DIRECTORY, VIEW_HR_DETAIL
from .models import Employee, TeamLeadership

# User-confirmed 18/11/2026 (ADR-0084): a Leader edits only these fields of their own Team members.
# ADR-0121 (user 02/12/2026): the Ads code too ("HR và Leader").
LEADER_EDIT_FIELDS = {'display_name', 'job_title', 'market', 'rank', 'ads_code'}


def get_actor_employee(user) -> Employee:
    if not user.is_authenticated or not user.is_active:
        raise PermissionDenied("Tài khoản không hợp lệ.")
    try:
        employee = user.employee_profile
    except Employee.DoesNotExist as exc:
        raise PermissionDenied("Tài khoản chưa được liên kết với nhân sự.") from exc
    if employee.employment_status not in {
        Employee.EmploymentStatus.PROBATION,
        Employee.EmploymentStatus.OFFICIAL,
    }:
        raise PermissionDenied("Trạng thái công việc không hợp lệ.")
    return employee


def visible_employee_queryset(user):
    actor = get_actor_employee(user)
    queryset = Employee.objects.select_related("identity_user", "department", "team")
    if user.is_superuser or user.has_perm(VIEW_HR_DETAIL):
        return queryset  # Admin, HCNS (HR) and CEO see everyone.
    if user.has_perm(VIEW_COMPANY_DIRECTORY):
        # Leader sees only the Teams they lead (ADR-0084), plus themself.
        led = TeamLeadership.objects.filter(leader=actor).values('team_id')
        return queryset.filter(Q(team_id__in=led) | Q(pk=actor.pk))
    if actor.team_id:
        return queryset.filter(team_id=actor.team_id)
    return queryset.filter(pk=actor.pk)


def can_view_hr_detail(user) -> bool:
    return user.has_perm(VIEW_HR_DETAIL)


def is_full_editor(user) -> bool:
    """Admin (superuser), HCNS (HR) and CEO edit every employee and every field."""
    return bool(user.is_superuser or user.has_perm(CHANGE_EMPLOYEE))


def can_edit_employee(user, employee) -> bool:
    if is_full_editor(user):
        return True
    actor = getattr(user, 'employee_profile', None)
    return bool(actor and employee.team_id and employee.pk != actor.pk
                and TeamLeadership.objects.filter(team_id=employee.team_id, leader=actor).exists())
