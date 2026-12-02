"""What sits in "Chưa xác định sản phẩm", grouped so accounting can reconcile it.

Read-only breakdown of the same projection as the product report. Every amount
comes from the sources the report already sums, so the groups add up exactly to
the report's unknown row; a remainder (e.g. cost not yet assigned to a person)
is shown as its own group, never silently dropped. Leaders/CEO may add the raw
name as an alias of an existing product (audited, Team-scoped).
"""
from decimal import Decimal
from uuid import UUID

from django.db import transaction
from drf_spectacular.utils import extend_schema, OpenApiTypes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .campaigns import allowed_team
from .cpqc import report_cpqc, converted
from .models import Audit, ProductReference, WriteLock
from .product_mapping import (PLACEHOLDERS, PURCHASE, product_name_fields, campaign_body, campaign_candidate, key, load_catalog,
                              resolve_campaign, webcake_evidence)
from .product_report import UNKNOWN, parameters, project, sales_rows, team_base_report, with_unit
from .report_cache import cached_report

REASONS = {
    'unknown_product': 'Tên sản phẩm chưa có trong danh mục',
    'explicit_product_unmapped': 'Tên sản phẩm chưa có trong danh mục',
    'ambiguous_alias': 'Tên trùng với nhiều sản phẩm trong danh mục',
    'multiple_selections': 'Khách chọn nhiều gói',
    'conflicting_product_fields': 'Các trường sản phẩm trên form mâu thuẫn',
    'missing_selection': 'Form không có trường sản phẩm',
    'combo_primary_unknown': 'Đơn combo, chưa xác định sản phẩm chính',
    'invalid_campaign_format': 'Tên campaign sai mẫu MÃNV-VIT-SẢN PHẨM',
    'unrecognized_campaign_suffix': 'Không đọc được tên sản phẩm trong tên campaign',
    'sheet_no_product': 'Doanh số từ Sheet, không có chi tiết sản phẩm',
    'unassigned_cost': 'Chi phí chưa gán nhân sự hoặc chưa có tên campaign',
}
ASSIGNABLE = {'unknown_product', 'explicit_product_unmapped'}


def _money(value):
    return format(value, 'f')


def _raw_order_product(payload):
    explicit, choices = webcake_evidence(payload or {})
    for _, value in explicit:
        if isinstance(value, str) and key(value) not in PLACEHOLDERS:
            return ' '.join(value.split())[:200]
    if choices:
        return ' / '.join(' '.join(v.split('=', 1)[0].split()) for _, v in choices)[:200]
    named = product_name_fields(payload or {})  # Trend forms (01/12/2026)
    return named[0][1][:200] if len(named) == 1 else ''


def _group(groups, raw, reason, count, amount, row):
    g = groups.setdefault((raw, reason), {'raw': raw, 'reason_code': reason, 'reason': REASONS[reason],
                                           'assignable': reason in ASSIGNABLE and bool(raw),
                                           'count': 0, 'amount': Decimal(0), 'rows': []})
    g['count'] += count
    g['amount'] += amount
    g['rows'].append(row)


def _finish(groups, factor=None):
    """factor: the product table's sales display factor (90%); gross order values are kept alongside."""
    out = sorted(groups.values(), key=lambda g: (-g['amount'], g['raw']))
    for g in out:
        if factor is not None:
            g['gross'] = _money(g['amount'])
            g['amount'] = _money(g['amount'] * factor)
            for r in g['rows']:
                r['gross'] = r['amount']
                r['amount'] = _money(Decimal(r['amount']) * factor)
        else:
            g['amount'] = _money(g['amount'])
        g['rows'].sort(key=lambda r: (r.get('date') or '', r.get('label') or ''))
    return out


def breakdown(params, ctx):
    team, period, employee = parameters(params, ctx)
    # Prod 01/12/2026: keep the GG/FB unit, as the product table does, or a GG popup shows the FB numbers.
    q = with_unit({'team': team, 'from': str(period[0]), 'to': str(period[-1]), 'view': 'product_day'}, params, ctx, team)
    if params.get('account'):
        q['account'] = params['account']
    if ctx['role'] == 'ads' and not ctx.get('team_read_access'):
        q['employee'] = ctx['employee_uuid']
    base = report_cpqc({**q, 'employee': employee}, ctx) if employee else team_base_report(q, ctx)
    catalog = load_catalog(team)
    projection = project(base, team, period, catalog)
    unknown_cells = [r for r in projection['groups']['employee_date'] if r['employee_uuid'] == UNKNOWN]
    report = {m: sum((Decimal(r[m]) for r in unknown_cells if r.get(m) is not None), Decimal(0))
              for m in ('value', 'ad_cost')}
    report_count = sum(int(r['count']) for r in unknown_cells if r.get('count') is not None)
    people = {e['uuid']: e.get('code', '') for e in ctx.get('performance_employees', ctx['employees'])}

    # Sales: Webcake orders that resolved to no product.
    sales = {}
    for row, ref, amount, _, payload in sales_rows(base, team, period, catalog, payloads=True):
        if ref['product_uuid']:
            continue
        reason = ref['reason'] if ref['reason'] in REASONS else 'unknown_product'
        raw = _raw_order_product(payload)
        source = row.source
        _group(sales, raw, reason, 1, Decimal(amount or 0), {
            'kind': 'order', 'label': f"WC-{source.display_id}" if source.display_id else 'Đơn Webcake',
            'detail': source.page_name or '', 'employee': people.get(str(row.binding.employee_uuid), ''),
            'date': str(row.date), 'amount': _money(Decimal(amount or 0)), 'order_id': str(row.order_id or '')})
    # Sales: Sheet days (current or historical) without a product split.
    for item in projection['historical_sources']:
        if item.get('product_uuid', UNKNOWN) != UNKNOWN or item.get('value') is None:
            continue
        raw = item.get('product') or ''
        reason = 'unknown_product' if raw else 'sheet_no_product'
        value = Decimal(item['value'])
        _group(sales, raw, reason, int(item.get('count') or 0), value, {
            'kind': 'sheet', 'label': 'Sheet', 'detail': 'Bản đã công bố' if item.get('version') else '',
            'employee': item.get('employee_code', ''), 'date': item.get('date'), 'amount': _money(value)})

    # Cost: campaigns of assigned people whose name maps to no product.
    costs = {}
    refs = [{'uuid': r['employee_uuid']} for r in base['groups']['employee_uuid'] if r.get('employee_uuid')]
    _, _, _, traces = converted(team, period[0], period[-1], refs, include_traces=True, nonzero_only=True,
                                account_uuid=base.get('selected_account'))
    resolved = {}
    for (eid, day), entries in traces.items():
        if day in base.get('historical_periods', []):
            continue
        for entry in entries:
            if entry.get('manual'):
                continue  # ADR-0112: a typed cost names its product
            name = entry['name']
            if name not in resolved:
                resolved[name] = resolve_campaign(name, catalog)
            ref = resolved[name]
            if ref['product_uuid']:
                continue
            reason = ref['reason'] if ref['reason'] in REASONS else 'unknown_product'
            raw = campaign_candidate(name) or ('' if reason == 'invalid_campaign_format' else campaign_body(name))
            amount = Decimal(entry['amount'])
            _group(costs, raw, reason, 1, amount, {
                'kind': 'campaign', 'label': name, 'detail': entry.get('account_id', ''),
                'employee': people.get(eid, ''), 'date': day, 'amount': _money(amount)})
    traced = sum((g['amount'] for g in costs.values()), Decimal(0))
    remainder = report['ad_cost'] - traced
    if remainder:
        # Same remainder the report keeps: cost without a person or campaign label (privacy contract).
        _group(costs, '', 'unassigned_cost', 0, remainder, {
            'kind': 'unassigned', 'label': 'Chi phí chưa gán', 'detail': '', 'employee': '',
            'date': '', 'amount': _money(remainder)})
    sales_total = sum((g['amount'] for g in sales.values()), Decimal(0))
    sales_count = sum(g['count'] for g in sales.values())
    can_assign = ctx['role'] == 'ceo' or (ctx['role'] == 'leader' and (
        not ctx.get('team_read_access') or team in {t['uuid'] for t in ctx.get('write_teams', [])}))
    products = list(ProductReference.objects.filter(team_uuid=team).order_by('name').values('uuid', 'name', 'version')) if can_assign else []
    from .mkt_sales_display import PRODUCT_POLICY
    factor = Decimal('0.9')  # same display as the product table (mkt_sales_display.project_products)
    return {
        'team': team, 'from': str(period[0]), 'to': str(period[-1]), 'sales_display': {'policy': PRODUCT_POLICY, 'factor': str(factor)},
        'report': {'count': report_count, 'value': _money(report['value'] * factor), 'gross': _money(report['value']),
                   'ad_cost': _money(report['ad_cost'])},
        'sales': {'count': sales_count, 'amount': _money(sales_total * factor), 'gross': _money(sales_total),
                  'groups': _finish(sales, factor),
                  'matches': sales_total == report['value'] and sales_count == report_count},
        'costs': {'count': sum(g['count'] for g in costs.values()), 'amount': _money(report['ad_cost']),
                  'groups': _finish(costs), 'matches': True},
        'can_assign': can_assign,
        'products': [{'uuid': str(p['uuid']), 'name': p['name'], 'version': p['version']} for p in products],
    }


class UnknownProductView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    @cached_report(max_bytes=4 * 1024 * 1024)
    def get(self, request):
        return Response(breakdown(request.query_params, request.auth))


class ProductAliasView(APIView):
    """Add one raw name as an alias of an existing product of the Team (Leader of the Team or CEO)."""
    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        ctx = request.auth
        data = request.data if isinstance(request.data, dict) else {}
        if set(data) != {'team', 'product', 'alias', 'version'}:
            raise ValidationError('Thiếu thông tin gán sản phẩm.')
        team = allowed_team(ctx, data.get('team'))
        if not (ctx['role'] == 'ceo' or (ctx['role'] == 'leader' and (
                not ctx.get('team_read_access') or team in {t['uuid'] for t in ctx.get('write_teams', [])}))):
            raise PermissionDenied('Chỉ Leader của Team hoặc CEO được gán sản phẩm.')
        alias = ' '.join(str(data.get('alias') or '').split())
        if not alias or len(alias) > 200 or key(alias) in PLACEHOLDERS or PURCHASE.match(alias):
            raise ValidationError('Tên gán không hợp lệ.')
        try:
            product = UUID(str(data.get('product')))
        except ValueError:
            raise ValidationError('Sản phẩm không hợp lệ.') from None
        if type(data.get('version')) is not int:
            raise ValidationError('Thiếu phiên bản sản phẩm.')
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            row = ProductReference.objects.select_for_update().filter(pk=product, team_uuid=team).first()
            if row is None:
                raise PermissionDenied('Sản phẩm ngoài Team.')
            if row.version != data['version']:
                return Response({'detail': 'Sản phẩm vừa được sửa. Tải lại rồi gán lại.'}, status=409)
            wanted = key(alias)
            if wanted in {key(row.name), *(key(a) for a in row.aliases)}:
                return Response({'uuid': str(row.pk), 'version': row.version, 'aliases': row.aliases})
            for other in ProductReference.objects.filter(team_uuid=team).exclude(pk=row.pk):
                if wanted in {key(other.name), *(key(a) for a in other.aliases)}:
                    raise ValidationError('Tên này đang thuộc một sản phẩm khác của Team.')
            before = {'aliases': row.aliases, 'version': row.version}
            row.aliases = [*row.aliases, alias]
            row.version += 1
            row.evidence = {'reason': 'Gán từ bảng Chưa xác định sản phẩm', 'actor': ctx['employee_uuid'], 'type': 'leader_alias'}
            row.save(update_fields=['aliases', 'version', 'evidence', 'updated_at'])
            Audit.objects.create(actor_uuid=ctx['employee_uuid'], action='product.reference.aliases', kind='product',
                                 object_uuid=row.pk, before=before,
                                 after={'aliases': row.aliases, 'version': row.version, 'team': team},
                                 reason='Gán từ bảng Chưa xác định sản phẩm')
        return Response({'uuid': str(row.pk), 'version': row.version, 'aliases': row.aliases})
