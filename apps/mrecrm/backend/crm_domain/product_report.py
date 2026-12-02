"""Read-only product projection of the published MKT ledger, never a second ledger."""
from collections import defaultdict
from copy import deepcopy
from decimal import Decimal
from uuid import UUID
from types import SimpleNamespace
from urllib.parse import urlencode
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied, ValidationError
from drf_spectacular.utils import extend_schema, OpenApiTypes
from .campaigns import allowed_team
from .cpqc import report_cpqc, converted
from .sheet_metrics import dates, summarize_report
from .product_mapping import load_catalog, resolve_webcake, resolve_campaign, lookup
from .models import WebcakeReportOrder, WebcakeWebhookInbox, ProductReference
from .report_snapshot import report_snapshot
from .sales_amount import sales_amount, webcake_shipping, vnd, rate_config
from .ads_participation import ads_employee_ids
from .report_cache import STALE_SECONDS, cached_report
from .report_microcache import micro_cached

UNKNOWN = 'unknown'
UNKNOWN_NAME = 'Chưa xác định sản phẩm'


@cached_report(ttl=600, max_bytes=4 * 1024 * 1024, shared=True)
def _team_base(_view, request):
    return Response(report_cpqc(request.query_params, request.auth))


def team_base_report(params, ctx):
    # Reuse the expensive Team projection across employee tabs. This is the
    # same publication/permission-bound cache as the endpoint, within its DB
    # snapshot; identity is still authenticated on every external request.
    path = '/api/v1/crm/reports/products/_team_base/'
    query = urlencode(sorted(params.items()))
    request = SimpleNamespace(auth=ctx, query_params=params, path=path, headers={},
                              get_full_path=lambda: path + '?' + query)
    return _team_base(None, request).data


def parameters(params, ctx):
    team = allowed_team(ctx, params.get('team'))
    period = dates(params.get('from'), params.get('to'))
    employee = params.get('employee', '')
    if ctx['role'] == 'ads' and not ctx.get('team_read_access'):
        if employee and employee != ctx['employee_uuid']:
            raise PermissionDenied('Chỉ xem dữ liệu trong phạm vi được cấp.')
        employee = ctx['employee_uuid']
    from .report_tabs import allowed_targets
    if employee and employee not in ({e['uuid'] for e in ctx.get('performance_employees', ctx['employees'])
                                      if e['team_uuid'] == team} & ads_employee_ids(ctx)) | allowed_targets(ctx, team):
        raise PermissionDenied('Nhân sự Ads ngoài phạm vi Team.')
    from .ads_units import selected_unit
    selected_unit(ctx, team, params.get('unit'))  # ADR-0092/0094: validates the unit early
    return team, period, employee


def with_unit(q, params, ctx, team):
    """Carry the Ads unit (requested or the viewer's own) into the CPQC report query (ADR-0092)."""
    from .ads_units import selected_unit
    unit = selected_unit(ctx, team, params.get('unit'))
    if unit:
        q['unit'] = unit
    return q


def product_filter(value, team):
    if value == UNKNOWN:
        return value
    try:
        product = UUID(value)
    except (TypeError, ValueError, AttributeError):
        raise ValidationError('Sản phẩm báo cáo không hợp lệ.') from None
    if not ProductReference.objects.filter(pk=product, team_uuid=team).exists():
        raise PermissionDenied('Sản phẩm ngoài Team.')
    return load_catalog(team).redirects.get(str(product), str(product))


def unit_orders(base, qs):
    """User 01/12/2026 (ADR-0094): a GG/FB table's products come from the orders of that platform only, the same
    orders its sales column counts (webcake_reporting.apply_report_sales)."""
    unit = base.get('sales_unit')
    if not unit:
        return qs
    from .ads_units import platform_q
    return qs.filter(platform_q(unit['unit'], unit['google_staff']))


def sales_rows(base, team, period, catalog, payloads=False):
    """Only orders actually contributing to MKT; overlapping historical cells stay historical."""
    active = {(r['employee_uuid'], r['date']) for r in base['groups']['employee_date']
              if r.get('sales_origin') == 'webcake'}
    employees = {e for e, _ in active if e}
    # ADR-0122: orders counted under an Ads code count for whoever holds the code now.
    from .ads_code_fix import sources_of, target_of
    sources = sources_of(team, employees)
    # Plain values, not model instances: only what this projection and its callers read
    # (order_ids, product_unknown). Building ~3 Django objects per order was the slow part.
    # 26/11/2026: the money reads only these three shipping keys (as apply_report_sales does), and an order received
    # by webhook takes its product from the inbox payload; the whole source JSON is read only for the other orders.
    fields = ('order_id', 'date', 'amount', 'currency', 'binding__employee_uuid', 'binding__page_id',
              'source__organization_id', 'source__display_id', 'source__page_name', 'source_id',
              'source__details__normalized__version', 'source__details__normalized__shipping',
              'source__details__shipping_fee')
    rows = [SimpleNamespace(order_id=v[0], date=v[1], amount=v[2], currency=v[3],
                            binding=SimpleNamespace(employee_uuid=v[4], page_id=v[5]),
                            source=SimpleNamespace(organization_id=v[6], display_id=v[7], page_name=v[8], pk=v[9]),
                            shipping={'normalized': {'version': v[10], 'shipping': v[11]}, 'shipping_fee': v[12]})
            for v in unit_orders(base, WebcakeReportOrder.objects.filter(state='accepted', binding__reporting_enabled=True,
                binding__team_uuid=team, binding__employee_uuid__in=sources, date__range=(period[0], period[-1])))
                .values_list(*fields).iterator(chunk_size=2000)]
    inbox = {(org, str(page), display): payload for org, page, display, payload in
             WebcakeWebhookInbox.objects.filter(team_uuid=team, employee_uuid__in=sources,
                source_day__range=(period[0], period[-1])).values_list('organization_id', 'page_id', 'display_id', 'payload')}
    def inbox_key(row):
        return row.source.organization_id, str(row.binding.page_id), row.source.display_id
    needed = [row.source.pk for row in rows
              if (target_of(team, row.binding.employee_uuid), str(row.date)) in active and inbox_key(row) not in inbox]
    from .models import WebcakeSourceOrder
    details = {}
    for start in range(0, len(needed), 2000):
        details.update(WebcakeSourceOrder.objects.filter(pk__in=needed[start:start + 2000]).values_list('pk', 'details'))
    from .request_memo import remember
    rates = {month: remember(('sales-rate', str(team), month), lambda month=month: rate_config(team, month))
             for month in {str(day)[:7] for day in period}}
    for row in rows:
        eid, day = target_of(team, row.binding.employee_uuid), str(row.date)
        if (eid, day) not in active:
            continue
        key = inbox_key(row)
        payload = inbox[key] if key in inbox else details[row.source.pk]
        reference = resolve_webcake(payload, catalog)
        native, complete = sales_amount(row.amount, webcake_shipping(row.shipping))
        amount = vnd(native, row.currency, rates[day[:7]])
        # Detail views (unknown-product breakdown) also need the form payload.
        yield (row, reference, amount, complete, payload) if payloads else (row, reference, amount, complete)


def project(base, team, period, catalog):
    names = {UNKNOWN: UNKNOWN_NAME}
    cells = {}
    def cell(product, day):
        return cells.setdefault((product, day), {'key': f'{team}/{product}', 'team_uuid': team,
            'employee_uuid': product, 'date': day, 'count': None, 'value': None, 'ad_cost': None,
            'cost_complete': False, 'sales_scope_partial': True, 'ratio_applicable': False})
    def add(product, day, metric, amount):
        if amount is not None:
            c = cell(product, day)
            c[metric] = (c[metric] or 0) + (int(amount) if metric == 'count' else Decimal(amount))
    for product in base['product_costs']['rows']:
        pid = product.get('product_uuid') or UNKNOWN
        names[pid] = product['name'] if pid != UNKNOWN else UNKNOWN_NAME
        for day in product['days']:
            add(pid, day['date'], 'ad_cost', day['ad_cost'])
    for row, ref, amount, complete in sales_rows(base, team, period, catalog):
        pid, day = ref['product_uuid'] or UNKNOWN, str(row.date)
        names[pid] = ref['name'] if pid != UNKNOWN else UNKNOWN_NAME
        add(pid, day, 'count', 1)
        add(pid, day, 'value', amount)
        cell(pid, day)['sales_partial'] = cell(pid, day).get('sales_partial', False) or not complete or amount is None
    historical = []
    for r in base['groups']['employee_date']:
        if r.get('history_policy') and r.get('sales_origin') == 'sheet_history':
            for item in r.get('history_products', []):
                ref = lookup(item['name'], catalog)
                pid = ref['product_uuid'] or UNKNOWN
                names[pid] = ref['name'] if pid != UNKNOWN else UNKNOWN_NAME
                add(pid, r['date'], 'count', item['count'])
                add(pid, r['date'], 'value', item['value'])
                historical.append({**{k: r.get(k) for k in ('employee_uuid', 'employee_code', 'date', 'version', 'published_at')},
                    'product_uuid': pid, 'product': item['name'], 'count': item['count'], 'value': item['value']})
            continue
        if r.get('sales_origin') != 'webcake' and (r.get('count') is not None or r.get('value') is not None):
            add(UNKNOWN, r['date'], 'count', r.get('count'))
            add(UNKNOWN, r['date'], 'value', r.get('value'))
            historical.append({k: r.get(k) for k in ('employee_uuid', 'employee_code', 'date', 'count', 'value', 'version', 'published_at')})
    # Unassigned CPQC has no campaign labels (privacy contract); retain explicitly.
    known_by_day = {}
    for (p, d), c in cells.items():
        if c['ad_cost'] is not None:
            known_by_day.setdefault(d, []).append(c['ad_cost'])
    for target in base['groups']['date']:
        day = target['key']
        known = known_by_day.get(day, [])
        if target.get('ad_cost') is not None:
            remainder = Decimal(target['ad_cost']) - sum(known, Decimal(0))
            if remainder or not known:
                add(UNKNOWN, day, 'ad_cost', remainder)
    products = {p for p, _ in cells}
    # A published historical day with no sales is a confirmed zero, including
    # when filtering an employee whose product detail list is empty that day.
    history_days = {r['date'] for r in base['groups']['employee_date']
                    if r.get('sales_origin') == 'sheet_history' and r.get('history_policy')}
    for target in base['groups']['date']:
        if (target['key'] in history_days and target.get('count') == 0
                and target.get('value') is not None and Decimal(target['value']) == 0):
            for pid in products:
                cell(pid, target['key']).update(count=0, value=Decimal(0))
    from .report_ratios import daily_ratio_available
    rows_by_day = {}
    for r in base['groups']['employee_date']:
        rows_by_day.setdefault(r['date'], []).append(r)
    day_costs_complete = {}
    for day in map(str, period):
        source_rows = rows_by_day.get(day, [])
        unknown = cells.get((UNKNOWN, day), {})
        # An unresolved cost/order might belong to any named product. Preserve
        # its money in totals, but do not claim a complete product ratio yet.
        day_costs_complete[day] = bool(source_rows) and all(
            r.get('cost_sources_complete', r.get('cost_complete', False))
            and not r.get('ratio_scope_mismatch') for r in source_rows
        ) and not any(unknown.get(m) for m in ('count', 'value', 'ad_cost'))
    daily = []
    for pid in sorted(products, key=lambda p: (p == UNKNOWN, names[p])):
        for day in map(str, period):
            c = cell(pid, day)
            c['cost_sources_complete'] = day_costs_complete[day] and pid != UNKNOWN
            source_rows = rows_by_day.get(day, [])
            c['cost_window_complete'] = bool(source_rows) and all(r.get('cost_window_complete', False) for r in source_rows)
            c['sales_reconciled'] = bool(source_rows) and all(r.get('sales_reconciled', False) for r in source_rows)
            c['sales_confirmed_zero'] = c['sales_reconciled'] and c.get('value') == 0
            c['ratio_scope'] = 'configured_sources'
            c['ratio_applicable'] = daily_ratio_available(c)
            daily.append({**c, 'name': names[pid], 'employee_code': '',
                          **{m: format(c[m], 'f') if c[m] is not None else None for m in ('value','ad_cost')}})
    people = [{'key':f'{team}/{p}', 'team_uuid':team, 'employee_uuid':p, 'name':names[p], 'employee_code':''}
              for p in sorted(products, key=lambda p: (p == UNKNOWN, names[p]))]
    result = summarize_report(daily, people, period, {team:True}, 'facebook_sheet')
    # Refuse a silently divergent projection, including null versus confirmed zero.
    for actual, expected in zip(result['groups']['date'], base['groups']['date']):
        for metric in ('count','value','ad_cost'):
            a, b = actual.get(metric), expected.get(metric)
            if (None if a is None else Decimal(a)) != (None if b is None else Decimal(b)):
                raise ValidationError('Chưa đối chiếu được tổng sản phẩm. Tổng hợp MKT vẫn được giữ nguyên.')
    result['metrics'] = deepcopy(base['metrics'])
    result['groups']['date'] = deepcopy(base['groups']['date'])
    result['coverage'] = deepcopy(base['coverage'])
    result['issues'] = base.get('issues', [])
    result['historical_sources'] = historical
    result['webcake_sales'] = base.get('webcake_sales')
    return result


def only_row(base, employee, team, period):
    """The Team report narrowed to one person row (sums rebuilt from that row only)."""
    from .sheet_metrics import summarize_report
    people = [r for r in base['groups']['employee_uuid'] if str(r.get('employee_uuid')) == employee]
    daily = [r for r in base['groups']['employee_date'] if str(r.get('employee_uuid')) == employee]
    from .sheet_metrics import person_refs
    narrowed = summarize_report([dict(r) for r in daily], person_refs(people), period, {team: True}, base.get('source', 'facebook_sheet'))
    return {**base, **narrowed, 'product_costs': base.get('product_costs')}


def build_report(params, ctx):
    team, period, employee = parameters(params, ctx)
    q = with_unit({'team':team, 'from':str(period[0]), 'to':str(period[-1]), 'view':'product_day'}, params, ctx, team)
    if params.get('account'): q['account'] = params['account']
    if ctx['role'] == 'ads' and not ctx.get('team_read_access'):
        q['employee'] = ctx['employee_uuid']
    # A restricted Ads identity never receives a larger Team total.
    team_base = team_base_report(q, ctx)
    # Restricted Ads: the "Team" base already is exactly this employee's report.
    same = employee and q.get('employee') == employee
    from .ads_code_fix import code_targets
    if employee and not same and employee in {t for t, _, owned in code_targets(team).values() if not owned}:
        # ADR-0122: a code tab whose code nobody holds yet reads the code's own "Nhân sự mới" row of the Team table.
        base = only_row(team_base, employee, team, period)
    else:
        base = report_cpqc({**q, 'employee':employee}, ctx) if employee and not same else team_base
    result = project(base, team, period, load_catalog(team))
    allowed = ads_employee_ids(ctx)
    roster = team_base['groups']['employee_uuid']
    result['ads'] = [{'uuid':r['employee_uuid'], 'code':r['employee_code'], 'name':r['name']}
                     for r in roster if r.get('employee_uuid') in allowed]
    result['team_metrics'] = dict(team_base['metrics'])
    result['selected_employee'] = employee
    result['team_uuid'] = team
    result['definitions'] = ''
    from .mkt_sales_display import project_products
    # Every scaled cell above is a fresh object owned by this result: no deep copy needed.
    return project_products(result, copy=False)


# What the product screen (ProductReportWorkspace → CRMAdsLedger, rankSales) reads.
SCREEN_ROW = ('key', 'date', 'count', 'value', 'ad_cost', 'name', 'employee_code', 'employee_uuid',
              'cost_complete', 'ratio_applicable')
SCREEN_TOP = ('source', 'metrics', 'team_metrics', 'issues', 'ads', 'selected_employee', 'team_uuid', 'sales_display')


def screen_payload(result):
    """Response trim only; the numbers are the ones build_report produced."""
    out = {k: result[k] for k in SCREEN_TOP if k in result}
    groups = result.get('groups', {})
    out['groups'] = {name: [{k: row[k] for k in SCREEN_ROW if k in row} for row in groups.get(name, [])]
                     for name in ('employee_uuid', 'employee_date', 'date')}
    if 'coverage' in result:
        out['coverage'] = {'metrics': result['coverage'].get('metrics', {})}
    return out


class ProductReportView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    @micro_cached(seconds=10)  # 26/11 load test: tab clicks repeat the same read within seconds
    @cached_report(ttl=600, max_bytes=4 * 1024 * 1024, stale_ttl=STALE_SECONDS, shared=True)
    def get(self, request):
        return Response(screen_payload(build_report(request.query_params, request.auth)))


def order_ids(params, ctx):
    team, period, employee = parameters(params, ctx)
    pid = product_filter(params.get('report_product'), team)
    q = with_unit({'team':team, 'from':str(period[0]), 'to':str(period[-1])}, params, ctx, team)
    if employee: q['employee'] = employee
    base = report_cpqc(q, ctx)
    return [row.order_id for row, ref, _, _ in sales_rows(base, team, period, load_catalog(team))
            if row.order_id and (ref['product_uuid'] or UNKNOWN) == pid]


class ProductSourcesView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    @cached_report
    def get(self, request):
        team, period, employee = parameters(request.query_params, request.auth)
        pid = product_filter(request.query_params.get('report_product'), team)
        try:
            page = int(request.query_params.get('page', 1))
            if page < 1: raise ValueError()
        except ValueError:
            raise ValidationError('Trang không hợp lệ.') from None
        q = with_unit({'team':team, 'from':str(period[0]), 'to':str(period[-1]), 'view':'product_day'}, request.query_params, request.auth, team)
        if employee: q['employee'] = employee
        if request.query_params.get('account'): q['account'] = request.query_params['account']
        base = report_cpqc(q, request.auth)
        catalog = load_catalog(team)
        if request.query_params.get('kind') == 'history':
            from .mkt_sales_display import scale_value
            rows = [r for r in project(base, team, period, catalog)['historical_sources']
                    if r.get('product_uuid', UNKNOWN) == pid]
            for r in rows: scale_value(r)  # same 90% display as the product table
            return Response({'count':len(rows), 'rows':rows[(page-1)*50:page*50]})
        refs = [{'uuid':r['employee_uuid']} for r in base['groups']['employee_uuid'] if r.get('employee_uuid')]
        _, _, _, traces = converted(team, period[0], period[-1], refs, include_traces=True,
            nonzero_only=True, account_uuid=base.get('selected_account'))
        rows = []
        resolved = {}
        for (eid,day), entries in traces.items():
            if day in base.get('historical_periods', []):
                continue
            for entry in entries:
                if entry.get('manual'): continue  # ADR-0112: typed costs are not campaigns
                if entry['name'] not in resolved: resolved[entry['name']] = resolve_campaign(entry['name'], catalog)
                if (resolved[entry['name']]['product_uuid'] or UNKNOWN) == pid:
                    rows.append({**entry,'employee_uuid':eid,'date':day})
        rows.sort(key=lambda r:(r['date'],r['employee_uuid'],r['account_id'],r['campaign_id']))
        return Response({'count':len(rows),'rows':rows[(page-1)*50:page*50],
            'unassigned_ad_cost':base.get('unassigned_ad_cost') if pid == UNKNOWN else None})
