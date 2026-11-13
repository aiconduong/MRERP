from django.db.models import Q
from rest_framework.exceptions import ValidationError
from people_domain.access import get_actor_employee
from people_domain.models import Employee, TeamLeadership
from .capabilities import REVIEW_TEAM_LEAVE, REVIEW_LEADER_LEAVE, VIEW_OWN_LEAVE


def employees_with_permission(permission):
    app, code = permission.split('.')
    return Employee.objects.filter(
        Q(identity_user__user_permissions__content_type__app_label=app, identity_user__user_permissions__codename=code)
        | Q(identity_user__groups__permissions__content_type__app_label=app, identity_user__groups__permissions__codename=code)
        | Q(identity_user__is_superuser=True)
    ).values('pk')


def leader_ids():
    return Employee.objects.filter(Q(pk__in=employees_with_permission(REVIEW_TEAM_LEAVE)) |
        Q(pk__in=TeamLeadership.objects.filter(team__is_active=True).values('leader_id'))).values('pk')


def approval_options(user):
    employee = get_actor_employee(user)
    leader = Employee.objects.filter(pk=employee.pk, pk__in=leader_ids()).exists()
    permission = REVIEW_LEADER_LEAVE if leader else REVIEW_TEAM_LEAVE
    candidates = Employee.objects.filter(pk__in=employees_with_permission(permission),
        employment_status__in=['official', 'probation'], identity_user__is_active=True).exclude(pk=employee.pk)
    if not leader:
        candidates = candidates.filter(pk__in=TeamLeadership.objects.filter(
            team_id=employee.team_id, team__is_active=True).values('leader_id')) if employee.team_id else candidates.none()
    candidates = candidates.filter(pk__in=employees_with_permission(VIEW_OWN_LEAVE))
    return ('ceo' if leader else 'team'), list(candidates.select_related('identity_user').order_by('employee_code', 'uuid'))


def choose_approver(user, approver_uuid=None):
    route, candidates = approval_options(user)
    if not candidates:
        raise ValidationError({'approver_uuid': 'Chưa có người duyệt hợp lệ. Liên hệ HR kiểm tra Leader/CEO.'})
    if approver_uuid is None:
        return candidates[0]
    selected = next((item for item in candidates if item.pk == approver_uuid), None)
    if selected is None:
        raise ValidationError({'approver_uuid': 'Người duyệt không còn hợp lệ. Tải lại danh sách người duyệt.'})
    return selected
