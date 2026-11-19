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
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .campaign_source import _manager
from .campaigns import allowed_team
from .models import Audit, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsSync, WriteLock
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
    if not SOURCE.fullmatch(source) or operation not in {'status', 'accounts', 'costs'}:
        raise ReaderError('invalid_data')
    result = _open(f'https://google-ads-reader:8443/v1/{source}/{operation}' + ('?' + urlencode(query) if query else ''))
    if not re.fullmatch(r'[a-f0-9]{64}', str(result.get('revision', ''))):
        raise ReaderError('invalid_data')
    return result


def mirror(connection, rows):
    """Accounts follow the MCC listing; rows are never deleted (preview history keeps its account)."""
    if not isinstance(rows, list):
        return
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or not CUSTOMER.fullmatch(str(row.get('customer_id', ''))):
            continue
        seen.add(row['customer_id'])
        GoogleAdsAccount.objects.update_or_create(connection=connection, customer_id=row['customer_id'], defaults={
            'name': str(row.get('name', ''))[:255], 'currency': str(row.get('currency', ''))[:8],
            'timezone': str(row.get('timezone', ''))[:80], 'manager': row.get('manager') is True,
            'status': str(row.get('status', ''))[:32], 'available': True})
    GoogleAdsAccount.objects.filter(connection=connection).exclude(customer_id__in=seen).update(available=False)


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
             'manager': a.manager, 'status': a.status, 'available': a.available}
            for a in connection.accounts.order_by('manager', 'name')]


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
                         'rate': format(connection.rate.normalize(), 'f') if connection else '400'},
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
                mirror(connection, result.get('accounts'))
            else:
                connection.accounts.update(available=False)
            Audit.objects.create(actor_uuid=actor, action=event, kind='google', object_uuid=connection.pk,
                                 before=before, after={'revision': connection.source_revision[:8], 'mcc': connection.mcc_id})
        return Response({'configured': bool(configured), 'mcc': connection.mcc_id or None, 'identity': connection.identity or None,
                         'fingerprint': connection.source_revision[:8] or None, 'accounts': accounts_payload(connection) if configured else []})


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
        result = read(connection.source_id, 'accounts', revision=connection.source_revision)
        with transaction.atomic():
            mirror(connection, result.get('data'))
        return Response({'accounts': accounts_payload(connection)})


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


class GoogleRateView(APIView):
    """ADR-0096: the GG unit's rate of one Team (VND per account currency). CEO or that Team's Leader."""
    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        if set(data) != {'team', 'rate'}:
            raise ValidationError('Dữ liệu không hợp lệ.')
        team = scope(request, data['team'], write=True)
        try:
            rate = Decimal(str(data['rate']).replace(',', '.').strip())
            if not rate.is_finite() or not 0 < rate < Decimal('1e9') or rate.as_tuple().exponent < -6:
                raise ValueError()
        except (ValueError, ArithmeticError):
            raise ValidationError('Tỷ giá phải là số dương.') from None
        with transaction.atomic():
            connection = GoogleAdsConnection.objects.select_for_update().filter(team_uuid=team).first()
            if not connection:
                raise ValidationError('Team chưa có khóa Google Ads.')
            before = format(connection.rate.normalize(), 'f')
            connection.rate = rate
            connection.save(update_fields=['rate', 'updated_at'])
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='google_rate_changed', kind='google',
                                 object_uuid=connection.pk, before={'rate': before}, after={'rate': format(rate.normalize(), 'f')})
        return Response({'rate': format(rate.normalize(), 'f')})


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
        result = read(connection.source_id, 'costs', account=account.customer_id, **{'from': start.isoformat(), 'to': end.isoformat()},
                      revision=connection.source_revision)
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
