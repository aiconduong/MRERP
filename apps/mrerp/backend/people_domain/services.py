from django.contrib.auth.models import Group
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.conf import settings
from rest_framework.exceptions import PermissionDenied, ValidationError

from .capabilities import PROMOTE_ANY_EMPLOYEE, STAFF_GROUP
from .identity_adapter import provision_account
from .employee_codes import account_username, normalize_employee_code
from .models import AuditEvent, Employee, EmploymentTransition, Team, TeamLeadership, TeamMembershipHistory

def audit(*, actor, action: str, target, changes: dict | None = None):
    changes = dict(changes or {})
    # ADR-0101: an Admin using ERP as someone else is named on every audit line written meanwhile.
    from identity_domain.view_as import acting_admin
    admin = acting_admin()
    if admin:
        changes.setdefault("acting_admin", admin)
    return AuditEvent.objects.create(
        actor=actor,
        action=action,
        target_type=target.__class__.__name__,
        target_uuid=str(target.pk),
        changes=changes,
    )


def create_probation_employee(
    *, actor, employee_code: str, create_account: bool = True, username: str = ""
) -> tuple[Employee, str | None]:
    employee_code = normalize_employee_code(employee_code)
    username = account_username(employee_code, username) if create_account else ""
    if settings.IDENTITY_MODE == 'oidc' and create_account:
        from .account_services import provision_employee_account
        employee, _ = create_probation_employee(actor=actor, employee_code=employee_code, create_account=False)
        return provision_employee_account(actor=actor, employee=employee, username=username)
    with transaction.atomic():
        try:
            employee = Employee.objects.create(
                employee_code=employee_code,
                employment_status=Employee.EmploymentStatus.PROBATION,
            )
        except IntegrityError as exc:
            raise ValidationError({"employee_code": "Mã nhân sự đã tồn tại."}) from exc
        temporary_password = None
        if create_account:
            identity_user, temporary_password = provision_account(employee=employee, username=username)
            employee.identity_user = identity_user
            employee.save(update_fields=["identity_user", "updated_at"])
            if identity_user:
                staff_group, _ = Group.objects.get_or_create(name=STAFF_GROUP)
                identity_user.groups.add(staff_group)
                audit(actor=actor, action="people.account.provisioned", target=employee, changes={"username": username, "temporary_password": "returned_once"})
        audit(actor=actor, action="people.employee.created", target=employee, changes={"employment_status": Employee.EmploymentStatus.PROBATION, "account_created": create_account})
        return employee, temporary_password


def update_employee_details(*, actor, employee: Employee, validated_data: dict) -> Employee:
    try:
        return _update_employee_details(actor=actor, employee=employee, validated_data=validated_data)
    except IntegrityError as exc:
        raise ValidationError({"detail": "Mã nhân sự, mã chấm công hoặc tên đăng nhập đã tồn tại. Hãy tải lại."}) from exc


def _update_employee_details(*, actor, employee: Employee, validated_data: dict) -> Employee:
    expected_version = validated_data.pop("expected_version")
    with transaction.atomic():
        locked = Employee.objects.select_for_update().get(pk=employee.pk)
        if locked.version != expected_version:
            raise ValidationError({"version": "Hồ sơ đã thay đổi. Hãy tải lại trước khi lưu."})
        if 'job_title' in validated_data and validated_data['job_title'] != locked.job_title:
            from .job_titles import job_title_options
            if validated_data['job_title'] and validated_data['job_title'] not in job_title_options(locked):
                raise ValidationError({'job_title': 'Leader và CEO không có vị trí; người khác chọn vị trí phù hợp với Team.'})
        from .access import can_edit_employee, is_full_editor
        own = getattr(actor, 'employee_profile', None)
        self_service = own is not None and own.pk == locked.pk and set(validated_data) <= {'display_name', 'date_of_birth', 'address'}
        if self_service:
            pass  # Own profile: the self serializer already limits the fields.
        elif not can_edit_employee(actor, locked):
            raise PermissionDenied('Bạn không có quyền sửa hồ sơ nhân sự này.')
        if not self_service and not is_full_editor(actor):
            from .access import LEADER_EDIT_FIELDS
            if set(validated_data) - LEADER_EDIT_FIELDS:
                raise PermissionDenied('Leader chỉ sửa họ tên, vị trí, thị trường, mã Ads và cấp bậc.')
        if validated_data.get('ads_code') and validated_data['ads_code'] != locked.ads_code:
            # ADR-0121: one person per code inside a Team, people who left included (codes are never reissued).
            other = Employee.objects.filter(team_id=locked.team_id, ads_code=validated_data['ads_code']).exclude(pk=locked.pk).first()
            if other:
                raise ValidationError({'ads_code': f'Mã Ads {other.ads_code} đã là của {other.display_name or other.employee_code} trong Team.'})
        if 'rank' in validated_data and validated_data['rank'] != locked.rank:
            # Staff <-> Trưởng nhóm here; Leader/CEO ranks follow the access bundle in Admin Panel.
            if {validated_data['rank'], locked.rank} - {'staff', 'captain'}:
                raise ValidationError({'rank': 'Chỉ đổi giữa Staff và Trưởng nhóm; Leader/CEO đổi trong Admin Panel.'})
        if 'market' in validated_data and validated_data['market'] != locked.market:
            from .markets import market_options
            if validated_data['market'] and validated_data['market'] not in market_options(locked):
                raise ValidationError({'market': 'CEO và Team BackOffice không chọn thị trường; còn lại chọn Philippines, Thái Lan hoặc Malaysia.'})
        if "joined_on" in validated_data:
            from .models import AccountHandover
            if not actor.has_perm("people_domain.change_employee"):
                raise PermissionDenied("Chỉ HR/CEO được sửa ngày gia nhập.")
            joined_on = validated_data["joined_on"]
            if joined_on != locked.joined_on:
                if AccountHandover.objects.filter(previous_employee=locked).exists() or AccountHandover.objects.filter(successor=locked).exists():
                    raise ValidationError({"joined_on": "Ngày gia nhập đã chốt trong bàn giao không thể sửa."})
                if joined_on and joined_on > timezone.localdate():
                    raise ValidationError({"joined_on": "Ngày gia nhập không ở tương lai."})
        if "employee_code" in validated_data and validated_data["employee_code"] != locked.employee_code:
            if not actor.has_perm("people_domain.change_employee"):
                raise PermissionDenied("Chỉ người có quyền quản lý nhân sự được chỉnh mã nhân sự.")
            code = normalize_employee_code(validated_data["employee_code"])
            validated_data["employee_code"] = code
            if Employee.objects.filter(employee_code__iexact=code).exclude(pk=locked.pk).exists():
                raise ValidationError({"employee_code": "Mã nhân sự đã tồn tại."})
            if locked.identity_user_id and not hasattr(locked, "incoming_handover") and not hasattr(locked, "outgoing_handover"):
                from django.contrib.auth import get_user_model
                from .identity_adapter import require_mock_adapter
                # OIDC needs a provider-coordinated rename. Never change only the local username.
                require_mock_adapter()
                user = get_user_model().objects.select_for_update().get(pk=locked.identity_user_id)
                if get_user_model().objects.filter(username__iexact=code).exclude(pk=user.pk).exists():
                    raise ValidationError({"employee_code": "Tên đăng nhập tương ứng đã tồn tại."})
                from mock_identity.views import DEBUG_PERSONAS, DEBUG_PERSONA_GROUP
                if user.username in {p['username'] for p in DEBUG_PERSONAS}:
                    group, _ = Group.objects.get_or_create(name=DEBUG_PERSONA_GROUP)
                    user.groups.add(group)
                user.username = code
                user.save(update_fields=["username"])
        changed = {}
        if 'attendance_code' in validated_data:
            from .attendance_access import can_view_attendance_code
            if not can_view_attendance_code(actor) or not actor.has_perm('people_domain.change_employee'):
                raise PermissionDenied('Bạn không có quyền sửa mã chấm công.')
            from leave_domain.models import AttendanceEmployeeMapping
            code = validated_data.pop('attendance_code').strip()
            if len(code) > 64 or any(c.isspace() or ord(c) < 32 for c in code):
                raise ValidationError({'attendance_code': 'Mã chấm công không được chứa khoảng trắng.'})
            link = AttendanceEmployeeMapping.objects.filter(employee=locked).first()
            old_code = link.source_code if link else ''
            if code != old_code:
                if code and AttendanceEmployeeMapping.objects.filter(source_code=code).exclude(employee=locked).exists():
                    raise ValidationError({'attendance_code': 'Mã chấm công đã thuộc nhân sự khác.'})
                if not code:
                    AttendanceEmployeeMapping.objects.filter(employee=locked).delete()
                elif link:
                    link.source_code = code
                    link.save(update_fields=['source_code', 'updated_at'])
                else:
                    AttendanceEmployeeMapping.objects.create(employee=locked, source_code=code)
                changed['attendance_code'] = {'from': old_code, 'to': code}
        for field, value in validated_data.items():
            old_value = getattr(locked, field)
            if old_value != value:
                setattr(locked, field, value)
                if field in {"national_id", "date_of_birth", "address", "joined_on"}:
                    changed[field] = {"changed": True}
                else:
                    changed[field] = {"from": old_value, "to": value}
        if changed:
            locked.version += 1
            locked.full_clean()
            locked.save(update_fields=[*validated_data.keys(), "version", "updated_at"])
            audit(actor=actor, action="people.employee.updated", target=locked, changes=changed)
            if 'job_title' in changed:
                from rewards_domain.models import RankingSnapshot
                RankingSnapshot.objects.update(ads_generation=0, ads_retry_at=None, ads_attempts=0)
        return locked


def promote_employee(*, actor, target: Employee, note: str) -> Employee:
    actor_employee = actor.employee_profile
    has_company_promotion_scope = actor.has_perm(PROMOTE_ANY_EMPLOYEE)
    manages_target_team = bool(
        target.team_id and TeamLeadership.objects.filter(team_id=target.team_id, leader=actor_employee).exists()
    )
    if not has_company_promotion_scope and not manages_target_team:
        raise PermissionDenied("Leader chỉ được xác nhận nhân sự trong Team mình lãnh đạo.")
    if target.employment_status != Employee.EmploymentStatus.PROBATION:
        raise ValidationError({"employment_status": "Chỉ có thể chuyển từ Thử việc sang Chính thức."})
    if not note.strip():
        raise ValidationError({"note": "Ghi chú là bắt buộc."})

    with transaction.atomic():
        locked = Employee.objects.select_for_update().get(pk=target.pk)
        if locked.employment_status != Employee.EmploymentStatus.PROBATION:
            raise ValidationError({"employment_status": "Trạng thái đã thay đổi."})
        previous = locked.employment_status
        locked.employment_status = Employee.EmploymentStatus.OFFICIAL
        locked.version += 1
        locked.save(update_fields=["employment_status", "version", "updated_at"])
        EmploymentTransition.objects.create(
            employee=locked,
            from_status=previous,
            to_status=Employee.EmploymentStatus.OFFICIAL,
            note=note.strip(),
            actor=actor,
            effective_at=timezone.now(),
        )
        audit(
            actor=actor,
            action="people.employee.promoted",
            target=locked,
            changes={"from": previous, "to": Employee.EmploymentStatus.OFFICIAL, "note": "provided"},
        )
        return locked


def assign_team(*, actor, employee: Employee, team: Team | None) -> Employee:
    actor_employee = actor.employee_profile
    if employee.pk == actor_employee.pk:
        raise PermissionDenied("Không được tự thay đổi quan hệ Team của chính mình.")
    with transaction.atomic():
        locked = Employee.objects.select_for_update().get(pk=employee.pk)
        old_team = str(locked.team_id) if locked.team_id else None
        locked.team = team
        locked.department = None
        locked.version += 1
        locked.save(update_fields=["team", "department", "version", "updated_at"])
        TeamMembershipHistory.objects.create(
            employee=locked,
            from_team_id=old_team,
            to_team=team,
            actor=actor,
            effective_at=timezone.now(),
        )
        audit(
            actor=actor,
            action="people.membership.changed",
            target=locked,
            changes={"from_team": old_team, "to_team": str(team.pk) if team else None},
        )
        return locked


def update_self_profile(*, actor, validated_data: dict) -> Employee:
    return update_employee_details(actor=actor, employee=actor.employee_profile, validated_data=validated_data)
