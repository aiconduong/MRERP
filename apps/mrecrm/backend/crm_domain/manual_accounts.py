"""ADR-0113 (user 28/11/2026): the Leader adds the Team's Facebook ad accounts by ID, like the Sheet list.

CPQC drifted from the Sheet because CRM only followed what the token listed (8 EDU accounts went silent on 18/11).
Each ID is read once through the Facebook reader (name, currency, timezone). A readable account joins the Team's
source (or comes back if CRM had switched it off), joins the month's CPQC rule (ADR-0097), and its costs since the 1st
of the month are read again for those accounts only. An unreadable one is reported, never stored. CEO or the Team's
Leader only; the token never reaches CRM.
"""
import re
import time
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .campaigns import CampaignView, allowed_team
from .models import Audit, CampaignAccount, CampaignCollection, CampaignCollectionItem, CampaignConnection, CampaignCoverage
from .reader_client import MESSAGES, MetaClient, MetaError

MAX_IDS = 20
ID = re.compile(r'(?:act_)?(\d{10,20})', re.I)
PERMISSION = {'permission', 'account_permission'}


def parse(text):
    """Pasted lines (one ID per line; commas/spaces/tabs too) -> ordered unique raw entries."""
    raw = [p.strip() for p in re.split(r'[\s,;]+', str(text or '')) if p.strip()]
    seen, out = set(), []
    for p in raw:
        if p.lower() not in seen:
            seen.add(p.lower())
            out.append(p)
    return out


def _manager(ctx, team):
    from .campaign_source import _manager as manager
    return manager(ctx, team)


def _rate_missing(team, currency):
    from .sales_amount import rate_config
    if currency == 'VND':
        return False
    return currency not in (rate_config(team, timezone.localdate().strftime('%Y-%m')).get('rates') or {})


def read(connection, account_id, slot=None):
    """Account metadata through the reader, or the reader's error code. `slot`: the token to read with (Token 1)."""
    source, revision = (slot.source, slot.revision) if slot is not None else (connection.source_id, connection.source_revision)
    client = MetaClient(deadline=time.monotonic() + 60, source=source, expected_revision=revision)
    try:
        data = client.call('account', {'account': account_id}).get('data') or {}
    except MetaError as error:
        return None, error.code
    name, currency, zone = data.get('name'), data.get('currency'), data.get('timezone_name')
    if (data.get('id') != account_id or not isinstance(name, str) or not 0 < len(name) <= 255
            or not isinstance(currency, str) or not re.fullmatch(r'[A-Z]{3}', currency) or not isinstance(zone, str)):
        return None, 'invalid_data'
    try:
        ZoneInfo(zone)
    except Exception:
        return None, 'invalid_data'
    return {'name': name, 'currency': currency, 'timezone': zone}, None


def read_any(connection, account_id):
    """ADR-0124: try each token of the Team, those whose last listing has the account first.
    Returns (metadata, error, slot): the first token that reads it, else Token 1's error."""
    from .facebook_tokens import slots
    team = slots(connection)
    team.sort(key=lambda s: account_id not in (s.listed or ()))
    errors = []
    for slot in team:
        meta, error = read(connection, account_id, slot)
        if not error:
            return meta, None, slot
        errors.append(error)
    return None, next((e for e in errors if e not in PERMISSION), errors[0]), None


def backfill(connection, accounts, actor):
    """Read this month's costs again for the new accounts only (the 'Đồng bộ Facebook' collection, narrowed)."""
    from .campaign_collection import OPEN, dispatch
    if not accounts:
        return None, ''
    if CampaignCollection.objects.filter(connection=connection, status__in=OPEN).exists():
        return None, 'Nguồn đang có đợt đọc khác; chi phí tài khoản mới vào ở lượt CPQC tới.'
    today = timezone.localdate()
    start = today.replace(day=1)
    batch = CampaignCollection.objects.create(connection=connection, actor_uuid=actor, revision=connection.revision,
                                              source_revision=connection.source_revision, date_from=start, date_to=today)
    for account in accounts:
        end = min(today, timezone.now().astimezone(ZoneInfo(account.timezone)).date())
        CampaignCollectionItem.objects.create(collection=batch, account=account, date_to=max(end, start))
    transaction.on_commit(lambda: dispatch(batch.pk))
    return batch, ''


def result(entry, state, account_id='', meta=None, message='', shared=()):
    return {'input': entry, 'account_id': account_id, 'state': state, 'name': (meta or {}).get('name', ''),
            'currency': (meta or {}).get('currency', ''), 'timezone': (meta or {}).get('timezone', ''),
            'message': message, 'shared_with': sorted(shared)}


class ManualAccountsView(CampaignView):
    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        if set(request.data) - {'team', 'ids'}:
            raise ValidationError('Trường yêu cầu không hợp lệ.')
        team = allowed_team(request.auth, request.data.get('team'))
        if not _manager(request.auth, team):
            raise PermissionDenied('Chỉ CEO hoặc Leader của Team thêm tài khoản quảng cáo.')
        entries = parse(request.data.get('ids'))
        if not entries:
            raise ValidationError('Dán ít nhất một ID tài khoản.')
        if len(entries) > MAX_IDS:
            raise ValidationError(f'Mỗi lần tối đa {MAX_IDS} ID.')
        connection = CampaignConnection.objects.filter(team_uuid=team).first()
        if connection is None or not connection.source_revision:
            raise ValidationError('Team chưa có token Facebook. Thêm token trước.')
        names = {t['uuid']: t.get('name') or t.get('code') for t in request.auth['teams']}
        out, readable = [], {}
        for entry in entries:
            match = ID.fullmatch(entry)
            if not match:
                out.append(result(entry, 'invalid', message='ID là "act_" + dãy số, hoặc chỉ dãy số.'))
                continue
            account_id = 'act_' + match[1]
            current = CampaignAccount.objects.filter(connection=connection, account_id=account_id).first()
            if current and current.available:
                out.append(result(entry, 'exists', account_id, {'name': current.name, 'currency': current.currency, 'timezone': current.timezone}))
                continue
            meta, error, slot = read_any(connection, account_id)  # network calls: outside every lock
            if error:
                state = 'permission' if error in PERMISSION else 'error'
                message = ('Trong BM: Người dùng hệ thống → tài khoản đọc của CRM → Thêm tài sản → chọn tài khoản này, quyền "Xem hiệu quả". Rồi bấm thêm lại.'
                           if state == 'permission' else MESSAGES.get(error, 'Chưa đọc được tài khoản này.'))
                out.append(result(entry, state, account_id, message=message))
                continue
            readable[account_id] = (entry, meta, slot)
            out.append(None)  # filled after the write
        changed = []
        with transaction.atomic():
            from .source_accounts import _lock
            connection = _lock(connection.pk)
            existing = {a.account_id: a for a in CampaignAccount.objects.select_for_update().filter(connection=connection, account_id__in=list(readable))}
            alive = set(connection.tokens.values_list('pk', flat=True))
            for account_id, (entry, meta, reader) in readable.items():
                slot = next(i for i, r in enumerate(out) if r is None)
                if reader is not None and reader.token is not None and reader.token.pk not in alive:
                    out[slot] = result(entry, 'error', account_id, meta, 'Token vừa được đổi hoặc xóa. Bấm thêm lại.')
                    continue
                shared = [names.get(str(t), 'Team khác') for t in CampaignAccount.objects.filter(account_id=account_id, available=True)
                          .exclude(connection=connection).values_list('connection__team_uuid', flat=True)]
                current = existing.get(account_id)
                if current is None:
                    account = CampaignAccount.objects.create(connection=connection, account_id=account_id, available=True,
                                                             token=reader.token if reader else None, **meta)
                    state = 'added'
                elif current.available:
                    out[slot] = result(entry, 'exists', account_id, meta)
                    continue
                elif (current.currency, current.timezone) != (meta['currency'], meta['timezone']) and CampaignCoverage.objects.filter(account=current).exists():
                    # Same rule as the token mirror: published days were converted with the old currency/timezone.
                    out[slot] = result(entry, 'error', account_id, meta, 'Tài khoản đã đổi tiền tệ hoặc múi giờ so với số đã chốt; cần CEO xử lý.')
                    continue
                else:
                    CampaignAccount.objects.filter(pk=current.pk).update(available=True, token=reader.token if reader else None, **meta)
                    account, state = current, 'reactivated'
                changed.append(account)
                message = (f'Chưa có tỷ giá {meta["currency"]} tháng này: chưa tính vào CPQC tới khi CEO/Kế toán nhập.'
                           if _rate_missing(team, meta['currency']) else '')
                out[slot] = result(entry, state, account_id, meta, message, shared)
            backfill_note = ''
            if changed:
                Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='campaign.source_accounts_manual', kind='campaign',
                                     object_uuid=connection.pk, before={},
                                     after={'added': [a.account_id for a in changed], 'requested': len(entries)})
                from .cpqc_auto import extend_policy
                extend_policy(connection, request.auth['employee_uuid'])  # ADR-0097
                _, backfill_note = backfill(connection, CampaignAccount.objects.filter(pk__in=[a.pk for a in changed]), request.auth['employee_uuid'])
        return Response({'results': out, 'added': len(changed), 'backfill': backfill_note or ('Đang đọc chi phí từ đầu tháng cho tài khoản mới.' if changed else '')})
