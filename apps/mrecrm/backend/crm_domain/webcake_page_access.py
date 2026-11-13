"""Optional hot-read deployment boundary, independent of form/price mapping."""
import json
import os
import re
from pathlib import Path
from uuid import UUID

from rest_framework.exceptions import AuthenticationFailed, PermissionDenied


def configured():
    return bool(os.environ.get('WEBCAKE_PAGE_ACCESS_FILE'))


def validate(value):
    if (not isinstance(value, dict) or type(value.get('version')) is not int
            or value['version'] < 1 or type(value.get('enabled')) is not bool
            or not isinstance(value.get('pages'), dict) or len(value['pages']) > 1000):
        raise ValueError('invalid_page_access')
    UUID(value['team_uuid'])
    if value.get('mode', 'pages') not in {'pages', 'team'}:
        raise ValueError('invalid_page_access_mode')
    for page, policy in value['pages'].items():
        if str(UUID(page)) != page or not isinstance(policy, dict):
            raise ValueError('invalid_page_access')
        if (type(policy.get('enabled')) is not bool
                or not isinstance(policy.get('ads_code'), str)
                or not re.fullmatch(r'[A-Z0-9_-]{1,64}', policy['ads_code'])):
            raise ValueError('invalid_page_access')
    return value


def load():
    try:
        raw = Path(os.environ['WEBCAKE_PAGE_ACCESS_FILE']).read_bytes()
        if len(raw) > 250000:
            raise ValueError()
        return validate(json.loads(raw.decode('utf-8-sig')))
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        raise AuthenticationFailed('Cấu hình page chưa sẵn sàng.', code='page_access_unavailable') from None


def shared_allowed(pilot):
    if not configured():
        return False
    access = load()
    return access['enabled'] and access['team_uuid'] == pilot.get('team_uuid')


def check_delivery(payload):
    if not configured():
        return
    from .webcake_dynamic import page_identity
    access = load()
    page, reason = page_identity(payload)
    policy = access['pages'].get(str(page), {})
    if reason or not access['enabled'] or (access.get('mode', 'pages') == 'pages' and policy.get('enabled') is not True):
        raise PermissionDenied('Page chưa được bật trên máy chủ này.', code='page_not_enabled')
    if access.get('mode') == 'team':
        # Shared routing validates Ads; personal keys already bind their owner.
        # Both paths must still pass permits_policy and ERP eligibility.
        return
    fields = payload.get('fields')
    radio = fields.get('radio') if isinstance(fields, dict) else None
    code = radio.get('ads') if isinstance(radio, dict) else None
    if (not isinstance(code, str) or not re.fullmatch(r'[A-Z0-9_-]{1,64}', code.strip().upper())
            or (access.get('mode', 'pages') == 'pages' and code.strip().upper() != policy['ads_code'])):
        raise PermissionDenied('Mã Ads không khớp cấu hình page.', code='page_ads_mismatch')


def permits_policy(policy):
    from .models import WebcakeApiConfiguration
    if WebcakeApiConfiguration.objects.filter(scope='team',deleted_at=None,anchor__enabled=True,
            anchor__organization_id=policy.get('organization_id'),anchor__team_uuid=policy.get('team_uuid'),
            anchor__policy__team_receiver=True).exists():
        return True
    if not configured():
        return True
    access = load()
    binding = policy.get('report_binding', {})
    page = access['pages'].get(str(binding.get('page_id')), {})
    if access.get('mode') == 'team':
        return (access['enabled'] and str(policy.get('team_uuid')) == access['team_uuid']
                and str(binding.get('employee_uuid', '')) != ''
                and bool(re.fullmatch(r'[A-Z0-9_-]{1,64}', str(binding.get('employee_code', '')).strip().upper())))
    return (access['enabled'] and page.get('enabled') is True
            and str(policy.get('team_uuid')) == access['team_uuid']
            and str(binding.get('employee_code', '')).strip().upper() == page.get('ads_code'))
