"""ADR-0091: Google Ads through each Team's MCC — key configuration, accounts and a cost preview.

The key never reaches CRM: the browser encrypts it for google-ads-reader and CRM only forwards the
envelope. Phase 1 is a preview: nothing here feeds CPQC, reports or rankings.
"""
import json
import re
import secrets
import ssl
from datetime import date, datetime, timezone as dt_timezone
from decimal import Decimal
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPSHandler, ProxyHandler, Request, build_opener

from django.db import transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import APIException, NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .campaign_source import _manager
from .campaigns import allowed_team
from .models import Audit, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsMcc, GoogleAdsSync, WriteLock
from .reader_client import NoRedirect
from .webcake_manage import require_connections

SOURCE = re.compile(r'gteam-[a-f0-9]{12}')
CUSTOMER = re.compile(r'\d{10}')
CLIENT_DIR = Path('/run/google-reader-client')
MESSAGES = {
    'not_configured': 'Team chưa có khóa Google Ads.',
    'token': 'Khóa service account không đăng nhập được Google. Kiểm tra lại file JSON.',
    'permission': ('File JSON hợp lệ nhưng email service account chưa được thêm vào MCC này. Kiểm tra lại mã MCC, '
                   'rồi thêm email vào Google Ads → Quản trị → Quyền truy cập và bảo mật với vai trò Chỉ đọc.'),
    'not_read_only': 'Service account phải có vai trò Chỉ đọc trên MCC. Đổi vai trò trong Google Ads rồi thử lại.',
    'not_approved': 'Google Cloud project chưa được cấp quyền đọc tài khoản thật (cần mức Explorer trở lên).',
    'rate_limit': 'Google đang giới hạn số lần gọi. Thử lại sau ít phút.',
    'revision': 'Khóa vừa thay đổi. Tải lại trang rồi thử lại.',
    'invalid_data': 'Mã MCC hoặc file JSON không hợp lệ.',
    'network': 'Chưa kết nối được bộ đọc Google.',
    'sheet_permission': 'Chưa đọc được Sheet: chia sẻ Sheet quyền Người xem cho email service account.',
    'sheet_api_disabled': 'Google Sheets API chưa bật trong Google Cloud project của khóa.',
    'sheet_not_found': 'Không tìm thấy Sheet hoặc trang tính này.',
}


class ReaderError(APIException):
    status_code = 409

    def __init__(self, code):
        self.code = code if code in MESSAGES else 'network'
        super().__init__({'detail': MESSAGES[self.code], 'code': self.code})


def _open(url, data=None):
    tls = ssl.create_default_context(cafile=str(CLIENT_DIR / 'ca.crt'))
    tls.load_cert_chain(str(CLIENT_DIR / 'client.crt'), str(CLIENT_DIR / 'client.key'))
    request = Request(url, data=data, method='POST' if data is not None else 'GET',
                      headers={'Content-Type': 'application/json'} if data is not None else {'Accept': 'application/json'})
    try:
        with build_opener(ProxyHandler({}), HTTPSHandler(context=tls), NoRedirect()).open(request, timeout=60) as response:
            raw = response.read(4 * 1024 * 1024 + 1)
            if len(raw) > 4 * 1024 * 1024:
                raise ReaderError('invalid_data')
            result = json.loads(raw)
    except HTTPError as error:
        try:
            body = json.loads(error.read(2048))
        except Exception:
            body = {}
        raise ReaderError(body.get('code', 'network') if isinstance(body, dict) else 'network') from None
    except (OSError, URLError, ValueError, TypeError):
        raise ReaderError('network') from None
    if not isinstance(result, dict):
        raise ReaderError('invalid_data')
    return result


@sensitive_variables()
def configure(operation, body):
    if operation not in {'status', 'challenge', 'rotate', 'restore', 'remove'}:
        raise ReaderError('invalid_data')
    return _open('https://google-ads-reader:8444/configuration/' + operation, json.dumps(body).encode())


def read(source, operation, **query):
    if not SOURCE.fullmatch(source) or operation not in {'status', 'accounts', 'costs', 'sheet'}:  # sheet: ADR-0119
        raise ReaderError('invalid_data')
    result = _open(f'https://google-ads-reader:8443/v1/{source}/{operation}' + ('?' + urlencode(query) if query else ''))
    if not re.fullmatch(r'[a-f0-9]{64}', str(result.get('revision', ''))):
        raise ReaderError('invalid_data')
    return result


def mirror(connection, rows, mcc=None):
    """Accounts follow each MCC's listing; rows are never deleted (read history keeps its account).

    ADR-0096 (several MCCs): an account already read through another live MCC stays one row on that MCC, so
    its cost is never counted twice; only this MCC's accounts that left its listing become unavailable."""
    if not isinstance(rows, list):
        return
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or not CUSTOMER.fullmatch(str(row.get('customer_id', ''))):
            continue
        seen.add(row['customer_id'])
        values = {'name': str(row.get('name', ''))[:255], 'currency': str(row.get('currency', ''))[:8],
                  'timezone': str(row.get('timezone', ''))[:80], 'manager': row.get('manager') is True,
                  'status': str(row.get('status', ''))[:32], 'available': True}
        account = GoogleAdsAccount.objects.filter(connection=connection, customer_id=row['customer_id']).select_related('mcc').first()
        if account is None:
            GoogleAdsAccount.objects.create(connection=connection, customer_id=row['customer_id'], mcc=mcc, **values)
            continue
        owner = account.mcc
        if mcc is not None and owner is not None and owner.pk != mcc.pk and owner.removed_at is None \
                and owner.state not in DEAD_STATES:
            continue  # read through its other MCC: one row, no double cost
        if mcc is not None:
            account.mcc = mcc
        for key, value in values.items():
            setattr(account, key, value)
        account.save()
    stale = GoogleAdsAccount.objects.filter(connection=connection).exclude(customer_id__in=seen)
    (stale.filter(mcc=mcc) if mcc is not None else stale).update(available=False)


DEAD_STATES = {'permission', 'not_read_only'}


def check_mcc(row):
    """Ask the reader, with the Team's one key, whether this MCC is still read-only and which accounts it has."""
    connection = row.connection
    try:
        read(connection.source_id, 'status', revision=connection.source_revision, mcc=row.mcc_id)
        rows, code = read(connection.source_id, 'accounts', revision=connection.source_revision, mcc=row.mcc_id).get('data'), ''
    except ReaderError as error:
        rows, code = None, error.code
    with transaction.atomic():
        row.state = 'ok' if rows is not None else (code if code in DEAD_STATES else 'error')
        row.checked_at = timezone.now()
        row.save(update_fields=['state', 'checked_at'])
        if rows is not None:
            mirror(connection, rows, row)
        elif row.state in DEAD_STATES:
            row.accounts.update(available=False)
    return code


def mccs_payload(connection):
    if not connection:
        return []
    out = []
    for row in connection.mccs.filter(removed_at__isnull=True).order_by('added_at'):
        last = GoogleAdsSync.objects.filter(account__mcc=row, state='ok').order_by('-finished_at').values_list('finished_at', flat=True).first()
        out.append({'id': str(row.pk), 'mcc': row.mcc_id, 'name': row.name, 'state': row.state,
                    'checked_at': row.checked_at.isoformat() if row.checked_at else None,
                    'accounts': row.accounts.filter(available=True, manager=False).count(),
                    'last_ok_at': last.isoformat() if last else None})
    return out


def scope(request, team_value, write=False):
    require_connections(request.auth)
    team = allowed_team(request.auth, team_value)
    if write and not _manager(request.auth, team):
        raise PermissionDenied('Chỉ CEO hoặc Leader của Team được cấu hình Google Ads.')
    return team


def accounts_payload(connection):
    if not connection:
        return []
    return [{'customer_id': a.customer_id, 'name': a.name, 'currency': a.currency, 'timezone': a.timezone,
             'manager': a.manager, 'status': a.status, 'available': a.available, 'mcc': a.mcc.mcc_id if a.mcc else None}
            for a in connection.accounts.select_related('mcc').order_by('manager', 'name')]


def sync_payload(connection):
    """Last scheduled read of the Team's accounts (ADR-0096): when CRM last got Google costs, and the last error."""
    if not connection:
        return None
    syncs = GoogleAdsSync.objects.filter(account__connection=connection, kind='schedule')
    ok = syncs.filter(state='ok').order_by('-finished_at').first()
    last = syncs.order_by('-finished_at').first()
    return {'last_ok_at': ok.finished_at.isoformat() if ok else None,
            'last_error': last.error_code if last and last.state == 'error' else None,
            'last_error_at': last.finished_at.isoformat() if last and last.state == 'error' else None}


class GoogleConfigurationView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        team = scope(request, request.query_params.get('team'))
        connection = GoogleAdsConnection.objects.filter(team_uuid=team).first()
        can_configure = _manager(request.auth, team)
        configured = bool(connection and connection.source_revision)
        previous = None
        if configured and can_configure:
            try:
                state = configure('status', {'actor': request.auth['employee_uuid'], 'source': connection.source_id})
                kept = state.get('previous') or {}
                if kept.get('configured') and re.fullmatch(r'[a-f0-9]{64}', str(kept.get('revision', ''))):
                    saved = kept.get('saved_at')
                    previous = {'fingerprint': kept['revision'][:8], 'mcc': kept.get('mcc'),
                                'saved_at': datetime.fromtimestamp(saved, dt_timezone.utc).isoformat() if isinstance(saved, int) else None}
            except ReaderError:
                previous = None
        return Response({'configured': configured, 'can_configure': can_configure, 'can_restore': bool(previous),
                         'mcc': connection.mcc_id if configured else None, 'identity': connection.identity if configured else None,
                         'fingerprint': connection.source_revision[:8] if configured else None, 'previous': previous,
                         'accounts': accounts_payload(connection) if configured else [],
                         'sync': sync_payload(connection) if configured else None,
                         'mccs': mccs_payload(connection) if configured else [],
                         },
                        headers={'Cache-Control': 'private, no-store'})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    @sensitive_variables()
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        action = data.get('action')
        shapes = {'challenge': {'team', 'action'}, 'rotate': {'team', 'action', 'envelope', 'source'},
                  'restore': {'team', 'action'}, 'remove': {'team', 'action'}}
        if action not in shapes or set(data) != shapes[action]:
            raise ValidationError('Chỉ nhận yêu cầu cấu hình đã mã hóa.')
        team = scope(request, data.get('team'), write=True)
        actor = request.auth['employee_uuid']
        if action == 'rotate':
            envelope = data['envelope']
            limits = {'nonce': 64, 'key': 1024, 'iv': 24, 'ciphertext': 32000}
            if not isinstance(envelope, dict) or set(envelope) != set(limits) or any(
                    not isinstance(envelope[k], str) or not 1 <= len(envelope[k]) <= n
                    or not re.fullmatch(r'[A-Za-z0-9_+/=-]+', envelope[k]) for k, n in limits.items()):
                raise ValidationError('Yêu cầu mã hóa không hợp lệ.')
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            connection = GoogleAdsConnection.objects.select_for_update().filter(team_uuid=team).first()
            current = connection.source_id if connection else None
            if action == 'challenge':
                source = current or 'gteam-' + secrets.token_hex(6)
                return Response({**configure('challenge', {'actor': actor, 'source': source}), 'actor': actor, 'source': source})
            if action == 'rotate':
                source = data['source']
                if not isinstance(source, str) or not SOURCE.fullmatch(source) or (
                        source != current and GoogleAdsConnection.objects.filter(source_id=source).exists()) or (current and source != current):
                    raise ValidationError('Nguồn không hợp lệ.')
                result = configure('rotate', {'actor': actor, 'source': source, 'envelope': data['envelope']})
                event = 'google_source_saved'
            else:
                if not connection or not connection.source_revision and action != 'remove':
                    raise ValidationError('Team chưa có khóa Google Ads.')
                source = current
                result = configure(action, {'actor': actor, 'source': source})
                event = 'google_source_' + ('restored' if action == 'restore' else 'removed')
            before = {'revision': connection.source_revision[:8], 'mcc': connection.mcc_id} if connection else {}
            connection = connection or GoogleAdsConnection(team_uuid=team, source_id=source)
            configured = result.get('configured') is True and re.fullmatch(r'[a-f0-9]{64}', str(result.get('revision', '')))
            connection.source_revision = result['revision'] if configured else ''
            connection.mcc_id = str(result.get('mcc') or '') if configured else ''
            connection.identity = str(result.get('identity') or '')[:160] if configured else ''
            connection.version += 1 if connection.pk else 0
            connection.save()
            if configured:
                # The MCC sent with the key becomes (or stays) one of the Team's MCC cards.
                primary = GoogleAdsMcc.objects.select_for_update().filter(mcc_id=connection.mcc_id).first()
                if primary is None or primary.removed_at is not None or primary.connection_id == connection.pk:
                    primary = primary or GoogleAdsMcc(mcc_id=connection.mcc_id, connection=connection)
                    primary.connection, primary.removed_at, primary.state, primary.checked_at = connection, None, 'ok', timezone.now()
                    primary.save()
                    mirror(connection, result.get('accounts'), primary)
            else:
                connection.accounts.update(available=False)
            Audit.objects.create(actor_uuid=actor, action=event, kind='google', object_uuid=connection.pk,
                                 before=before, after={'revision': connection.source_revision[:8], 'mcc': connection.mcc_id})
        if configured and action in {'rotate', 'restore'}:
            # A new key keeps the Team's other MCCs: each is checked again with it (no new file needed to add MCCs).
            for row in connection.mccs.filter(removed_at__isnull=True).exclude(mcc_id=connection.mcc_id):
                check_mcc(row)
        return Response({'configured': bool(configured), 'mcc': connection.mcc_id or None, 'identity': connection.identity or None,
                         'fingerprint': connection.source_revision[:8] or None, 'accounts': accounts_payload(connection) if configured else [],
                         'mccs': mccs_payload(connection) if configured else []})


class GoogleSourcesView(APIView):
    """Which visible Teams have a Google source (for the Team list icons)."""
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        require_connections(request.auth)
        teams = {t['uuid'] for t in request.auth.get('teams', [])}
        rows = GoogleAdsConnection.objects.filter(team_uuid__in=teams).exclude(source_revision='')
        return Response({'teams': [{'team': str(c.team_uuid), 'configured': True, 'mcc': c.mcc_id,
                                    'accounts': c.accounts.filter(available=True, manager=False).count()} for c in rows]},
                        headers={'Cache-Control': 'private, no-store'})


class GoogleAccountsRefreshView(APIView):
    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        if set(data) != {'team'}:
            raise ValidationError('Dữ liệu không hợp lệ.')
        team = scope(request, data['team'], write=True)
        connection = GoogleAdsConnection.objects.filter(team_uuid=team).exclude(source_revision='').first()
        if not connection:
            raise ValidationError('Team chưa có khóa Google Ads.')
        rows = connection.mccs.filter(removed_at__isnull=True)
        if rows.exists():
            for row in rows:
                check_mcc(row)
        elif connection.mccs.exists():
            pass  # ADR-0124: every MCC was removed on purpose; read nothing until one is added again
        else:
            result = read(connection.source_id, 'accounts', revision=connection.source_revision)
            with transaction.atomic():
                mirror(connection, result.get('data'))
        return Response({'accounts': accounts_payload(connection), 'mccs': mccs_payload(connection)})


def money(micros):
    return format((Decimal(micros) / Decimal(1_000_000)).quantize(Decimal('0.01')), 'f')


def preview_payload(account, start, end):
    days = GoogleAdsCampaignDay.objects.filter(account=account, date__range=(start, end)).order_by('date')
    campaigns = {}
    for row in days:
        item = campaigns.setdefault(row.campaign_id, {'campaign_id': row.campaign_id, 'name': row.name, 'status': row.status, 'total': 0, 'days': {}})
        item['days'][row.date.isoformat()] = money(row.cost_micros)
        item['total'] += row.cost_micros
        item['name'], item['status'] = row.name, row.status
    rows = sorted(campaigns.values(), key=lambda c: -c['total'])
    for item in rows:
        item['total'] = money(item['total'])
    fetched = days.order_by('-fetched_at').values_list('fetched_at', flat=True).first()
    return {'account': {'customer_id': account.customer_id, 'name': account.name, 'currency': account.currency, 'timezone': account.timezone},
            'from': start.isoformat(), 'to': end.isoformat(), 'fetched_at': fetched.isoformat() if fetched else None,
            'campaigns': rows, 'total': money(sum(d.cost_micros for d in days)), 'counts_in_cpqc': False, 'counts_in_gg_unit': True}


def period(start_value, end_value):
    try:
        start, end = date.fromisoformat(str(start_value)), date.fromisoformat(str(end_value))
    except ValueError:
        raise ValidationError('Chọn kỳ hợp lệ.') from None
    today = timezone.localdate()
    if not 0 <= (end - start).days <= 30 or end > today:
        raise ValidationError('Kỳ đọc thử tối đa 31 ngày và không vượt hôm nay.')
    return start, end


class GoogleMccsView(APIView):
    """ADR-0096 (direction A): add an MCC to the Team's one key. The reader must find the key READ_ONLY on it."""
    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        if not {'team', 'mcc'} <= set(data) <= {'team', 'mcc', 'name'}:
            raise ValidationError('Dữ liệu không hợp lệ.')
        team = scope(request, data['team'], write=True)
        mcc = re.sub(r'[\s-]', '', str(data['mcc']))
        if not CUSTOMER.fullmatch(mcc):
            raise ValidationError('Mã MCC gồm 10 chữ số, ví dụ 123-456-7890.')
        name = ' '.join(str(data.get('name') or '').split())[:80]
        connection = GoogleAdsConnection.objects.filter(team_uuid=team).exclude(source_revision='').first()
        if not connection:
            raise ValidationError('Team chưa có khóa Google Ads. Lưu khóa trước, rồi thêm MCC.')
        taken = GoogleAdsMcc.objects.filter(mcc_id=mcc, removed_at__isnull=True).select_related('connection').first()
        if taken:
            if taken.connection_id == connection.pk:
                raise ValidationError('MCC này đã có trong Team.')
            other = next((t.get('name') for t in request.auth.get('teams', []) if str(t.get('uuid')) == str(taken.connection.team_uuid)), None)
            raise ValidationError(f'MCC này đang gắn cho Team {other}.' if other else 'MCC này đang gắn cho một Team khác.')
        # The reader checks READ_ONLY with the Team's key; on any refusal nothing is added.
        read(connection.source_id, 'status', revision=connection.source_revision, mcc=mcc)
        rows = read(connection.source_id, 'accounts', revision=connection.source_revision, mcc=mcc).get('data')
        with transaction.atomic():
            existing = GoogleAdsMcc.objects.select_for_update().filter(mcc_id=mcc).first()
            if existing and existing.removed_at is None and existing.connection_id != connection.pk:
                raise ValidationError('MCC này đang gắn cho một Team khác.')  # added meanwhile by another Team
            row = existing or GoogleAdsMcc(mcc_id=mcc)
            row.connection, row.name, row.state, row.checked_at, row.removed_at = connection, name, 'ok', timezone.now(), None
            row.save()
            mirror(connection, rows, row)
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='google_mcc_added', kind='google',
                                 object_uuid=connection.pk, before={}, after={'mcc': mcc, 'name': name})
        return Response({'mccs': mccs_payload(connection), 'accounts': accounts_payload(connection)}, status=201)


class GoogleMccView(APIView):
    """Check one MCC again, or remove it (its read costs stay in reports; new reads stop)."""
    def row(self, request, uuid):
        row = GoogleAdsMcc.objects.select_related('connection').filter(pk=uuid, removed_at__isnull=True).first()
        if not row:
            raise NotFound('Không tìm thấy MCC.')
        scope(request, str(row.connection.team_uuid), write=True)
        return row

    @extend_schema(request=None, responses=OpenApiTypes.OBJECT)
    def post(self, request, uuid):
        row = self.row(request, uuid)
        if not row.connection.source_revision:
            raise ValidationError('Team chưa có khóa Google Ads.')
        code = check_mcc(row)
        return Response({'state': row.state, 'error': MESSAGES.get(code) if code else None,
                         'mccs': mccs_payload(row.connection), 'accounts': accounts_payload(row.connection)})

    @extend_schema(request=None, responses=OpenApiTypes.OBJECT)
    def delete(self, request, uuid):
        row = self.row(request, uuid)
        connection = row.connection
        # ADR-0124 (user 02/12/2026: "thêm xóa được bất cứ BM nào, tương tự với MCC"): any MCC can be removed,
        # the last one too; the key stays and the Team reads no Google account until an MCC is added again.
        with transaction.atomic():
            row.removed_at = timezone.now()
            row.save(update_fields=['removed_at'])
            row.accounts.update(available=False)
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='google_mcc_removed', kind='google',
                                 object_uuid=connection.pk, before={'mcc': row.mcc_id, 'name': row.name}, after={})
        return Response({'mccs': mccs_payload(connection), 'accounts': accounts_payload(connection)})


class GooglePreviewView(APIView):
    def account(self, request, team, customer):
        if not CUSTOMER.fullmatch(str(customer or '')):
            raise ValidationError('Chọn tài khoản Google Ads.')
        account = GoogleAdsAccount.objects.filter(connection__team_uuid=team, customer_id=customer, manager=False).select_related('connection').first()
        if not account:
            raise PermissionDenied('Tài khoản không thuộc MCC của Team.')
        return account

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        q = request.query_params
        team = scope(request, q.get('team'))
        start, end = period(q.get('from'), q.get('to'))
        return Response(preview_payload(self.account(request, team, q.get('account')), start, end), headers={'Cache-Control': 'private, no-store'})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        if set(data) != {'team', 'account', 'from', 'to'}:
            raise ValidationError('Dữ liệu không hợp lệ.')
        team = scope(request, data['team'], write=True)  # each read spends the Team's Google quota
        start, end = period(data['from'], data['to'])
        account = self.account(request, team, data['account'])
        if not account.connection.source_revision:
            raise ValidationError('Team chưa có khóa Google Ads.')
        read_costs(account, start, end, 'preview')
        return Response(preview_payload(account, start, end))


def read_costs(account, start, end, kind, record=None):
    """Read one account's campaign costs and replace its days in [start, end] (ADR-0096).

    Every attempt is recorded as a GoogleAdsSync. A failed read deletes nothing: earlier rows stay and
    the days are simply not covered by an `ok` read, so a report shows them as missing, never as zero."""
    connection = account.connection
    started = timezone.now()

    def finish(**values):
        if record is not None:  # a scheduled slot reserved its row before reading
            GoogleAdsSync.objects.filter(pk=record.pk).update(**values)
            record.refresh_from_db()
            return record
        return GoogleAdsSync.objects.create(account=account, kind=kind, date_from=start, date_to=end, started_at=started, **values)
    try:
        through = {'mcc': account.mcc.mcc_id} if account.mcc_id else {}  # ADR-0096: read via the account's own MCC
        result = read(connection.source_id, 'costs', account=account.customer_id, **{'from': start.isoformat(), 'to': end.isoformat()},
                      revision=connection.source_revision, **through)
        rows = result.get('data')
        if not isinstance(rows, list):
            raise ReaderError('invalid_data')
    except ReaderError as error:
        finish(state='error', error_code=error.code, finished_at=timezone.now())
        raise
    now = timezone.now()
    currency = str((result.get('account') or {}).get('currency') or account.currency)[:8]
    kept = [GoogleAdsCampaignDay(
        account=account, campaign_id=str(r['campaign_id'])[:20], name=str(r.get('name', ''))[:255], status=str(r.get('status', ''))[:32],
        date=date.fromisoformat(r['date']), cost_micros=int(r['cost_micros']), currency=currency,
        source_revision=connection.source_revision, fetched_at=now)
        for r in rows if isinstance(r, dict) and start.isoformat() <= str(r.get('date', '')) <= end.isoformat()
        and re.fullmatch(r'\d{1,18}', str(r.get('cost_micros', '')))]
    operations = result.get('operations') if isinstance(result.get('operations'), int) else 0
    with transaction.atomic():
        GoogleAdsCampaignDay.objects.filter(account=account, date__range=(start, end)).delete()
        GoogleAdsCampaignDay.objects.bulk_create(kept)
        return finish(state='ok', error_code='', operations=max(0, operations), rows=len(kept), finished_at=now)
