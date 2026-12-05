"""ADR-0119 (user 01/12/2026): orders in the company Sheet that the CRM never received are added by themselves.

"các đơn đã nằm trong sheet nhưng CRM không nhận được (lỗi, bị từ chối, chưa gắn webhook) đều phải được cộng tự
động doanh số và ghi nhận đơn cho nhân sự đó". Webcake stays the main source (webhook, "Tự đọc đơn"); the Sheet only
fills what Webcake did not deliver.

- The Leader pastes the Sheet link (one tab per month). The CRM reads it read-only through the Google reader with the
  service account the Sheet was shared with (spreadsheets.readonly, GET only).
- A Sheet row is the same order as a CRM receipt when the phone matches and the order time is within 2 minutes
  (Sheet time = Webcake inserted_at to the second, checked on prod 01/12).
- A row the CRM does not have, older than 30 minutes, goes through the very path a Webcake history order takes
  (webcake_history.import_one): Ads code -> person, price from the chosen option, duplicate rules, review rules.
  Nothing new is decided here, and a held or unknown code stays exactly as it would for a Webcake order.
- A Webcake order that arrives later for the same phone and minute is never counted again (webcake_history.classify).
This is a deliberate exception to "never manufacture transactional orders" (sheet_history.py): the row is the order
Webcake made, read from the company's own export of it.
"""
import hashlib
import re
import uuid
from datetime import datetime, timedelta
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema

from .models import Audit, GoogleAdsConnection, WebcakeEmployeeConnection, WebcakeHistoryRun, WebcakeSheetSource, WebcakeWebhookInbox

ZONE = ZoneInfo('Asia/Ho_Chi_Minh')
EVERY = timedelta(minutes=10)
SETTLE = timedelta(minutes=30)
NEAR = timedelta(minutes=2)
LINK = re.compile(r'https://docs\.google\.com/spreadsheets/d/([A-Za-z0-9_-]{20,100})(?:[/?#]\S*)?')
GID = re.compile(r'[#?&]gid=(\d{1,12})')
TIME = re.compile(r'\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}')
CODE = re.compile(r'[A-Z0-9_ĐÂĂÊÔƠƯ]{2,20}')
# Columns of the EDU data Sheet ("12.MR_DATA SP WIN PHIL T12.2026 EDU", seen 01/12/2026).
AT, NAME, PHONE, ADDRESS, PROVINCE, CITY, BARANGAY, CC, OPTION, PRODUCT, ADS, PHONE2, URL = range(13)
LIMIT = 200  # orders added per Sheet per round
ERRORS = {
    'no_google_key': 'Chưa có khóa Google (service account) để đọc Sheet.',
    'sheet_permission': 'Chưa đọc được Sheet: chia sẻ Sheet quyền Người xem cho email service account.',
    # 02/12/2026: Google answers 403 SERVICE_DISABLED when the key's Cloud project has the Sheets API off; it was
    # shown as a sharing problem although the Sheet was shared.
    'sheet_api_disabled': 'Google Sheets API chưa bật trong Google Cloud project của khóa: vào Google Cloud → API → Google Sheets API → Enable, rồi lưu lại.',
    'sheet_not_found': 'Không tìm thấy Sheet hoặc trang tính này.',
    'sheet_layout': 'Sheet không đúng mẫu cột (A giờ, B tên, C SĐT, I lựa chọn, J sản phẩm, K mã Ads, M link).',
    'no_team_key': 'Team chưa có kết nối Webcake (khóa Team).',
    'no_actor': 'Team chưa có người chạy tự động cho Webcake.',
    'network': 'Chưa kết nối được bộ đọc Google, CRM sẽ đọc lại sau.',
    # ADR-0125: the blacklist tab.
    'blacklist_layout': 'Tab danh sách đen không có số điện thoại ở cột A.',
    'blacklist_guard': 'Tab danh sách đen trống hoặc mất quá nửa số so với lần đọc trước; CRM giữ danh sách cũ. Kiểm tra lại Sheet.',
}


KINDS = {'orders': 'Đơn hàng', 'costs': 'Chi phí', 'blacklist': 'Danh sách đen'}  # ADR-0125


def namespace(team):
    """The CRM organization the Team's webhook orders are recorded under (dedup key). Moved from webcake_sweep."""
    orgs = set(WebcakeEmployeeConnection.objects.filter(team_uuid=team, enabled=True)
               .values_list('organization_id', flat=True))
    if len(orgs) == 1:
        return next(iter(orgs))
    receivers = set(WebcakeEmployeeConnection.objects.filter(team_uuid=team, enabled=True, employee_uuid__isnull=True)
                    .values_list('organization_id', flat=True))
    return next(iter(receivers)) if len(receivers) == 1 else None


def parse_link(text):
    text = str(text or '').strip()
    m = LINK.fullmatch(text)
    if not m:
        raise ValidationError('Link Sheet không hợp lệ. Dán link dạng https://docs.google.com/spreadsheets/d/…')
    g = GID.search(text)
    return m.group(1), g.group(1) if g else '0'


def google_source(team):
    """The Team's own Google key; a Team without one reads with the company's other key (same service account)."""
    own = GoogleAdsConnection.objects.filter(team_uuid=team).exclude(source_id='').first()
    other = GoogleAdsConnection.objects.exclude(source_id='').order_by('updated_at').first()
    row = own or other
    return (row.source_id, row.identity) if row else (None, '')


def read_sheet(team, spreadsheet, gid):
    from .google_ads import ReaderError, read
    source, _ = google_source(team)
    if not source:
        raise ValidationError({'code': 'no_google_key', 'detail': ERRORS['no_google_key']})
    try:
        return read(source, 'sheet', id=spreadsheet, gid=gid)
    except ReaderError as e:
        code = e.code if e.code in ERRORS else 'network'
        raise ValidationError({'code': code, 'detail': ERRORS[code]}) from None


def cell(row, i):
    return str(row[i]).strip() if i < len(row) and row[i] is not None else ''


def order_rows(rows):
    """Data rows only (a header or blank row is skipped). Raises sheet_layout when the Sheet is not this template."""
    data = [r for r in rows if isinstance(r, list) and TIME.fullmatch(cell(r, AT))]
    if not data:
        raise ValidationError({'code': 'sheet_layout', 'detail': ERRORS['sheet_layout']})
    shaped = sum(1 for r in data if re.search(r'\d{7}', cell(r, PHONE)) and CODE.fullmatch(cell(r, ADS).upper()))
    if shaped * 2 < len(data):
        raise ValidationError({'code': 'sheet_layout', 'detail': ERRORS['sheet_layout']})
    return data


def when(value):
    return datetime.strptime(value, '%Y-%m-%d %H:%M:%S').replace(tzinfo=ZONE)


def created_of(payload):
    value = parse_datetime(str(payload.get('inserted_at') or ''))
    if value is None:
        return None
    return value if timezone.is_aware(value) else value.replace(tzinfo=ZONE)


def twin(team, payload, sheet_only=False):
    """A CRM receipt of the same order: same phone, order time within 2 minutes."""
    from .webcake_blacklist import normalize_phone
    from .webcake_customer import customer_data
    try:
        phone = normalize_phone(customer_data(payload)['phone_number'])
    except (ValueError, TypeError):
        return False
    created = created_of(payload)
    if created is None:
        return False
    rows = WebcakeWebhookInbox.objects.filter(Q(team_uuid=team) | Q(team_uuid__isnull=True), normalized_phone=phone)
    if sheet_only:
        rows = rows.filter(last_trace_id__startswith='sheet-')
    for other in rows.values_list('payload', flat=True)[:500]:
        at = created_of(other or {})
        if at is not None and abs(at - created) <= NEAR:
            return True
    return False


def currency_of(team, option):
    from .currencies import FOREIGN
    found = [c for c in FOREIGN if re.search(r'\b' + c + r'\b', option.upper())]
    if len(found) == 1:
        return found[0]
    recent = (WebcakeWebhookInbox.objects.filter(team_uuid=team, state='accepted')
              .order_by('-received_at').values_list('payload__currency', flat=True)[:50])
    seen = [c for c in recent if c]
    return max(set(seen), key=seen.count) if seen else ''


def build(src, row, currency):
    """A Sheet row in the shape webcake_history.sanitized() gives a Webcake order."""
    created = when(cell(row, AT))
    url = cell(row, URL)
    parts = urlsplit(url) if url.startswith('https://') else None
    base = f'https://{parts.hostname}{parts.path}' if parts and parts.hostname else ''
    digits = re.sub(r'\D', '', cell(row, PHONE))
    key = hashlib.sha256('|'.join([src.spreadsheet_id, src.gid, cell(row, AT), digits, cell(row, OPTION)]).encode()).hexdigest()
    address = ', '.join(x for x in (cell(row, ADDRESS), cell(row, BARANGAY), cell(row, CITY), cell(row, PROVINCE)) if x)
    radio = {'radio_input_1': cell(row, OPTION), 'ads': cell(row, ADS).upper(), 'product_name': cell(row, PRODUCT)}
    details = {'fields': {'radio': {k: v for k, v in radio.items() if v}}, 'full_name': cell(row, NAME),
               'phone_number': cell(row, PHONE), 'address': address, 'location': url if base else '',
               'currency': currency, 'status': 0, 'is_draft': False, 'total_price': '', 'shipping_fee': '',
               'updated_at': created.isoformat(),
               'company_sheet': {'spreadsheet_id': src.spreadsheet_id, 'gid': src.gid, 'title': src.title}}
    page = str(uuid.uuid5(uuid.NAMESPACE_URL, 'mrecrm-sheet:' + base.lower())) if base else str(uuid.uuid5(uuid.NAMESPACE_URL, 'mrecrm-sheet:none'))
    name = ('Sheet · ' + (parts.hostname + parts.path if base else 'không có link'))[:200]
    return dict(source_id=str(uuid.uuid5(uuid.NAMESPACE_URL, 'mrecrm-sheet-order:' + key)), page_id=page, display_id='sheet-' + key[:12], page_name=name,
                created=created.isoformat(), amount=None, known_test=False, details=details)


def backfill(src, now=None):
    """One read of one Sheet. Returns how many orders were added (sent to the normal processing)."""
    from .webcake_history import context, import_one, payload
    from .webcake_reconcile import team_actor
    now = now or timezone.now()
    team = str(src.team_uuid)
    ns, actor = namespace(team), team_actor(team) or str(src.created_by)
    if not ns:
        raise ValidationError({'code': 'no_team_key', 'detail': ERRORS['no_team_key']})
    result = read_sheet(team, src.spreadsheet_id, src.gid)
    from .sheet_health import remember_rows
    remember_rows(src, result, now)  # ADR-0126: the Sheet tab compares with this read
    rows = order_rows(result.get('rows') or [])
    start = (now.astimezone(ZONE) - timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    until = now - SETTLE
    run = WebcakeHistoryRun.objects.create(team_uuid=team, actor_uuid=actor, organization_id=ns, date_from=start.date(),
                                           until=until, state='sheet', credential_revision='sheet:' + src.pk.hex,
                                           page_counts={})
    ctx = context(run)
    added, outcome = 0, {}
    for row in rows:
        try:
            at = when(cell(row, AT))
        except ValueError:
            continue
        if not start <= at <= until:
            continue
        currency = currency_of(team, cell(row, OPTION))
        item = build(src, row, currency)
        if twin(team, payload(item)):
            outcome['in_crm'] = outcome.get('in_crm', 0) + 1
            continue
        if added >= LIMIT:
            break
        r = import_one(run, item, ctx, {'test_source_ids': [], 'test_page_ids': []},
                       trace='sheet-', transport='company_sheet')
        outcome[r['reason']] = outcome.get(r['reason'], 0) + 1
        if r['reason'] in {'imported', 'existing_pending'}:  # a receipt was created (same Sheet row is a twin next round)
            added += 1
    run.results = [{'reason': k, 'count': v} for k, v in sorted(outcome.items())]
    run.save(update_fields=['results', 'updated_at'])
    today = now.astimezone(ZONE).date()
    src.added_today = (src.added_today if src.added_on == today else 0) + added
    src.added_on, src.title = today, str(result.get('title') or src.title)[:200]
    src.rows_seen, src.last_ok_at, src.last_error = len(rows), now, ''
    Audit.objects.create(actor_uuid=actor, action='sheet_backfill.read', kind='webcake_history', object_uuid=src.pk,
                         after={'team_uuid': team, 'run': str(run.pk), 'added': added, 'outcome': outcome})
    return added


# ---------------- ADR-0125: the Team's phone blacklist tab ----------------

NUMBER = re.compile(r'[+0-9\s().-]+')


def blacklist_keys(rows):
    """Match keys of column A. A cell shown in scientific form (9.27E+09) or holding text is not a number and is
    skipped; nothing is guessed."""
    from .webcake_blacklist import team_key
    keys = set()
    for row in rows:
        value = cell(row, 0)
        if not value or not NUMBER.fullmatch(value):
            continue
        digits = re.sub(r'\D', '', value)
        if 7 <= len(digits) <= 15:
            keys.add(team_key(digits))
    return keys


def sync_blacklist(src, now=None, rows=None):
    """Mirror one Team's blacklist tab: add new numbers, unblock removed ones (orders already excluded stay excluded).
    A tab that comes back empty or with less than half of the last list keeps the old list (guard against an
    accidental clear). Only counts are audited, never numbers."""
    from .models import TeamPhoneBlock
    now = now or timezone.now()
    team = str(src.team_uuid)
    if rows is None:
        result = read_sheet(team, src.spreadsheet_id, src.gid)
        rows = result.get('rows') or []
        src.title = str(result.get('title') or src.title)[:200]
    keys = blacklist_keys(rows)
    current = set(TeamPhoneBlock.objects.filter(team_uuid=team).values_list('key', flat=True))
    if not keys or (current and len(keys) * 2 < len(current)):
        src.last_error = 'blacklist_guard'
        Audit.objects.create(actor_uuid=src.created_by, action='team_blacklist.guarded', kind='webcake', object_uuid=src.pk,
                             after={'team_uuid': team, 'read': len(keys), 'kept': len(current)})
        return 0
    added, removed = keys - current, current - keys
    with transaction.atomic():
        TeamPhoneBlock.objects.bulk_create([TeamPhoneBlock(team_uuid=team, key=k, source=src) for k in added], ignore_conflicts=True)
        if removed:
            TeamPhoneBlock.objects.filter(team_uuid=team, key__in=removed).delete()
    src.rows_seen, src.last_ok_at, src.last_error = len(keys), now, ''
    Audit.objects.create(actor_uuid=src.created_by, action='team_blacklist.synced', kind='webcake', object_uuid=src.pk,
                         after={'team_uuid': team, 'added': len(added), 'removed': len(removed), 'total': len(keys)})
    return len(added)


def auto_blacklist(now=None):
    """Scheduler step (history worker): each enabled blacklist tab once every 10 minutes. True when it read one."""
    now = now or timezone.now()
    src = (WebcakeSheetSource.objects.filter(enabled=True, kind='blacklist')
           .filter(Q(last_read_at__isnull=True) | Q(last_read_at__lte=now - EVERY)).order_by('last_read_at').first())
    if not src:
        return False
    src.last_read_at = now
    src.save(update_fields=['last_read_at'])
    try:
        sync_blacklist(src, now)
    except ValidationError as e:
        detail = e.detail if isinstance(e.detail, dict) else {}
        src.last_error = str(detail.get('code', 'network'))[:40]
    except Exception:  # noqa: BLE001 - one Sheet never stops Webcake order processing; the old list stays
        src.last_error = 'network'
    src.save()
    return True


def auto_backfill(now=None):
    """Scheduler step (history worker): each enabled Sheet once every 10 minutes. True when it read one."""
    now = now or timezone.now()
    src = (WebcakeSheetSource.objects.filter(enabled=True, kind='orders')  # a cost Sheet is only compared
           .filter(Q(last_read_at__isnull=True) | Q(last_read_at__lte=now - EVERY)).order_by('last_read_at').first())
    if not src:
        return False
    src.last_read_at = now
    src.save(update_fields=['last_read_at'])
    try:
        backfill(src, now)
    except ValidationError as e:
        detail = e.detail if isinstance(e.detail, dict) else {}
        src.last_error = str(detail.get('code', 'network'))[:40]
    except Exception:  # noqa: BLE001 - one Sheet never stops Webcake order processing
        src.last_error = 'network'
    src.save()
    return True


# ---------------- API (Cấu hình kết nối → Cấu hình chung) ----------------

def payload_of(team):
    _, email = google_source(team)
    rows = WebcakeSheetSource.objects.filter(team_uuid=team).order_by('-created_at')
    today = timezone.now().astimezone(ZONE).date()
    return {'service_account': email, 'sources': [
        {'uuid': str(s.pk), 'kind': s.kind, 'kind_label': KINDS.get(s.kind, s.kind), 'spreadsheet_id': s.spreadsheet_id, 'gid': s.gid, 'title': s.title, 'enabled': s.enabled,
         'last_ok_at': s.last_ok_at, 'last_error': s.last_error, 'error': ERRORS.get(s.last_error, '') if s.last_error else '',
         'rows_seen': s.rows_seen, 'added_today': s.added_today if s.added_on == today else 0,
         'link': f'https://docs.google.com/spreadsheets/d/{s.spreadsheet_id}/edit#gid={s.gid}'} for s in rows]}


class SheetInput(serializers.Serializer):
    team = serializers.UUIDField()
    link = serializers.CharField(max_length=500)
    kind = serializers.ChoiceField(choices=list(KINDS), default='orders')


class SheetSourcesView(APIView):
    @extend_schema(parameters=[OpenApiParameter('team', OpenApiTypes.UUID, required=True)], responses=OpenApiTypes.OBJECT)
    def get(self, request):
        from .webcake_manage import require_connections
        from .webcake_teams import require_team
        require_connections(request.auth)
        team = request.query_params.get('team')
        require_team(request.auth, team, True)
        return Response(payload_of(team), headers={'Cache-Control': 'no-store'})

    @extend_schema(request=SheetInput, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        from .webcake_manage import require_connections
        from .webcake_teams import require_team
        require_connections(request.auth)
        s = SheetInput(data=request.data)
        s.is_valid(raise_exception=True)
        team = str(s.validated_data['team'])
        require_team(request.auth, team, True)
        spreadsheet, gid = parse_link(s.validated_data['link'])
        kind = s.validated_data['kind']
        result = read_sheet(team, spreadsheet, gid)  # proves the share (and, for orders, the template) before saving
        rows = order_rows(result.get('rows') or []) if kind == 'orders' else [r for r in (result.get('rows') or []) if any(str(c).strip() for c in r)]
        if kind == 'blacklist' and not blacklist_keys(rows):
            raise ValidationError({'code': 'blacklist_layout', 'detail': ERRORS['blacklist_layout'] + ' Cần cột A là số điện thoại.'})
        src, created = WebcakeSheetSource.objects.get_or_create(
            team_uuid=team, spreadsheet_id=spreadsheet, gid=gid,
            defaults={'created_by': request.auth['employee_uuid'], 'title': str(result.get('title') or '')[:200], 'kind': kind})
        src.enabled, src.last_error, src.rows_seen, src.kind = True, '', len(rows), kind
        if kind == 'costs':
            src.last_ok_at = timezone.now()  # read once to prove access; compared later, never added to CPQC
        src.title = str(result.get('title') or src.title)[:200]
        src.save()
        if kind == 'blacklist':
            # ADR-0125: one list per Team; a new month's tab replaces the old one and is read at once.
            WebcakeSheetSource.objects.filter(team_uuid=team, kind='blacklist', enabled=True).exclude(pk=src.pk).update(enabled=False)
            src.last_read_at = timezone.now()
            sync_blacklist(src, rows=result.get('rows') or [])
            src.save()
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='sheet_backfill.source_saved',
                             kind='webcake', object_uuid=src.pk,
                             after={'team_uuid': team, 'spreadsheet_id': spreadsheet, 'gid': gid, 'kind': kind, 'created': created})
        return Response(payload_of(team), status=201 if created else 200, headers={'Cache-Control': 'no-store'})


class SheetSourceView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def delete(self, request, uuid):
        from .webcake_manage import require_connections
        from .webcake_teams import require_team
        require_connections(request.auth)
        src = WebcakeSheetSource.objects.filter(pk=uuid).first()
        if not src:
            raise ValidationError('Không tìm thấy Sheet.')
        team = str(src.team_uuid)
        require_team(request.auth, team, True)
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='sheet_backfill.source_removed',
                             kind='webcake', object_uuid=src.pk, before={'spreadsheet_id': src.spreadsheet_id, 'gid': src.gid})
        src.delete()  # orders already added stay; they are ordinary receipts now
        return Response(payload_of(team), headers={'Cache-Control': 'no-store'})
