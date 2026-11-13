from django.contrib.auth.models import Group
from django.db import transaction
from rest_framework.exceptions import PermissionDenied, ValidationError

from .capabilities import MANAGE_ACCESS, VIEW_AUDIT
from .models import AuditEvent, Employee
from .services import audit


BUNDLE_GROUPS = {
    "staff": "People Staff",
    "leader": "People Leader",
    "hr": "People HR",
    "ceo": "People CEO",
}


def access_projection():
    from .handover_services import display_username
    rows = []
    for employee in Employee.objects.select_related("identity_user", "team").order_by("employee_code"):
        user = employee.identity_user
        rows.append({
            "employee_uuid": employee.pk,
            "employee_code": employee.employee_code,
            "display_name": employee.display_name or employee.employee_code,
            "team_name": employee.team.name if employee.team else None,
            "username": display_username(employee),
            "account_active": bool(user and user.is_active),
            "groups": list(user.groups.values_list("name", flat=True)) if user else [],
            "capabilities": sorted(user.get_all_permissions()) if user else [],
        })
    return rows


def set_access_bundle(*, actor, employee: Employee, bundle: str):
    if not actor.has_perm(MANAGE_ACCESS):
        raise PermissionDenied("Bạn không có capability quản lý access bundle.")
    if employee.pk == actor.employee_profile.pk:
        raise PermissionDenied("Không được tự thay đổi access bundle của chính mình.")
    if not employee.identity_user_id:
        raise ValidationError({"account": "Employee chưa có account."})
    group_name = BUNDLE_GROUPS[bundle]
    group = Group.objects.get(name=group_name)
    with transaction.atomic():
        employee = Employee.objects.select_for_update().get(pk=employee.pk)
        from .handover_services import reject_retired
        reject_retired(employee)
        before = list(employee.identity_user.groups.values_list("name", flat=True))
        employee.identity_user.groups.set([group])
        changes = {"from": before, "to": [group_name]}
        # CEO's explicit Leader grant must permit the existing Leader-Team API.
        # Do not alter other ranks/bundles or create Team membership implicitly.
        locked = Employee.objects.select_for_update().get(pk=employee.pk)
        if bundle == "leader" and locked.rank == Employee.Rank.STAFF:
            locked.rank = Employee.Rank.LEADER
            locked.version += 1
            locked.save(update_fields=["rank", "version", "updated_at"])
            changes["rank"] = {"from": Employee.Rank.STAFF, "to": Employee.Rank.LEADER}
        audit(actor=actor, action="people.access.bundle_changed", target=employee, changes=changes)


def visible_audit_queryset(user):
    if not user.has_perm(VIEW_AUDIT):
        raise PermissionDenied("Bạn không có capability xem audit People.")
    queryset = AuditEvent.objects.select_related("actor", "actor__employee_profile")
    if user.has_perm(MANAGE_ACCESS):
        return queryset.filter(action__startswith="people.")
    allowed_prefixes = (
        "people.employee.",
        "people.account.",
        "people.employment.",
        "people.membership.",
    )
    condition = None
    from django.db.models import Q
    for prefix in allowed_prefixes:
        condition = Q(action__startswith=prefix) if condition is None else condition | Q(action__startswith=prefix)
    return queryset.filter(condition)
