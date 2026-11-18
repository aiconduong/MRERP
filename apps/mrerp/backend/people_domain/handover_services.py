from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from .access import get_actor_employee
from .capabilities import (
    ADD_EMPLOYEE, CHANGE_EMPLOYEE, CHANGE_EMPLOYMENT_STATUS, MANAGE_ACCOUNT,
    PROVISION_ACCOUNT, STAFF_GROUP, VIEW_HR_DETAIL,
)
from .employee_codes import normalize_employee_code
from .identity_adapter import require_mock_adapter, temporary_password
from .models import AccountHandover, Employee, EmployeeAccountState, Team
from .services import audit

HANDOVER_CAPABILITIES = (ADD_EMPLOYEE, CHANGE_EMPLOYEE, CHANGE_EMPLOYMENT_STATUS,
                         MANAGE_ACCOUNT, PROVISION_ACCOUNT, VIEW_HR_DETAIL)


def is_retired(employee):
    return AccountHandover.objects.filter(previous_employee=employee).exists()


def reject_retired(employee):
    if is_retired(employee):
        raise ValidationError({"account": "Tên đăng nhập đã bàn giao. Không thể mở lại tài khoản của người cũ."})


def display_username(employee):
    outgoing = getattr(employee, "outgoing_handover", None)
    return outgoing.username if outgoing else (employee.identity_user.username if employee.identity_user_id else None)


def can_handover(actor, employee):
    native = settings.IDENTITY_MODE == 'native' and not settings.MOCK_IDENTITY_ENABLED
    if not native and (settings.IDENTITY_MODE != "mock" or settings.APP_ENV not in {"development", "test"} or not settings.MOCK_IDENTITY_ENABLED):
        return False
    try:
        actor_employee = get_actor_employee(actor)
    except PermissionDenied:
        return False
    return bool(actor_employee.pk != employee.pk and actor.has_perms(HANDOVER_CAPABILITIES)
                and employee.identity_user_id and employee.employment_status == Employee.EmploymentStatus.TERMINATED
                and not is_retired(employee))


def handover_account(*, actor, employee, employee_code, display_name, ended_on, joined_on,
                     expected_version, note, team=None):
    get_actor_employee(actor)
    if not actor.has_perms(HANDOVER_CAPABILITIES) or actor.employee_profile.pk == employee.pk:
        raise PermissionDenied("Chỉ HR/CEO có đủ quyền quản lý hồ sơ và tài khoản mới được bàn giao cho người khác.")
    require_mock_adapter()
    try:
        with transaction.atomic():
            old = Employee.objects.select_for_update().get(pk=employee.pk)
            reject_retired(old)
            if old.version != expected_version:
                raise ValidationError({"expected_version": "Hồ sơ đã thay đổi. Hãy tải lại trước khi bàn giao."})
            if old.employment_status != Employee.EmploymentStatus.TERMINATED or not old.identity_user_id:
                raise ValidationError({"account": "Phải cho người cũ nghỉ việc và có tài khoản trước khi bàn giao."})
            if not ended_on <= joined_on <= timezone.localdate() or (old.joined_on and ended_on < old.joined_on):
                raise ValidationError({"joined_on": "Ngày nghỉ phải sau ngày gia nhập cũ, không sau ngày gia nhập mới; ngày gia nhập mới không ở tương lai."})
            code = normalize_employee_code(employee_code)
            if Employee.objects.filter(employee_code__iexact=code).exists():
                raise ValidationError({"employee_code": "Nhập mã riêng cho người mới; mã này đã có hồ sơ."})
            if not display_name.strip() or not note.strip():
                raise ValidationError({"detail": "Họ tên và ghi chú bàn giao là bắt buộc."})
            if team and not Team.objects.filter(pk=team.pk, is_active=True).exists():
                raise ValidationError({"team": "Team không còn hoạt động."})
            User = get_user_model()
            old_user = User.objects.select_for_update().get(pk=old.identity_user_id)
            username = old_user.username
            if User.objects.filter(username__iexact=username).exclude(pk=old_user.pk).exists():
                raise ValidationError({"account": "Tên đăng nhập đang bị trùng; cần xử lý trước khi bàn giao."})
            old_user.username = f"retired.{old.pk.hex}"
            old_user.is_active = old_user.is_staff = old_user.is_superuser = False
            old_user.set_unusable_password()  # Invalidates every existing Django session hash.
            old_user.save(update_fields=["username", "is_active", "is_staff", "is_superuser", "password"])
            old_user.groups.clear()
            old_user.user_permissions.clear()
            EmployeeAccountState.objects.update_or_create(employee=old, defaults={
                "revoked_group_names": [], "previous_active_status": None, "must_change_password": False,
            })
            password = temporary_password()
            new_user = User.objects.create_user(username=username, password=password, is_active=True)
            new_user.groups.add(Group.objects.get(name=STAFF_GROUP))
            successor = Employee.objects.create(employee_code=code, display_name=display_name.strip(),
                                                joined_on=joined_on, team=team, identity_user=new_user)
            EmployeeAccountState.objects.create(employee=successor, must_change_password=False)  # ADR-0089
            handover = AccountHandover.objects.create(previous_employee=old, successor=successor,
                username=username, ended_on=ended_on, joined_on=joined_on, actor=actor, note=note.strip())
            old.version += 1
            old.save(update_fields=["version", "updated_at"])
            audit(actor=actor, action="people.account.handed_over", target=handover, changes={
                "previous_employee": str(old.pk), "successor": str(successor.pk), "username": username,
                "ended_on": ended_on.isoformat(), "joined_on": joined_on.isoformat(),
            })
            audit(actor=actor, action="people.employee.created", target=successor,
                  changes={"account_handover": str(handover.pk), "employment_status": "probation"})
            return successor, password
    except IntegrityError as exc:
        raise ValidationError({"account": "Mã hoặc tên đăng nhập đã được sử dụng. Hãy tải lại trước khi bàn giao."}) from exc
