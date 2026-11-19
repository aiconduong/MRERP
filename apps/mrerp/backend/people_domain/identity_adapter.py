import secrets

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework.exceptions import APIException, ValidationError

from .models import EmployeeAccountState
from .employee_codes import account_username


class IdentityAdapterUnavailable(APIException):
    status_code = 503
    default_detail = "Identity Provider production chưa được cấu hình."
    default_code = "identity_adapter_unavailable"


User = get_user_model()


def require_mock_adapter():
    if settings.IDENTITY_MODE == 'native' and not settings.MOCK_IDENTITY_ENABLED:
        return
    if settings.IDENTITY_MODE != 'mock' or settings.APP_ENV not in {"development", "test"} or not settings.MOCK_IDENTITY_ENABLED:
        raise IdentityAdapterUnavailable()


def temporary_password() -> str:
    return f"Mre!{secrets.token_urlsafe(14)}"


def reset_password_value() -> str:
    """ADR-0099: every HR password reset sets the same password chosen by the user."""
    return settings.EMPLOYEE_RESET_PASSWORD or temporary_password()


def validate_new_password(password: str, user=None):
    try:
        validate_password(password, user=user)
    except DjangoValidationError as exc:
        raise ValidationError({"new_password": list(exc.messages)}) from exc


def provision_account(*, employee, username: str) -> tuple[object, str]:
    require_mock_adapter()
    username = account_username(employee.employee_code, username)
    if not username:
        raise ValidationError({"username": "Tài khoản không được để trống."})
    if employee.identity_user_id:
        raise ValidationError({"account": "Employee đã có tài khoản."})
    if User.objects.filter(username__iexact=username).exists():
        raise ValidationError({"username": "Tài khoản đã tồn tại."})
    password = temporary_password()
    user = User.objects.create_user(username=username, password=password, is_active=True)
    # ADR-0089: no forced password change on first login; the person may still change it any time.
    EmployeeAccountState.objects.update_or_create(employee=employee, defaults={"must_change_password": False})
    return user, password


def reset_password(*, employee) -> str:
    require_mock_adapter()
    if not employee.identity_user_id:
        raise ValidationError({"account": "Employee chưa có tài khoản."})
    password = reset_password_value()
    employee.identity_user.set_password(password)
    employee.identity_user.save(update_fields=["password"])
    state, _ = EmployeeAccountState.objects.get_or_create(employee=employee)
    state.must_change_password = False  # ADR-0089
    state.save(update_fields=["must_change_password", "updated_at"])
    return password


def change_password(*, employee, current_password: str, new_password: str):
    require_mock_adapter()
    if not employee.identity_user_id or not employee.identity_user.check_password(current_password):
        raise ValidationError({"current_password": "Mật khẩu hiện tại không đúng."})
    validate_new_password(new_password, user=employee.identity_user)
    employee.identity_user.set_password(new_password)
    employee.identity_user.save(update_fields=["password"])
    state, _ = EmployeeAccountState.objects.get_or_create(employee=employee)
    state.must_change_password = False
    state.save(update_fields=["must_change_password", "updated_at"])


def set_account_active(*, employee, active: bool):
    require_mock_adapter()
    if not employee.identity_user_id:
        raise ValidationError({"account": "Employee chưa có tài khoản."})
    employee.identity_user.is_active = active
    employee.identity_user.save(update_fields=["is_active"])
    if not active and settings.IDENTITY_MODE == 'native':
        from django.contrib.sessions.models import Session
        from django.utils import timezone
        keys = [s.session_key for s in Session.objects.filter(expire_date__gt=timezone.now()).iterator()
                if s.get_decoded().get('_auth_user_id') == str(employee.identity_user_id)]
        Session.objects.filter(session_key__in=keys).delete()
