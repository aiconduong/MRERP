"""ADR-0126 (user 03/12/2026): the Team's "Sheet" tab shows, per Sheet kind, what is wrong and what to do.

"từ dropdown của sheet đơn hàng hoặc chi phí thì mở ra sẽ thấy các vấn đề tương ứng" and "phải liệt kê ra tài khoản
quảng cáo đang thiếu so với sheet / liệt kê đơn hàng mà sheet đã nhận nhưng crm không và ngược lại / liệt kê lí do
doanh số đang lệch có phải do tỉ giá không, nếu không thì vì lí do gì".

Read only. Nothing here changes an order, a cost or a report number:
- Tasks (codes without a person, people who left, code conflicts, token/MCC faults) come from CRM data alone, so the
  tab keeps working when the company stops using Sheets (user 03/12: "phải tính luôn trường hợp tương lai công ty
  không dùng sheet nữa"). ERP decides who is in the Team; the Sheet only shows a gap.
- The comparison pairs a Sheet row with a CRM order by the rule ADR-0119 already uses: same phone (Team key) and
  order time within 2 minutes. The Sheet has no price column, so its row is priced the way the CRM prices the same
  form choice; both sides use the CRM's rate of the month. The reasons always add up to the whole difference.
"""
import re
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.core.cache import cache
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema

from .models import WebcakeSheetSource, WebcakeWebhookInbox
from . import sheet_backfill
from .sheet_backfill import ERRORS, NEAR, ZONE, cell

ROWS_SECONDS = 600     # a Sheet is read at most once per 10 minutes (same rhythm as the order backfill)
RESULT_SECONDS = 120   # the tab's answer for one Team and month
LIST_LIMIT = 200
MONTH = re.compile(r'(\d{4})-(\d{2})')
UNOWNED = ('radio_identity_unverified', 'unknown_or_ambiguous_ads_code')
LEFT = ('employee_left_before_order',)
MISMATCH = ('conflicting_ads_code', 'ads_mismatch', 'page_ads_code_conflict')
FB_ID = re.compile(r'(?:act_)?(\d{14,17})')
GG_ID = re.compile(r'(\d{3})-(\d{3})-(\d{4})')
WHY = {
    'not_received': 'Webcake chưa gửi đơn này về CRM',
    'rejected': 'Webcake gửi nhưng CRM từ chối',
    'recent': 'Đơn mới, CRM sẽ nhận trong 30 phút',
    'pending': 'CRM có, đang chờ kiểm tra (chưa cộng)',
    'excluded': 'CRM đã loại',
}


# ---------------- inputs ----------------

NINETY = Decimal('0.9')  # ADR-0075 (user 04/12/2026): shown sales totals are 90% of the source

def month_of(text):
    today = timezone.now().astimezone(ZONE).date()
    m = MONTH.fullmatch(str(text or ''))
    first = date(int(m.group(1)), int(m.group(2)), 1) if m and 1 <= int(m.group(2)) <= 12 else today.replace(day=1)
    last = (first.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    return first, last


def rows_key(src):
    return f'sheet-rows:{src.pk}:{src.spreadsheet_id}:{src.gid}'


def remember_rows(src, result, now=None):
    """Keep the last read of a Sheet for the tab (the order backfill calls this after each read)."""
    cache.set(rows_key(src), {'rows': result.get('rows') or [], 'title': str(result.get('title') or ''),
                              'read_at': (now or timezone.now()).isoformat()}, ROWS_SECONDS)


def sheet_rows(src):
    """(rows, read_at, error code). A Sheet that cannot be read gives an error, never an exception."""
    got = cache.get(rows_key(src))
    if got is None:
        try:
            result = sheet_backfill.read_sheet(str(src.team_uuid), src.spreadsheet_id, src.gid)
        except ValidationError as e:
            detail = e.detail if isinstance(e.detail, dict) else {}
            return None, None, str(detail.get('code', 'network'))
        except Exception:  # noqa: BLE001 - the tab still shows the CRM tasks
            return None, None, 'network'
        remember_rows(src, result)
        got = cache.get(rows_key(src)) or {'rows': result.get('rows') or [], 'read_at': timezone.now().isoformat()}
    return got['rows'], got['read_at'], ''


def sources_of(team, kind):
    """Every enabled Sheet of the kind (a Team with two shops may keep two order Sheets); compared together."""
    return list(WebcakeSheetSource.objects.filter(team_uuid=team, kind=kind, enabled=True).order_by('-created_at'))


def mask(phone):
    digits = re.sub(r'\D', '', str(phone or ''))
    return (digits[:2] + '•••' + digits[-4:]) if len(digits) >= 7 else ''


def key_of(phone):
    from .webcake_blacklist import team_key
    digits = re.sub(r'\D', '', str(phone or ''))
    return team_key(digits) if len(digits) >= 7 else ''


def aware(value):
    if isinstance(value, datetime):
        return value if timezone.is_aware(value) else value.replace(tzinfo=ZONE)
    from django.utils.dateparse import parse_datetime
    parsed = parse_datetime(str(value or ''))
    if parsed is None:
        return None
    return parsed if timezone.is_aware(parsed) else parsed.replace(tzinfo=ZONE)


def money(value):
    return format(value.quantize(Decimal(1)), 'f') if isinstance(value, Decimal) else None


# ---------------- Sheet đơn hàng: tasks from CRM data ----------------

def order_tasks(team, first, last):
    from .ads_code_fix import CODE_KEY, code_targets
    from .models import WebcakeReportOrder
    from .sales_amount import rate_config, vnd
    rates = rate_config(team, first.strftime('%Y-%m'))
    pending = WebcakeWebhookInbox.objects.filter(team_uuid=team, state='pending', source_day__range=(first, last))
    tasks = []
    # 1. Ads codes nobody of the Team holds: counted in the Team's "Chưa nhận diện" row (ADR-0128) or still waiting.
    codes = defaultdict(lambda: {'orders': 0, 'amount': Decimal(0)})
    targets = code_targets(team)
    for stand_in, amount, currency in (WebcakeReportOrder.objects.filter(
            state='accepted', binding__team_uuid=team, binding__attribution_key__startswith=CODE_KEY,
            date__range=(first, last)).values_list('binding__employee_uuid', 'amount', 'currency')):
        _, right, owned = targets.get(str(stand_in), (None, None, True))
        if owned or not right:
            continue
        codes[right]['orders'] += 1
        codes[right]['amount'] += vnd(amount, currency, rates) or Decimal(0)
    for code in pending.filter(reason__in=UNOWNED).values_list('attribution__radio_code', flat=True):
        code = str(code or '').strip().upper() or '(không có mã)'
        codes[code]['orders'] += 1
    if codes:
        rows = sorted(({'code': c, 'orders': v['orders'], 'amount': money(v['amount'] * NINETY)} for c, v in codes.items()),
                      key=lambda r: (-r['orders'], r['code']))
        tasks.append({'kind': 'unowned_codes', 'level': 'bad', 'codes': rows, 'orders': sum(r['orders'] for r in rows),
                      'title': f'{len(rows)} mã Ads chưa có nhân sự · {sum(r["orders"] for r in rows)} đơn chưa tính cho ai',
                      'steps': ['Mở hồ sơ ERP của người chạy mã.', 'Điền ô Mã Ads đúng như trên form.',
                                'Lưu: đơn của mã đó tự chuyển sang người này.'],
                      'action': {'label': 'Mở hồ sơ ERP', 'target': 'erp_people'}})
    # 2. Orders after the day the code's person left.
    left = Counter(str(c or '').strip().upper() or '(không có mã)'
                   for c in pending.filter(reason__in=LEFT).values_list('attribution__radio_code', flat=True))
    for code, n in left.most_common(3):
        tasks.append({'kind': 'left', 'level': 'warn', 'code': code, 'orders': n,
                      'title': f'{code}: người giữ mã đã nghỉ, còn {n} đơn sau ngày nghỉ',
                      'detail': 'Mã vẫn chạy sau ngày nghỉ. Chọn người nhận các đơn này.',
                      'action': {'label': f'Xem {n} đơn', 'target': 'review', 'reason': LEFT[0]}})
    if len(left) > 3:
        rest = sum(n for _, n in left.most_common()[3:])
        tasks.append({'kind': 'left', 'level': 'warn', 'code': '', 'orders': rest,
                      'title': f'{len(left) - 3} mã khác của người đã nghỉ · {rest} đơn',
                      'action': {'label': f'Xem {rest} đơn', 'target': 'review', 'reason': LEFT[0]}})
    # 3. Code conflicts: two codes on one order, or the form code is not the ad's person.
    n = pending.filter(reason__in=MISMATCH).count()
    if n:
        tasks.append({'kind': 'mismatch', 'level': 'warn', 'orders': n, 'title': f'{n} đơn lệch mã',
                      'detail': 'Form ghi một mã, quảng cáo là của người khác, hoặc một đơn có 2 mã. Chọn đúng người cho từng đơn.',
                      'action': {'label': f'Xem {n} đơn', 'target': 'review', 'reason': MISMATCH[0]}})
    return tasks


# ---------------- Sheet đơn hàng: comparison ----------------

def priced(team, src, row, rates):
    """(amount VND or None, native amount, currency) of a Sheet row, priced like the CRM prices the same choice."""
    from .sheet_backfill import OPTION, build, currency_of
    from .sales_amount import vnd
    from .webcake_form_mapping import normalize
    from .webcake_history import payload
    from .webcake_team_mapping import policy_or_default
    currency = currency_of(team, cell(row, OPTION))
    try:
        d = payload(build(src, row, currency))
        n = normalize(d, policy_or_default(team, currency))
    except Exception:  # noqa: BLE001 - an unreadable choice is shown as "không đọc được giá", never guessed
        return None, None, currency
    if n.get('reason') or n.get('amount') is None:
        return None, None, currency
    native = Decimal(str(n['amount']))
    return vnd(native, n.get('currency') or currency, rates), native, n.get('currency') or currency


def crm_orders(team, first, last, rates):
    """Counted CRM orders of the month: [{key, at, vnd, goods, ship, …}]."""
    from .models import WebcakeReportOrder
    from .sales_amount import money as amount_of, vnd
    from .webcake_customer import customer_data
    out = []
    rows = (WebcakeReportOrder.objects.filter(state='accepted', binding__team_uuid=team, date__range=(first, last))
            .values_list('pk', 'amount', 'currency', 'source__source_created_at', 'source__details', 'source__page_name'))
    for pk, amount, currency, created, details, page in rows:
        details = details if isinstance(details, dict) else {}
        phone = customer_data(details)['phone_number']
        normalized = details.get('normalized') if isinstance(details.get('normalized'), dict) else {}
        ship = amount_of(normalized.get('shipping')) if normalized.get('version') else amount_of(details.get('shipping_fee'))
        goods = vnd(amount, currency, rates) if amount is not None else None
        ship_vnd = vnd(ship, currency, rates) if ship is not None else Decimal(0)
        out.append({'id': pk, 'key': key_of(phone), 'phone': mask(phone), 'at': aware(created), 'goods': goods,
                    'ship': ship_vnd or Decimal(0), 'native': amount, 'currency': currency, 'page': str(page or '')[:80]})
    return out


def other_receipts(team, first, last):
    """CRM receipts of the month that are not counted (waiting review or excluded)."""
    out = []
    rows = (WebcakeWebhookInbox.objects.filter(team_uuid=team, source_day__range=(first - timedelta(days=1), last + timedelta(days=1)))
            .exclude(state='accepted').values_list('normalized_phone', 'payload__inserted_at', 'state', 'reason'))
    for phone, at, state, reason in rows:
        out.append({'key': key_of(phone), 'at': aware(at), 'state': 'pending' if state == 'pending' else 'excluded', 'reason': reason})
    return out


def rejections(team, first, last):
    from .models import WebcakeDeliveryRejection
    out = []
    since = datetime.combine(first - timedelta(days=1), datetime.min.time(), ZONE)
    for at, code in WebcakeDeliveryRejection.objects.filter(team_uuid=team, first_seen_at__gte=since).values_list('placed_at', 'ads_code'):
        when = aware(at)
        if when:
            out.append((when, str(code or '').upper()))
    return out


def pick(pool, key, at):
    """The nearest unused CRM entry of the same phone within 2 minutes."""
    best = None
    for entry in pool.get(key, ()):
        if entry.get('used') or entry['at'] is None:
            continue
        gap = abs(entry['at'] - at)
        if gap <= NEAR and (best is None or gap < abs(best['at'] - at)):
            best = entry
    if best:
        best['used'] = True
    return best


def compare_orders(team, first, last, groups):
    """`groups`: [(Sheet, its rows)] of every order Sheet of the Team that could be read."""
    from .sheet_backfill import ADS, AT, OPTION, PHONE, PRODUCT, order_rows, when
    from .sales_amount import rate_config
    from .webcake_history import LABELS as REASON_LABELS
    rates = rate_config(team, first.strftime('%Y-%m'))
    data = []
    for src, rows in groups:
        try:
            data += [(src, r) for r in order_rows(rows)]
        except ValidationError:
            return {'error': 'sheet_layout', 'error_text': f'{src.title or "Sheet"}: {ERRORS["sheet_layout"]}'}
    now = timezone.now()
    counted = crm_orders(team, first, last, rates)
    others = other_receipts(team, first, last)
    by_key, other_by_key = defaultdict(list), defaultdict(list)
    for o in counted:
        by_key[o['key']].append(o)
    for o in others:
        other_by_key[o['key']].append(o)
    refused = rejections(team, first, last)
    lines = {k: {'orders': 0, 'amount': Decimal(0)} for k in ('sheet_only', 'pending', 'excluded', 'crm_only', 'price', 'shipping', 'unpriced')}
    sheet_total, sheet_rows_n, unpriced = Decimal(0), 0, 0
    sheet_only, excluded_reasons = [], Counter()
    currencies = set()
    for src, row in data:
        try:
            at = when(cell(row, AT))
        except ValueError:
            continue
        if not first <= at.date() <= last:
            continue
        sheet_rows_n += 1
        amount, native, currency = priced(team, src, row, rates)
        if currency:
            currencies.add(currency)
        if amount is None:
            unpriced += 1
        else:
            sheet_total += amount
        key = key_of(cell(row, PHONE))
        match = pick(by_key, key, at) if key else None
        if match:
            if amount is None:
                lines['unpriced']['orders'] += 1
                lines['unpriced']['amount'] += match['goods'] or Decimal(0)
            else:
                if match['goods'] is not None and match['goods'] != amount:
                    lines['price']['orders'] += 1
                    lines['price']['amount'] += match['goods'] - amount
            if match['ship']:
                lines['shipping']['orders'] += 1
                lines['shipping']['amount'] += match['ship']
            continue
        other = pick(other_by_key, key, at) if key else None
        if other:
            why = other['state']
            if why == 'excluded':
                excluded_reasons[REASON_LABELS.get(other['reason'], other['reason'])] += 1
        elif now - at < timedelta(minutes=30):
            why = 'recent'
        elif any(abs(t - at) <= NEAR and (not c or c == cell(row, ADS).upper()) for t, c in refused):
            why = 'rejected'
        else:
            why = 'not_received'
        line = lines['sheet_only' if why in {'not_received', 'rejected', 'recent'} else why]
        line['orders'] += 1
        line['amount'] -= amount or Decimal(0)
        if len(sheet_only) < LIST_LIMIT * 5:
            note = REASON_LABELS.get(other['reason'], other['reason']) if other and why == 'excluded' else ''
            sheet_only.append({'at': at.isoformat(), 'phone': mask(cell(row, PHONE)), 'code': cell(row, ADS).upper(),
                               'product': cell(row, PRODUCT)[:80], 'option': cell(row, OPTION)[:120],
                               'amount': money(native) if native is not None else None, 'currency': currency,
                               'why': why, 'why_text': WHY[why], 'note': note})
    crm_only = []
    for o in counted:
        if o.get('used'):
            continue
        value = (o['goods'] or Decimal(0)) + o['ship']
        lines['crm_only']['orders'] += 1
        lines['crm_only']['amount'] += value
        if len(crm_only) < LIST_LIMIT:
            crm_only.append({'at': o['at'].isoformat() if o['at'] else None, 'phone': o['phone'], 'page': o['page'],
                             'amount': money(o['native']) if o['native'] is not None else None, 'currency': o['currency']})
    crm_total = sum(((o['goods'] or Decimal(0)) + o['ship'] for o in counted), Decimal(0))
    # ADR-0075 (user 04/12/2026: 0.9 everywhere): both sides' totals show 90%, like Báo cáo; single orders keep their price.
    crm_total, sheet_total = crm_total * NINETY, sheet_total * NINETY
    for line in lines.values():
        line['amount'] *= NINETY
    rate_text = ', '.join(f'1 {c} = {rates["rates"][c]} ₫' for c in sorted(currencies) if rates['rates'].get(c)) or 'cùng tỷ giá CRM'
    reasons = [{'kind': 'rate', 'orders': 0, 'amount': '0', 'label': 'Tỷ giá',
                'detail': f'Không phải lý do: Sheet đơn hàng không có cột tiền, CRM tính giá từ lựa chọn trên form và quy đổi hai bên bằng cùng tỷ giá ({rate_text}).'}]
    labels = {
        'sheet_only': ('{n} đơn Sheet có, CRM không có', 'xem danh sách bên dưới'),
        'pending': ('{n} đơn CRM có nhưng đang chờ kiểm tra', 'chưa cộng doanh số cho tới khi kiểm tra xong'),
        'excluded': ('{n} đơn CRM đã loại', ', '.join(f'{k}: {v}' for k, v in excluded_reasons.most_common(3))),
        'crm_only': ('{n} đơn CRM có, Sheet không có', 'xem danh sách bên dưới'),
        'price': ('{n} đơn cùng đơn nhưng khác tiền', 'CRM giữ giá đã kiểm tra hoặc đã sửa, Sheet giữ giá trên form'),
        'shipping': ('Phí ship của {n} đơn', 'CRM cộng phí ship vào doanh số, Sheet không có cột phí ship'),
        'unpriced': ('{n} đơn Sheet không đọc được giá', 'lựa chọn trên form không có giá rõ ràng; tính theo tiền CRM'),
    }
    for kind, (label, detail) in labels.items():
        if lines[kind]['orders']:
            reasons.append({'kind': kind, 'orders': lines[kind]['orders'], 'amount': money(lines[kind]['amount']),
                            'label': label.format(n=lines[kind]['orders']), 'detail': detail})
    sheet_only.sort(key=lambda r: r['at'], reverse=True)
    crm_only.sort(key=lambda r: r['at'] or '', reverse=True)
    return {'crm_total': money(crm_total), 'sheet_total': money(sheet_total), 'difference': money(crm_total - sheet_total),
            'crm_orders': len(counted), 'sheet_orders': sheet_rows_n, 'unpriced_rows': unpriced, 'reasons': reasons,
            'sheet_only': sheet_only[:LIST_LIMIT],
            'sheet_only_count': sum(lines[k]['orders'] for k in ('sheet_only', 'pending', 'excluded')),
            'crm_only': crm_only, 'crm_only_count': lines['crm_only']['orders']}


# ---------------- Sheet chi phí ----------------

def cost_tasks(ctx, team, first):
    from .campaign_source import detail
    from .google_ads import MESSAGES as GG_MESSAGES, sync_payload
    from .models import GoogleAdsConnection
    tasks = []
    try:
        fb = detail(ctx, team)
    except Exception:  # noqa: BLE001 - a Facebook part that fails never hides the other tasks
        fb = {'accounts': [], 'tokens': []}
    for t in fb.get('tokens') or []:
        if t.get('status') == 'token_error':
            n = t.get('accounts') or 0
            tasks.append({'kind': 'token', 'level': 'bad', 'title': f'{t["label"]} Facebook lỗi · {n} tài khoản không đọc được chi phí',
                          'steps': ['Lấy token mới (quyền ads_read) từ Business Manager.', f'Dán vào ô {t["label"]} ở tab CPQC.',
                                    'CRM tự đọc lại chi phí các ngày bị thiếu.'],
                          'action': {'label': 'Đổi token', 'target': 'cpqc'}})
    accounts = fb.get('accounts') or []
    lost = [a for a in accounts if a.get('access') == 'missing_permission']
    if lost:
        tasks.append({'kind': 'fb_permission', 'level': 'bad', 'title': f'{len(lost)} tài khoản Facebook mất quyền đọc',
                      'accounts': [{'id': a['account_id'], 'name': a['name'], 'token': a.get('token')} for a in lost[:20]],
                      'detail': 'Token không còn thấy các tài khoản này. Cấp lại quyền trên Business Manager.',
                      'action': {'label': 'Xem tài khoản', 'target': 'cpqc'}})
    off = [a for a in accounts if a.get('access') == 'inactive']
    if off:
        tasks.append({'kind': 'fb_inactive', 'level': 'warn', 'title': f'{len(off)} tài khoản Facebook bị khóa hoặc tạm dừng',
                      'accounts': [{'id': a['account_id'], 'name': a['name'], 'status': a.get('account_status')} for a in off[:20]],
                      'action': {'label': 'Xem tài khoản', 'target': 'cpqc'}})
    gg = GoogleAdsConnection.objects.filter(team_uuid=team).first()
    if gg:
        for m in gg.mccs.filter(removed_at__isnull=True).exclude(state='ok'):
            tasks.append({'kind': 'mcc', 'level': 'bad', 'title': f'MCC Google {m.name or m.mcc_id} không đọc được',
                          'detail': GG_MESSAGES.get(m.state, '') or 'Cấp lại quyền đọc cho email service account trong MCC.',
                          'action': {'label': 'Xem MCC', 'target': 'cpqc'}})
        sync = sync_payload(gg) or {}
        if sync.get('last_error'):
            tasks.append({'kind': 'gg_sync', 'level': 'warn', 'title': 'Lần đọc chi phí Google gần nhất bị lỗi',
                          'detail': GG_MESSAGES.get(sync['last_error'], sync['last_error']),
                          'action': {'label': 'Xem Google', 'target': 'cpqc'}})
    if first == timezone.now().astimezone(ZONE).date().replace(day=1):
        try:
            from .google_ads_codes import suggested
            codes = suggested(ctx, team) if gg else []
        except Exception:  # noqa: BLE001
            codes = []
        if codes:
            tasks.append({'kind': 'unassigned_cost', 'level': 'warn', 'codes': [{'code': c} for c in codes[:20]],
                          'title': f'{len(codes)} mã trên tên chiến dịch Google chưa có người',
                          'detail': 'Chi phí của các mã này đang ở "Chưa nhận diện". Điền Mã Ads trong hồ sơ ERP như ở Sheet đơn hàng.',
                          'action': {'label': 'Mở hồ sơ ERP', 'target': 'erp_people'}})
    return tasks


def sheet_accounts(rows):
    """Ad account IDs written anywhere in the cost Sheet: Facebook act_/15-17 digits, Google 123-456-7890."""
    fb, gg = set(), set()
    for row in rows or []:
        if not isinstance(row, list):
            continue
        for value in row:
            text = str(value or '').strip()
            m = FB_ID.fullmatch(text)
            if m:
                fb.add(m.group(1))
                continue
            m = GG_ID.fullmatch(text)
            if m:
                gg.add(''.join(m.groups()))
    return fb, gg


def missing_accounts(team, rows):
    from .models import CampaignAccount, GoogleAdsAccount
    fb, gg = sheet_accounts(rows)
    known_fb = {a.account_id.removeprefix('act_'): a for a in CampaignAccount.objects.filter(connection__team_uuid=team)}
    known_gg = {a.customer_id.replace('-', ''): a for a in GoogleAdsAccount.objects.filter(connection__team_uuid=team)}
    out = []
    for i in sorted(fb):
        a = known_fb.get(i)
        if a is None:
            out.append({'id': 'act_' + i, 'platform': 'Facebook', 'why': 'not_added', 'why_text': 'Chưa thêm vào CRM'})
        elif not a.available:
            out.append({'id': 'act_' + i, 'name': a.name, 'platform': 'Facebook', 'why': 'removed', 'why_text': 'CRM đã gỡ tài khoản này'})
    for i in sorted(gg):
        a = known_gg.get(i)
        label = f'{i[:3]}-{i[3:6]}-{i[6:]}'
        if a is None:
            out.append({'id': label, 'platform': 'Google', 'why': 'not_seen', 'why_text': 'MCC của Team không thấy tài khoản này'})
        elif not a.available:
            out.append({'id': label, 'name': a.name, 'platform': 'Google', 'why': 'removed', 'why_text': 'MCC không còn thấy tài khoản này'})
    return out


# ---------------- whole answer ----------------

def sheet_state(sources):
    """([(Sheet, rows)] of the Sheets that could be read, or None when none could) and the read state shown."""
    if not sources:
        return None, None
    groups, read_at, error = [], None, ''
    for src in sources:
        rows, at, code = sheet_rows(src)
        if code:
            error = error or code
            continue
        groups.append((src, rows))
        read_at = min(read_at, at) if read_at else at
    return (groups or None), {'read_at': read_at, 'error': error, 'error_text': ERRORS.get(error, '') if error else ''}


def sources_payload(sources):
    return [{'uuid': str(s.pk), 'title': s.title,
             'link': f'https://docs.google.com/spreadsheets/d/{s.spreadsheet_id}/edit#gid={s.gid}'} for s in sources]


def health(ctx, team, first, last):
    key = f'sheet-health:v2:{team}:{first:%Y-%m}:{ctx.get("role")}'
    got = cache.get(key)
    if got is not None:
        return got
    order_sources, cost_sources = sources_of(team, 'orders'), sources_of(team, 'costs')
    order_groups, order_state = sheet_state(order_sources)
    cost_groups, cost_state = sheet_state(cost_sources)
    orders = {'sources': sources_payload(order_sources), 'sheet': order_state, 'tasks': order_tasks(team, first, last),
              'compare': compare_orders(team, first, last, order_groups) if order_groups else None}
    cost_rows = [r for _, rows in cost_groups for r in rows] if cost_groups else None
    costs = {'sources': sources_payload(cost_sources), 'sheet': cost_state, 'tasks': cost_tasks(ctx, team, first),
             'missing_accounts': missing_accounts(team, cost_rows) if cost_rows is not None else None,
             # The cost Sheet's column layout is not known yet (no sample file): totals are not compared.
             'compare': None, 'compare_note': 'Chưa so tổng CPQC: cần mẫu cột của Sheet chi phí (cột ngày, tài khoản, tiền, tỷ giá).'}
    result = {'team': team, 'month': first.strftime('%Y-%m'), 'orders': orders, 'costs': costs,
              'built_at': timezone.now().isoformat()}
    cache.set(key, result, RESULT_SECONDS)
    return result


class SheetHealthView(APIView):
    @extend_schema(parameters=[OpenApiParameter('team', OpenApiTypes.UUID, required=True),
                               OpenApiParameter('month', OpenApiTypes.STR)], responses=OpenApiTypes.OBJECT)
    def get(self, request):
        from .webcake_manage import require_connections
        from .webcake_teams import require_team
        require_connections(request.auth)
        team = str(request.query_params.get('team') or '')
        require_team(request.auth, team, True)
        first, last = month_of(request.query_params.get('month'))
        return Response(health(request.auth, team, first, last), headers={'Cache-Control': 'private, no-store'})
