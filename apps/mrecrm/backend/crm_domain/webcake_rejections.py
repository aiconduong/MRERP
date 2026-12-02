"""ADR-0105: log of Webcake deliveries the CRM refused, and the "Nhật ký nhận đơn" read API.

Only an order summary is kept (page, order number, order time, size, reason). Never name, phone, address,
order content or key. Refusals come from two places:
- crm-backend itself (bad key 401, other 4xx) via ``record_backend``;
- the webcake-buffer (body over 16,384 bytes) via summary files on a shared volume, read by ``import_buffer``.
"""
import json
import logging
import re
import uuid
from datetime import datetime, time, timedelta, timezone as dt_timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import (WebcakeHistoryRun, WebcakeConnectedPage, WebcakeDeliveryRejection, WebcakeSourceOrder, WebcakeWebhookInbox,
                     WebcakeWorkspace)
from .webcake_setup import WebcakeSetupView

log = logging.getLogger(__name__)
ZONE = ZoneInfo('Asia/Ho_Chi_Minh')
REASONS = {'too_large', 'bad_key', 'invalid_request'}
KEEP_DAYS = 30
SAFE = re.compile(r'[^0-9A-Za-z:._+ T-]')


def _text(value, limit):
    return SAFE.sub('', str(value if value is not None else ''))[:limit]


def summary(data):
    """Order identity from a (possibly partial) Webcake payload. Never customer data."""
    out = {'page_id': None, 'display_id': '', 'placed_at': '', 'organization_id': ''}
    if not isinstance(data, dict):
        return out
    from .webcake_dynamic import page_identity
    page, _ = page_identity(data)
    out['page_id'] = page
    out['display_id'] = _text(data.get('display_id'), 120)
    out['placed_at'] = _text(data.get('inserted_at'), 40)
    out['organization_id'] = _text(data.get('organization_id'), 100)
    # 23/11: who sent it. Field names only for customer fields; values only for non-personal identifiers.
    from .webcake_attribution import ads_code
    code, _ = ads_code(data)
    out['ads_code'] = _text(code, 40)
    from urllib.parse import urlsplit, urlunsplit
    try:
        url = urlsplit(str(data.get('location') or ''))
        out['location'] = urlunsplit((url.scheme, url.netloc, url.path, '', ''))[:500] if url.scheme in ('http', 'https') else ''
    except ValueError:
        out['location'] = ''
    from .webcake_order_attribution import ids
    try:
        found = ids(data)
    except Exception:
        found = {}
    out['ad_id'], out['campaign_id'] = found.get('ad', ''), found.get('campaign', '')
    names = [str(k)[:40] for k in list(data)[:60]]
    inner = data.get('fields')
    if isinstance(inner, dict):
        names += ['fields.' + str(k)[:40] for k in list(inner)[:40]]
    out['fields'] = names
    return out


def key_identity(authorization):
    """Last 4 hex of SHA-256 of the key used (never the key) and the CRM API configuration it belongs to, if any."""
    token = authorization[7:] if str(authorization).startswith('Bearer ') else ''
    if not token:
        return {'key_hint': '', 'key_config': '', 'key_team': None}
    from .webcake_dynamic import key_digest
    from .models import WebcakeApiConfiguration, WebcakeEmployeeConnection
    digest = key_digest(token)
    config = WebcakeApiConfiguration.objects.select_related('anchor').filter(key_digest=digest).first()
    if config:
        state = ' (đã xóa)' if config.deleted_at else ''
        return {'key_hint': digest[-4:], 'key_config': (config.name + state)[:120], 'key_team': config.anchor.team_uuid}
    link = WebcakeEmployeeConnection.objects.filter(key_digest=digest).first()
    if link:
        state = '' if link.enabled else ' (đã tắt)'
        return {'key_hint': digest[-4:], 'key_config': ('Kết nối cá nhân' + state)[:120], 'key_team': link.team_uuid}
    return {'key_hint': digest[-4:], 'key_config': '', 'key_team': None}


def team_for(page_id):
    if not page_id:
        return None
    row = WebcakeConnectedPage.objects.filter(page_id=page_id).select_related('connection').first()
    return row.connection.team_uuid if row else None


RETRY_WINDOW = timedelta(minutes=15)


def record(*, reason, http_status, code='', size=0, data=None, trace_id='', source, seen_at=None, authorization=''):
    """Store one refusal. Webcake resends the same delivery about 12 times; a repeat only bumps the attempt count:
    same page, order and reason, or (when the body carries no order) same key, size and reason within 15 minutes."""
    if reason not in REASONS:
        reason = 'invalid_request'
    info = summary(data)
    key = key_identity(authorization)
    seen = seen_at or timezone.now()
    size = max(0, int(size or 0))
    with transaction.atomic():
        rows = WebcakeDeliveryRejection.objects.select_for_update().filter(reason=reason)
        if info['page_id'] and info['display_id']:
            row = rows.filter(page_id=info['page_id'], display_id=info['display_id']).first()
        else:
            row = (rows.filter(page_id__isnull=True, display_id='', key_hint=key['key_hint'], size=size,
                               last_seen_at__gte=seen - RETRY_WINDOW).order_by('-last_seen_at').first())
        if row:
            row.attempts += 1
            row.last_seen_at = max(row.last_seen_at, seen)
            row.save(update_fields=['attempts', 'last_seen_at'])
            return row
        return WebcakeDeliveryRejection.objects.create(
            reason=reason, http_status=http_status, code=_text(code, 60), size=size,
            page_id=info['page_id'], display_id=info['display_id'], placed_at=info['placed_at'],
            organization_id=info['organization_id'], team_uuid=team_for(info['page_id']) or key['key_team'],
            trace_id=_text(trace_id, 64), source=source, first_seen_at=seen, last_seen_at=seen,
            ads_code=info.get('ads_code', ''), location=info.get('location', ''), ad_id=info.get('ad_id', ''),
            campaign_id=info.get('campaign_id', ''), key_hint=key['key_hint'], key_config=key['key_config'],
            fields=info.get('fields', []))


def record_backend(request, status, code):
    """Called by the receive view for every 4xx answer (except a duplicate, which is 200)."""
    try:
        body = request._request.body if hasattr(request, '_request') else request.body
    except Exception:  # stream already consumed: keep what we know
        body = b''
    try:
        data = json.loads(body) if body else None
    except (ValueError, UnicodeDecodeError):
        data = None
    reason = 'bad_key' if status == 401 else 'invalid_request'
    try:
        record(reason=reason, http_status=status, code=code, size=len(body), data=data,
               trace_id=request.headers.get('X-Request-ID', ''), source='backend',
               authorization=request.headers.get('Authorization', ''))
    except Exception:  # the log must never change the answer Webcake gets
        log.exception('webcake rejection: could not record')


def import_buffer(directory=None):
    """Read summary files the webcake-buffer wrote, store them, delete them. Returns how many were stored."""
    folder = Path(directory or getattr(settings, 'WEBCAKE_BUFFER_REJECTED', ''))
    if not str(folder) or not folder.is_dir():
        return 0
    stored = 0
    for item in sorted(folder.glob('*.json'))[:500]:
        try:
            raw = json.loads(item.read_text(encoding='utf-8'))
            seen = datetime.fromtimestamp(float(raw['received_at']), tz=dt_timezone.utc)
            record(reason=str(raw.get('reason', '')), http_status=int(raw.get('status', 413)), code=str(raw.get('reason', '')),
                   size=int(raw.get('size', 0)), data=raw.get('order') or {}, trace_id=str(raw.get('trace', '')),
                   source='buffer', seen_at=seen)
            stored += 1
        except (OSError, ValueError, KeyError, TypeError):
            log.warning('webcake rejection: unreadable buffer file %s', item.name)
        try:
            item.unlink()
        except OSError:
            pass
    return stored


def purge():
    WebcakeDeliveryRejection.objects.filter(last_seen_at__lt=timezone.now() - timedelta(days=KEEP_DAYS)).delete()


def recovered(rows):
    """(page, order) -> (when, how) for refused orders that are in the CRM now."""
    keys = {(r.page_id, r.display_id) for r in rows if r.page_id and r.display_id}
    if not keys:
        return {}
    found = {}
    pages = {k[0] for k in keys}
    numbers = {k[1] for k in keys}
    for page, number, when, trace in (WebcakeWebhookInbox.objects.filter(page_id__in=pages, display_id__in=numbers)
                                      .values_list('page_id', 'display_id', 'received_at', 'last_trace_id')):
        if (page, number) in keys:
            found[(page, number)] = (when, 'history' if str(trace or '').startswith('history-') else 'webhook')
    for number, details, when in (WebcakeSourceOrder.objects.filter(display_id__in=numbers)
                                  .values_list('display_id', 'details', 'last_seen_at')):
        try:
            page = uuid.UUID(str((details or {}).get('page_id')))
        except (TypeError, ValueError):
            continue
        if (page, number) in keys and (page, number) not in found:
            found[(page, number)] = (when, 'history')
    return found


LATE = timedelta(minutes=30)
MAX_SPAN = 5000


def order_gaps(organizations, start, end, team=None):
    """ADR-0105 (23/11): Webcake numbers every order of a workspace in sequence. A number missing between the
    orders received that day is an order Webcake created but never sent to the CRM.
    25/11: the day's range comes from the Team's own orders only. A Team key can be recorded under another
    Team's workspace ID while its pages number orders in their own workspace (Trend ~91.727 vs EDU ~57.000);
    its numbers must not widen this Team's range. Numbers another Team received inside the range still count."""
    import bisect
    numeric = r'^[0-9]{1,18}$'
    day = WebcakeWebhookInbox.objects.filter(organization_id__in=organizations, received_at__gte=start,
                                             received_at__lt=end, display_id__regex=numeric)
    if team:
        day = day.filter(team_uuid=team)
    day = day.values_list('display_id', flat=True)
    numbers = sorted({int(n) for n in day})
    if len(numbers) < 2 or numbers[-1] - numbers[0] > MAX_SPAN:
        return {'total': len(numbers), 'received': len(numbers), 'gaps': []}
    lo, hi = numbers[0], numbers[-1]
    # 26/11: numbers skipped between the Team's last order before this day and its first order of the day belong to
    # this day (an order at 00:14 was otherwise in no day's range). The previous day's range ends at its own last
    # number, so nothing is counted twice; a far previous number (> MAX_SPAN) never widens the day.
    before = WebcakeWebhookInbox.objects.filter(organization_id__in=organizations, received_at__lt=start,
                                                display_id__regex=numeric)
    if team:
        before = before.filter(team_uuid=team)
    previous = max((int(n) for n in before.filter(received_at__gte=start - timedelta(days=3))
                    .values_list('display_id', flat=True) if int(n) < lo), default=None)
    if previous is not None and hi - previous <= MAX_SPAN:
        lo = previous + 1
    names = [str(n) for n in range(lo - 1, hi + 1)]
    first, pulled = {}, set()
    for number, when, trace in (WebcakeWebhookInbox.objects.filter(organization_id__in=organizations, display_id__in=names)
                                .values_list('display_id', 'received_at', 'last_trace_id')):
        n = int(number)
        first[n] = min(first.get(n, when), when)
        if str(trace or '').startswith('history-'):
            pulled.add(n)
    history = dict(WebcakeSourceOrder.objects.filter(organization_id__in=organizations, display_id__in=names)
                   .values_list('display_id', 'last_seen_at'))
    seen = sorted(first)
    gaps = []
    for n in range(lo, hi + 1):
        i = bisect.bisect_left(seen, n)
        before = first[seen[i - 1]] if i > 0 and seen[i - 1] < n else None
        j = bisect.bisect_right(seen, n)
        after = first[seen[j]] if j < len(seen) else None
        if n in first:
            if after is None or first[n] <= after + LATE:
                continue
            got, how = first[n], 'history' if n in pulled else 'webhook'
        elif str(n) in history:
            got, how = history[str(n)], 'history'
        else:
            got, how = None, None
        gaps.append({'display_id': str(n), 'from': before, 'to': after, 'recovered_at': got, 'recovered_by': how})
    return {'total': hi - lo + 1, 'received': sum(1 for n in range(lo, hi + 1) if n in first), 'gaps': gaps}


def people_by_code(ctx):
    people = {}
    for e in list(ctx.get('performance_employees', ctx.get('employees', []))) + list(ctx.get('former_employees', [])):
        if e.get('code'):
            people.setdefault(' '.join(str(e['code']).upper().split()), e)
    return people


def team_refusals(ctx, team, start, end, people):
    """Refusals of the day that belong to the Team (by page/key, else by the Ads code); unknown ones only for the CEO."""
    rows = []
    scope = WebcakeDeliveryRejection.objects.filter(first_seen_at__gte=start, first_seen_at__lt=end)
    for r in scope.filter(Q(team_uuid=team) | Q(team_uuid__isnull=True)).order_by('first_seen_at'):
        owner = people.get(r.ads_code) if r.ads_code else None
        row_team = str(r.team_uuid) if r.team_uuid else (str(owner['team_uuid']) if owner and owner.get('team_uuid') else None)
        if row_team == str(team) or (row_team is None and ctx.get('role') == 'ceo'):
            rows.append((r, row_team, owner))
    return rows


def day_bounds(value):
    try:
        day = datetime.strptime(value, '%Y-%m-%d').date() if value else timezone.now().astimezone(ZONE).date()
    except ValueError:
        raise ValidationError({'date': 'Ngày không hợp lệ.'})
    start = datetime.combine(day, time.min, tzinfo=ZONE)
    return day, start, start + timedelta(days=1)


class WebcakeRejectionLogView(WebcakeSetupView):
    @extend_schema(parameters=[OpenApiParameter('team', str), OpenApiParameter('date', str)], responses=OpenApiTypes.OBJECT)
    def get(self, request):
        from .webcake_manage import require_connections
        from .webcake_teams import require_team
        ctx = request.auth
        require_connections(ctx)
        if ctx.get('role') not in {'ceo', 'leader'}:
            raise PermissionDenied('Chỉ CEO và Leader của Team xem nhật ký nhận đơn.')
        team = request.query_params.get('team', '')
        require_team(ctx, team)
        day, start, end = day_bounds(request.query_params.get('date'))
        import_buffer()
        purge()
        teams = {str(t['uuid']): t.get('name') or t.get('code') or '' for t in ctx.get('teams', []) + ctx.get('webcake_teams', [])}
        people = people_by_code(ctx)
        rows = team_refusals(ctx, team, start, end, people)
        names = dict(WebcakeConnectedPage.objects.filter(page_id__in={r.page_id for r, _, _ in rows if r.page_id})
                     .values_list('page_id', 'name'))
        back = recovered([r for r, _, _ in rows])
        from .models import CampaignDay, WebcakeAdsIdentity, WebcakeEmployeeConnection
        camps = {}
        for r, _, _ in rows:
            if r.campaign_id and r.campaign_id not in camps:
                camps[r.campaign_id] = (CampaignDay.objects.filter(campaign_id=r.campaign_id).order_by('-date')
                                        .values_list('name', flat=True).first() or '')
            if r.ad_id and ('ad:' + r.ad_id) not in camps:
                hit = WebcakeAdsIdentity.objects.filter(key='ad:' + r.ad_id).values_list('evidence', flat=True).first()
                camps['ad:' + r.ad_id] = hit.get('campaign_name', '') if isinstance(hit, dict) else ''
        organizations = list(WebcakeEmployeeConnection.objects.filter(team_uuid=team)
                             .values_list('organization_id', flat=True).distinct())
        spaces = dict(WebcakeWorkspace.objects.values_list('organization_id', 'name'))
        workspace = next((spaces[o] for o in organizations if o in spaces), '')
        inbox = WebcakeWebhookInbox.objects.filter(team_uuid=team, received_at__gte=start, received_at__lt=end)
        received = inbox.count()
        held = inbox.exclude(state='accepted').count()
        results = []
        for r, row_team, owner in rows:
            got = back.get((r.page_id, r.display_id))
            org = r.organization_id or (organizations[0] if row_team and organizations else '')
            results.append({
                'id': str(r.uuid), 'reason': r.reason, 'status': r.http_status, 'code': r.code, 'size': r.size,
                'page_id': str(r.page_id) if r.page_id else None, 'page_name': names.get(r.page_id, ''),
                'location': r.location, 'display_id': r.display_id, 'placed_at': r.placed_at,
                'seen_at': r.first_seen_at, 'last_seen_at': r.last_seen_at, 'attempts': r.attempts,
                'team_known': row_team is not None, 'team_name': teams.get(row_team, '') if row_team else '',
                'workspace': spaces.get(org, '') if org else '', 'organization_id': org,
                'ads_code': r.ads_code, 'ads_name': (owner or {}).get('name', ''),
                'campaign': camps.get(r.campaign_id, '') or camps.get('ad:' + r.ad_id, ''),
                'campaign_id': r.campaign_id, 'ad_id': r.ad_id,
                'key_hint': r.key_hint, 'key_config': r.key_config, 'fields': r.fields,
                'recovered_at': got[0] if got else None, 'recovered_by': got[1] if got else None})
        # 23/11: a refused order with a Webcake number can be read back like a skipped one; same states.
        numbered = [{'display_id': x['display_id'], 'recovered_at': x['recovered_at']} for x in results if x['display_id']]
        gap_states(numbered, set(organizations), team, day, {})
        states = {x['display_id']: x for x in numbered}
        for x in results:
            g = states.get(x['display_id'], {})
            x.update(state=g.get('state', ''), state_label=g.get('state_label', ''), note=g.get('note', ''))
        missing = sum(1 for r in results if not r['recovered_at'])
        webcake = order_gaps(set(organizations), start, end, team)
        gap_states(webcake['gaps'], set(organizations), team, day, people)
        # 26/11/2026: an opened skipped number shows the Team's orders just before and after it.
        from .review_detail import employee_codes, gap_neighbors
        gap_neighbors([g for g in webcake['gaps'] if g['state'] in OPEN_GAP], set(organizations), team,
                      employee_codes(request.auth))
        gap_missing = sum(1 for g in webcake['gaps'] if g['state'] in OPEN_GAP)
        pull = pull_status(team, organizations)
        return Response({'date': day.isoformat(), 'received': received, 'held': held, 'rejected': len(results),
                         'missing': missing, 'recovered': len(results) - missing, 'limit': 16384, 'results': results,
                         'webcake_total': webcake['total'], 'webcake_received': webcake['received'],
                         'gap_missing': gap_missing, 'gaps': webcake['gaps'],
                         'workspace': {'organization_id': organizations[0] if organizations else '', 'name': workspace},
                         'can_name_workspace': ctx.get('role') == 'ceo', 'pull': pull})


OPEN_GAP = {'missing', 'pulling', 'failed'}
GAP_LABELS = {'missing': 'Chưa vào CRM', 'pulling': 'Đang lấy…', 'added': 'Đã bổ sung vào CRM',
              'processing': 'Đang xử lý', 'held': 'Chờ kiểm tra', 'excluded': 'Đã loại',
              'other_team': 'Không thuộc Team', 'test': 'Đơn thử', 'not_found': 'Khóa đọc không thấy đơn',
              'failed': 'Chưa lấy được', 'paused': 'Tạm dừng', 'sheet': 'Đã bổ sung từ Sheet'}
PULL_ERRORS = {'auth_required': 'Khóa đọc Webcake bị từ chối', 'upstream_unavailable': 'Webcake không phản hồi',
               'history_connection_missing': 'Chưa có khóa đọc Webcake', 'configuration_changed': 'Khóa đọc vừa đổi'}
DONE_REASONS = {'imported', 'existing', 'existing_pending', 'ready'}


def pulled_states(team, day):
    """display_id -> (state, note) from the pull runs of that day, latest run last."""
    from .webcake_history import LABELS
    states = {}
    for run in WebcakeHistoryRun.objects.filter(team_uuid=team, date_from=day).exclude(display_ids=[]).order_by('created_at'):
        found = {row['display_id']: i for i, row in enumerate(run.rows)}
        for number in run.display_ids:
            i = found.get(number)
            if run.state in {'queued', 'scanning'} or (run.state == 'importing' and (i is None or i >= run.import_cursor)):
                states[number] = ('pulling', '')
            elif run.state == 'paused' and (i is None or i >= run.import_cursor):
                states[number] = ('paused', '')
            elif run.state == 'failed':
                states[number] = ('failed', PULL_ERRORS.get(run.error_code, 'Lỗi khi đọc Webcake'))
            elif i is None and not run.expected:
                # The key read no order at all that day: it cannot see the Team's pages. Keep the number open.
                states[number] = ('failed', 'Khóa đọc không thấy đơn nào trong ngày')
            elif i is None:
                states[number] = ('not_found', '')
            else:
                reason = (run.results[i] if i < len(run.results) else {}).get('reason', '')
                if reason == 'page_unmapped':
                    states[number] = ('other_team', '')
                elif reason == 'known_test':
                    states[number] = ('test', '')
                elif reason not in DONE_REASONS:
                    states[number] = ('failed', LABELS.get(reason, reason))
    return states


def gap_states(gaps, organizations, team, day, people):
    """ADR-0105 (23/11): where each skipped number stands now: in the CRM, held for review, or why not."""
    from .webcake_history import LABELS
    ids = [g['display_id'] for g in gaps]
    receipts = {}
    for r in (WebcakeWebhookInbox.objects.filter(organization_id__in=organizations, display_id__in=ids)
              .values('display_id', 'state', 'reason', 'team_uuid', 'attribution')):
        if r['display_id'] not in receipts or r['state'] == 'accepted':
            receipts[r['display_id']] = r
    runs = pulled_states(team, day)
    # ADR-0119: a skipped number whose order the company Sheet added (its order time lies between the numbers
    # around it). One Sheet order covers one number.
    from .sheet_backfill import NEAR, created_of
    sheet = sorted(t for t in (created_of(p or {}) for p in WebcakeWebhookInbox.objects.filter(
        team_uuid=team, last_trace_id__startswith='sheet-', source_day=day).values_list('payload', flat=True)) if t)
    for g in gaps:
        r = receipts.get(g['display_id'])
        code = ''
        if r:
            if r['team_uuid'] and str(r['team_uuid']) != str(team):
                state, note = 'other_team', ''
            elif r['state'] == 'accepted':
                state, note = 'added', ''
            elif r['state'] == 'excluded':
                state, note = 'excluded', LABELS.get(r['reason'], r['reason'])
            elif r['reason'] in {'received', ''}:
                state, note = 'processing', ''
            else:
                state, note = 'held', LABELS.get(r['reason'], r['reason'])
            a = r['attribution'] or {}
            code = ' '.join(str((a.get('ads') or {}).get('code') or (a.get('radio') or {}).get('code') or '').upper().split())
        elif g['recovered_at']:
            state, note = 'added', ''
        else:
            state, note = runs.get(g['display_id'], ('missing', ''))
            lo, hi = g.get('from'), g.get('to')
            hit = next((t for t in sheet if (lo is None or t >= lo - NEAR) and (hi is None or t <= hi + NEAR)), None) if state == 'missing' and (lo or hi) else None
            if hit:
                sheet.remove(hit)
                state, note = 'sheet', ''
        owner = people.get(code) if code else None
        g.update(state=state, state_label=GAP_LABELS[state], note=note, ads_code=code, ads_name=(owner or {}).get('name', ''))


def pull_status(team, organizations):
    from .webcake_history import history_config, SyncError
    try:
        configured = history_config(team)['organization_id'] in organizations
    except SyncError:
        configured = False
    from .webcake_history import OPEN, RUNNING
    run = WebcakeHistoryRun.objects.filter(team_uuid=team, state__in=OPEN).order_by('created_at').first()
    if not run:
        return {'configured': configured, 'active': False, 'paused': False, 'run': None}
    # 23/11: progress of the open run. Reading covers every order of the day; importing only the chosen ones.
    importing = bool(run.rows) and len(run.results) == len(run.rows)
    progress = ({'phase': 'importing', 'done': run.import_cursor, 'total': len(run.rows)} if importing else
                {'phase': 'reading', 'done': len(run.rows), 'total': run.expected})
    return {'configured': configured, 'active': run.state in RUNNING, 'paused': run.state == 'paused',
            'run': {'uuid': str(run.pk), 'state': run.state, 'date': run.date_from.isoformat(), 'count': len(run.display_ids), **progress}}


class WebcakeGapPullView(WebcakeSetupView):
    """ADR-0105 (23/11): the CEO or the Team Leader picks skipped numbers of one day; the CRM reads exactly those
    orders from Webcake with the read key and judges them like any webhook order (held ones go to review)."""
    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request):
        from .webcake_manage import require_connections
        from .webcake_teams import require_team
        from .webcake_history import history_config, revision, SyncError
        from .webcake_blacklist import lock
        from .models import Audit, WebcakeEmployeeConnection
        ctx = request.auth
        require_connections(ctx)
        if ctx.get('role') not in {'ceo', 'leader'}:
            raise PermissionDenied('Chỉ CEO và Leader của Team lấy đơn về CRM.')
        team = str(request.data.get('team', ''))
        require_team(ctx, team, True)
        day, start, end = day_bounds(str(request.data.get('date', '')))
        ids = request.data.get('display_ids')
        if not isinstance(ids, list) or not 1 <= len(ids) <= 200 or not all(re.fullmatch(r'[0-9]{1,18}', str(i)) for i in ids):
            raise ValidationError({'display_ids': 'Chọn từ 1 đến 200 mã đơn Webcake.'})
        ids = sorted({str(int(i)) for i in ids}, key=int)
        organizations = set(WebcakeEmployeeConnection.objects.filter(team_uuid=team).values_list('organization_id', flat=True))
        try:
            c = history_config(team)
        except SyncError:
            raise ValidationError('Chưa có khóa đọc Webcake cho workspace của Team.') from None
        if c['organization_id'] not in organizations:
            raise ValidationError('Khóa đọc Webcake không thuộc workspace của Team.')
        lock('webcake-history:' + team)
        from .webcake_history import OPEN
        if WebcakeHistoryRun.objects.filter(team_uuid=team, state__in=OPEN).exists():
            raise ValidationError('Đang có lượt lấy đơn khác (đang chạy hoặc tạm dừng). Chờ xong hoặc tiếp tục lượt đó.')
        gaps = order_gaps(organizations, start, end, team)['gaps']
        gap_states(gaps, organizations, team, day, {})
        allowed = {g['display_id'] for g in gaps if g['state'] in {'missing', 'failed'}}
        refused = [{'display_id': r.display_id, 'recovered_at': None} for r, _, _ in team_refusals(ctx, team, start, end, people_by_code(ctx))
                   if r.display_id and re.fullmatch(r'[0-9]{1,18}', r.display_id)]
        gap_states(refused, organizations, team, day, {})
        allowed |= {x['display_id'] for x in refused if x['state'] in {'missing', 'failed'}}
        if not set(ids) <= allowed:
            raise ValidationError({'display_ids': 'Chỉ lấy được số đơn đang “Chưa vào CRM” của ngày này.'})
        until = min(timezone.now(), end - timedelta(microseconds=1))
        # 26/11: a number skipped overnight (between yesterday's last order and today's first) may have been placed
        # late yesterday, so the read starts from the day of the order received just before it.
        chosen = set(ids)
        earliest = min((g['from'] for g in gaps if g['display_id'] in chosen and g.get('from')), default=None)
        date_from = min(day, earliest.astimezone(ZONE).date()) if earliest else day
        run = WebcakeHistoryRun.objects.create(team_uuid=team, actor_uuid=ctx['employee_uuid'], organization_id=c['organization_id'],
                                               date_from=date_from, until=until, credential_revision=revision(c), display_ids=ids)
        Audit.objects.create(actor_uuid=ctx['employee_uuid'], action='webcake_history.pull_gaps', kind='webcake_history',
                             object_uuid=run.pk, after={'team_uuid': team, 'date': day.isoformat(), 'count': len(ids)})
        return Response({'uuid': str(run.pk), 'count': len(ids)}, status=202)


class WebcakeWorkspaceView(WebcakeSetupView):
    """ADR-0105 (23/11): the CEO names a Webcake workspace once; Webcake only sends its numeric ID."""
    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def put(self, request):
        from .webcake_manage import require_connections
        from .models import WebcakeEmployeeConnection
        ctx = request.auth
        require_connections(ctx)
        if ctx.get('role') != 'ceo':
            raise PermissionDenied('Chỉ CEO đặt tên workspace Webcake.')
        org = str(request.data.get('organization_id', '')).strip()
        name = ' '.join(str(request.data.get('name', '')).split())
        if not re.fullmatch(r'[A-Za-z0-9-]{1,100}', org) or not WebcakeEmployeeConnection.objects.filter(organization_id=org).exists():
            raise ValidationError({'organization_id': 'Workspace không có trong kết nối Webcake.'})
        if not 1 <= len(name) <= 120:
            raise ValidationError({'name': 'Tên workspace từ 1 đến 120 ký tự.'})
        WebcakeWorkspace.objects.update_or_create(organization_id=org, defaults={'name': name, 'updated_by': ctx.get('employee_uuid')})
        return Response({'organization_id': org, 'name': name})
