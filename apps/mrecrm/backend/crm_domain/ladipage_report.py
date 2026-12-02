"""ADR-0109: the LadiPage tile of "Cấu hình kết nối → Doanh số": the Team's LadiPage pages with the day's orders
and sales, per person. Same money rules as the report (goods + shipping, the Team's month rate box, the company's
90 % sales display); never a customer name or phone.
"""
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from urllib.parse import urlsplit

from django.db.models import Max
from django.utils import timezone
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import WebcakeReportOrder
from .webcake_manage import WebcakeManageView, page_rows, read_people, require_connections
from .webcake_test import ZONE

QUIET_AFTER = timedelta(days=3)
DISPLAY = Decimal('0.9')  # ADR-0075: every viewer sees 90 % of source sales, as in Tổng hợp MKT


def split(location):
    parts = urlsplit(location or '')
    return parts.netloc or location or 'Page chưa có tên', parts.path or '/'


class WebcakeLadiPageView(WebcakeManageView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        from .sales_amount import rate_config, sales_amount, vnd, webcake_shipping
        from .webcake_manage import runtime
        from .webcake_teams import require_team
        require_connections(request.auth)
        team = request.query_params.get('team') or ''
        require_team(request.auth, team)
        raw_day = request.query_params.get('date')
        try:
            day = date.fromisoformat(raw_day) if raw_day else timezone.now().astimezone(ZONE).date()
        except ValueError:
            raise ValidationError({'code': 'invalid_date'}) from None
        c, _ = runtime()
        pages = [p for p in page_rows(request.auth, c) if p['team_uuid'] == str(team) and p['source'] == 'ladipage']
        ids = [p['page_id'] for p in pages]
        org = c['report_webhook']['organization_id']
        accepted = WebcakeReportOrder.objects.filter(binding__organization_id=org, binding__page_id__in=ids,
                                                     state='accepted', source__known_test=False)
        last = {str(r['binding__page_id']): r['at'] for r in accepted.values('binding__page_id').annotate(at=Max('source__source_created_at'))}
        rate = rate_config(team, str(day)[:7])
        cells = defaultdict(lambda: [0, Decimal(0), False])  # (page, person) -> orders, VND, any unknown amount
        for row in accepted.filter(date=day).values('binding__page_id', 'binding__employee_uuid', 'amount', 'currency',
                                                    'source__details__normalized__version', 'source__details__normalized__shipping',
                                                    'source__details__shipping_fee'):
            shipping = webcake_shipping({'normalized': {'version': row['source__details__normalized__version'],
                                                        'shipping': row['source__details__normalized__shipping']},
                                         'shipping_fee': row['source__details__shipping_fee']})
            native, _ = sales_amount(row['amount'], shipping)
            money = vnd(native, row['currency'], rate)
            cell = cells[(str(row['binding__page_id']), str(row['binding__employee_uuid']))]
            cell[0] += 1
            if money is None:
                cell[2] = True
            else:
                cell[1] += money
        people = read_people(request.auth)
        from .campaign_identity import report_display_references
        refs = [e for e in request.auth.get('performance_employees', request.auth.get('employees', [])) if e.get('team_uuid') == str(team)]
        codes = {k: v['code'] for k, v in report_display_references(refs).items()} if refs else {}
        # ADR-0111: the POS shop a page's latest order was read from ('' = LadiPage sent it directly).
        from .models import PosShop, WebcakeWebhookInbox
        shop_names = dict(PosShop.objects.filter(team_uuid=team).values_list('shop_id', 'name'))
        shop_keys = {k: v or '' for k, v in PosShop.objects.filter(team_uuid=team).values_list('shop_id', 'key__key_hint')}
        via, via_key = {}, {}
        for page_id, trace in (WebcakeWebhookInbox.objects.filter(organization_id=org, page_id__in=ids, last_trace_id__startswith='pos-')
                               .order_by('page_id', '-last_received_at').values_list('page_id', 'last_trace_id')):
            via.setdefault(str(page_id), shop_names.get(trace[4:], trace[4:]))
            via_key.setdefault(str(page_id), shop_keys.get(trace[4:], ''))
        now = timezone.now()
        out, total_orders, total_sales = [], 0, Decimal(0)
        shown = lambda value, unknown: None if unknown and not value else format((value * DISPLAY).quantize(Decimal('1')), 'f')
        for p in pages:
            host, path = split(p['location'])
            at = last.get(p['page_id'])
            state = 'attention' if p['pending'] or p['state'] == 'disabled' else 'active' if at and now - at <= QUIET_AFTER else 'quiet' if at else 'active'
            rows = [(person, cell) for (page, person), cell in cells.items() if page == p['page_id']]
            team_people = []
            for person, (count, money, unknown) in sorted(rows, key=lambda r: (-r[1][1], r[0])):
                ref = people.get(person, {})
                team_people.append({'employee_uuid': person, 'code': codes.get(person) or ref.get('code', ''),
                                    'name': ref.get('name', 'Nhân sự cũ'), 'orders': count, 'sales': shown(money, unknown)})
            orders = sum(cell[0] for _, cell in rows)
            money = sum((cell[1] for _, cell in rows), Decimal(0))
            unknown = any(cell[2] for _, cell in rows)
            total_orders += orders
            total_sales += money
            out.append({'page_id': p['page_id'], 'host': host, 'path': path, 'last_order_at': at, 'state': state,
                        'orders': orders, 'sales': shown(money, unknown) if orders else None, 'pending': p['pending'],
                        'shop': via.get(p['page_id'], ''), 'shop_key': via_key.get(p['page_id'], ''), 'people': team_people})
        # User 28/11 ("điền token một phát là hiển thị ra hết"): every LadiPage page seen in the Team's POS shops is
        # listed at once, even before CRM has counted one of its orders, with how CRM read its newest POS order.
        import uuid
        from datetime import datetime
        from .models import PosConnection
        connection = PosConnection.objects.filter(pk=team).first()
        known = {p['page_id']: p for p in out}
        # ADR-0098 (the Webcake rule): the Ads code decides; no code or a code that is no person of the Team goes to
        # "Cần kiểm tra", where the reviewer sees the person the Facebook ad points to.
        team_codes = {str(e.get('code') or '').strip().upper() for e in refs} | {str(v).strip().upper() for v in codes.values()}
        from .cpqc import team_code_owners  # 01/12: the Team's Ads code table counts too (SONDC, TUHVA… of Trend Ads)
        team_codes |= {str(code).strip().upper() for code, _ in team_code_owners(team)}
        try:
            from .ads_code_fix import canonical_code  # ADR-0118: a typo'd code reads as the right one
        except ImportError:
            canonical_code = lambda _team, code: code
        for row in (connection.preview if connection else []) or []:
            if row.get('order') == 'skipped' or not row.get('page') or row.get('shop_id') not in shop_names:
                continue
            page_id = str(uuid.uuid5(uuid.NAMESPACE_URL, 'ladipage:' + row['page']))
            seen = {'ads': row.get('ads') or '', 'amount': row.get('amount') or '', 'currency': row.get('currency') or '',
                    'product': row.get('product') or '', 'time': row.get('time') or '', 'old': bool(row.get('old')),
                    'known': bool(row.get('ads')) and canonical_code(str(team), row['ads']) in team_codes, 'ad_ref': bool(row.get('ad_ref'))}
            if page_id in known:
                known[page_id].setdefault('pos', seen)
                known[page_id]['shop'] = known[page_id]['shop'] or shop_names[row['shop_id']]
                known[page_id]['shop_key'] = known[page_id].get('shop_key') or shop_keys.get(row['shop_id'], '')
                continue
            host, _, path = row['page'].partition('/')
            try:
                at = datetime.fromisoformat(row['time']) if row.get('time') else None
            except ValueError:
                at = None
            known[page_id] = {'page_id': page_id, 'host': host, 'path': '/' + path, 'last_order_at': at,
                              'state': 'active' if at and now - at <= QUIET_AFTER else 'quiet', 'orders': 0, 'sales': None,
                              'pending': 0, 'shop': shop_names[row['shop_id']], 'shop_key': shop_keys.get(row['shop_id'], ''),
                              'people': [], 'pos': seen}
            out.append(known[page_id])
        latest = max((p['last_order_at'] for p in out if p['last_order_at']), default=None)
        pos_shops = list(PosShop.objects.filter(team_uuid=team, enabled=True).values_list('last_error', flat=True))
        return Response({'date': str(day), 'pages': out, 'orders': total_orders,
                         'pos': {'shops': len(pos_shops), 'errors': sum(1 for e in pos_shops if e)},
                         'sales': shown(total_sales, False) if total_orders else None, 'last_order_at': latest},
                        headers={'Cache-Control': 'private, no-store'})
