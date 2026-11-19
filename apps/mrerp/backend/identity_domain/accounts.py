"""Durable local gates around remote identity operations; no credential is persisted."""
from urllib.parse import urlencode
from functools import wraps
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.db import transaction, IntegrityError
from rest_framework.exceptions import APIException, ValidationError
from people_domain.models import Employee, EmployeeAccountState
from people_domain.services import audit
from .models import IdentityLink, AccountOperation
from .provider import admin, user_path, IdentityUnavailable
from .sessions import revoke_user


class SupersededOperation(Exception):
    pass


def conflict_response(function):
    @wraps(function)
    def wrapped(*args, **kwargs):
        try:
            return function(*args, **kwargs)
        except SupersededOperation as exc:
            AccountOperation.objects.filter(pk=exc.args[0]).update(status='superseded')
            raise ValidationError('Đã có thao tác mới hơn. Tải lại trạng thái tài khoản.') from None
        except IntegrityError:
            raise ValidationError('Thao tác tài khoản bị xung đột. Tải lại hồ sơ để kiểm tra trạng thái trước khi thử lại.') from None
    return wrapped


@conflict_response
def operate(*, actor, employee, action, username='', expected_operation=None, operation_id=None):
    from people_domain.identity_adapter import reset_password_value, temporary_password
    from people_domain.account_services import can_reset_password
    from rest_framework.exceptions import PermissionDenied
    active = {Employee.EmploymentStatus.PROBATION, Employee.EmploymentStatus.OFFICIAL}
    if action == 'reset' and not can_reset_password(actor, employee):
        raise PermissionDenied('Không có quyền reset tài khoản này.')
    error = None
    password = None
    # Commit a fail-closed gate BEFORE network I/O, so IdP/transaction failure cannot retain access.
    with transaction.atomic():
        target = Employee.objects.select_for_update().get(pk=employee.pk)
        if operation_id:
            previous = AccountOperation.objects.filter(pk=operation_id).first()
            if previous:
                if previous.employee_id != target.pk or previous.action != action or previous.actor_id != getattr(actor, 'pk', None):
                    raise ValidationError('Mã xử lý đã được dùng cho thao tác khác.')
                if previous.status == 'succeeded':
                    return target, None  # Temporary passwords are never replayed.
                raise IdentityUnavailable('Thao tác đã được ghi nhận; tải lại trạng thái và dùng Thử lại đồng bộ.')
        if expected_operation:
            current = AccountOperation.objects.filter(employee=target).order_by('-sequence','-created_at','-id').first()
            if not current or str(current.pk) != str(expected_operation) or current.status not in {'pending', 'retry_required'}:
                raise ValidationError('Trạng thái đã thay đổi. Tải lại hồ sơ trước khi thử lại.')
        if actor and actor.pk == target.identity_user_id and action in {'lock', 'reset'}:
            raise PermissionDenied('Không thực hiện thao tác quản trị này với tài khoản của mình.')
        if action in {'provision', 'unlock', 'reset'} and target.employment_status not in active:
            raise ValidationError('Trạng thái nhân sự không cho phép thao tác tài khoản.')
        if action == 'provision':
            if target.identity_user_id:
                link = IdentityLink.objects.filter(user=target.identity_user).first()
                if not link or link.sync_state == 'ready':
                    raise ValidationError('Nhân sự đã có tài khoản.')
                username = target.identity_user.username
            else:
                username = username.strip()
                if not username or get_user_model().objects.filter(username__iexact=username).exists():
                    raise ValidationError('Tên tài khoản trống hoặc đã tồn tại.')
                user = get_user_model().objects.create_user(username=username, password=None, is_active=False)
                user.groups.add(Group.objects.get(name='People Staff'))
                target.identity_user = user
                target.save(update_fields=['identity_user','updated_at'])
                link = IdentityLink.objects.create(user=user, issuer=settings.OIDC_ISSUER, subject='pending:'+str(target.pk), sync_state='pending')
        else:
            link = IdentityLink.objects.filter(user_id=target.identity_user_id).first()
            if not link:
                raise ValidationError('Chưa có liên kết Identity cho tài khoản.')
        target.identity_user.is_active = False
        target.identity_user.save(update_fields=['is_active'])
        revoke_user(target.identity_user_id)
        link.desired_active = action != 'lock'
        link.sync_state = 'pending'
        link.save(update_fields=['desired_active','sync_state'])
        target.version += 1
        target.save(update_fields=['version','updated_at'])
        op = AccountOperation.objects.create(employee=target, actor=actor, action=action, sequence=target.version, **({'id':operation_id} if operation_id else {}))
        audit(actor=actor, action='identity.account.requested', target=target, changes={'operation':str(op.pk),'action':action})
    # Serialize competing operations across the remote call; stale operations never overwrite newer intent.
    with transaction.atomic():
        target = Employee.objects.select_for_update().get(pk=employee.pk)
        link = IdentityLink.objects.select_for_update().get(user_id=target.identity_user_id)
        latest = AccountOperation.objects.filter(employee=target).order_by('-sequence','-created_at','-id').first()
        if latest.pk != op.pk:
            raise SupersededOperation(op.pk)
        try:
            if action == 'provision':
                users = admin('/users?'+urlencode({'username':username,'exact':'true'}))
                if not users:
                    admin('/users', {'username':username,'enabled':False,'firstName':target.display_name or target.employee_code,'attributes':{'mrerp_employee_uuid':[str(target.pk)]}}, 'POST')
                    users = admin('/users?'+urlencode({'username':username,'exact':'true'}))
                if len(users)!=1 or users[0].get('attributes',{}).get('mrerp_employee_uuid') != [str(target.pk)]:
                    raise ValidationError('Username đã thuộc danh tính khác; không tự liên kết.')
                link.subject = users[0]['id']
                link.save(update_fields=['subject'])
            path = user_path(link.subject)
            if action in {'provision','reset'}:
                password = reset_password_value() if action == 'reset' else temporary_password()  # ADR-0099
                # ADR-0089: the password is not temporary; nobody is forced to change it at first login.
                admin(path+'/reset-password', {'type':'password','value':password,'temporary':False}, 'PUT')
                EmployeeAccountState.objects.update_or_create(employee=target, defaults={'must_change_password':False})
            admin(path, {'enabled':link.desired_active}, 'PUT')
            admin(path+'/logout', method='POST')
            link.sync_state = 'ready'
            target.identity_user.is_active = link.desired_active
            target.identity_user.set_unusable_password()
            target.identity_user.save(update_fields=['is_active','password'])
            op.status = 'succeeded'
        except APIException as exc:
            password = None
            link.sync_state = 'retry_required'
            op.status = 'retry_required'
            op.error = 'identity_sync_failed'
            error = exc
        link.save(update_fields=['sync_state'])
        op.save(update_fields=['status','error','updated_at'])
        audit(actor=actor, action='identity.account.result', target=target, changes={'operation':str(op.pk),'action':action,'status':op.status})
    if error:
        raise IdentityUnavailable('Tài khoản đang bị chặn; đồng bộ đăng nhập chưa hoàn tất. Tải lại hồ sơ và thử lại.') from None
    target.refresh_from_db()
    return target, password


def retry(*, actor, employee):
    from people_domain.capabilities import MANAGE_ACCOUNT
    from rest_framework.exceptions import PermissionDenied
    if not actor.has_perm(MANAGE_ACCOUNT):
        raise PermissionDenied('Chỉ người quản lý tài khoản được thử lại đồng bộ.')
    op = AccountOperation.objects.filter(employee=employee).order_by('-sequence','-created_at','-id').first()
    if not op or op.status not in {'pending','retry_required'}:
        raise ValidationError('Không có đồng bộ cần thử lại.')
    return operate(actor=actor, employee=employee, action=op.action, username=employee.identity_user.username, expected_operation=op.pk)
