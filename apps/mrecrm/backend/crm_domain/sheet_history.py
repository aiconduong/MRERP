"""Explicit historical report publications; never manufacture transactional orders."""
import hashlib
import json
from collections import defaultdict
from copy import deepcopy
from datetime import timedelta
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from .models import Audit, ImportBatch, SheetDay, WriteLock
from .sheet_metrics import baseline, dates, summarize_report, writer
from .services import Conflict

POLICY = 'sheet-history-gross-v1'


def amount(value):
    try:
        n = Decimal(str(value))
        if not n.is_finite() or n < 0 or n >= Decimal('1e18') or n.as_tuple().exponent < -6:
            raise ValueError()
        return format(n, 'f')
    except (ValueError, TypeError, InvalidOperation):
        raise ValidationError('Số tiền lịch sử không hợp lệ.') from None


def prepare(payload, ctx):
    writer(ctx)
    team = payload['team_uuid']
    if team not in {t['uuid'] for t in ctx['teams']}:
        raise PermissionDenied('Team ngoài phạm vi hiện tại.')
    period = dates(*payload['period'])
    if period[-1] >= timezone.localdate():
        raise ValidationError('Chỉ công bố lịch sử đã kết thúc ngày.')
    if not payload.get('source') or payload.get('sheet_sales_factor') != '0.9':
        raise ValidationError('Thiếu nguồn và căn cứ doanh số trước hệ số.')
    from .campaign_identity import source_references
    refs = source_references([e for e in ctx['employees'] if e['team_uuid'] == team])
    codes = defaultdict(dict)
    for e in refs:
        codes[e['code'].strip().upper()][e['uuid']] = e
    # An operational publication may carry an explicitly confirmed legacy code.
    # It never changes ERP identity or silently overrides an existing binding.
    employees = {e['uuid']: e for e in ctx['employees'] if e['team_uuid'] == team}
    for alias in payload.get('confirmed_employee_mappings', []):
        code = str(alias['code']).strip().upper()
        uid = alias['employee_uuid']
        if not code or uid not in employees or not alias.get('reason'):
            raise ValidationError('Liên kết nhân sự lịch sử thiếu xác nhận hoặc ngoài Team.')
        if codes.get(code) and set(codes[code]) != {uid}:
            raise ValidationError('Liên kết lịch sử xung đột mã nhân sự hiện tại.')
        codes[code][uid] = {**employees[uid], 'code': code}
    days = {str(d): [] for d in period}
    seen = set()
    for row in payload['cells']:
        day, code = row['date'], row['employee_code'].strip().upper()
        matches = codes.get(code, {})
        if day not in days or len(matches) != 1:
            raise ValidationError(f'Ngày hoặc mã nhân sự chưa khớp duy nhất: {code}, {day}.')
        ref = next(iter(matches.values()))
        key = (day, ref['uuid'])
        if key in seen:
            raise ValidationError('Trùng ô nhân sự/ngày.')
        seen.add(key)
        count = row['count']
        if isinstance(count, bool) or not isinstance(count, int) or count < 0:
            raise ValidationError('Số đơn phải là số nguyên không âm.')
        products = []
        for p in row['products']:
            if isinstance(p['count'], bool) or not isinstance(p['count'], int) or p['count'] < 0:
                raise ValidationError('Số đơn sản phẩm không hợp lệ.')
            products.append({'name': str(p['name']).strip(), 'count': p['count'], 'value': amount(p['value'])})
        value, cost = amount(row['value']), amount(row['ad_cost'])
        if sum(p['count'] for p in products) != count or sum((Decimal(p['value']) for p in products), Decimal(0)) != Decimal(value):
            raise ValidationError('Tổng sản phẩm không khớp doanh số/số đơn nhân sự.')
        details = []
        for d in payload['cost_details']:
            if d['date'] == day and d['employee_code'].strip().upper() == code:
                details.append({k: d[k] for k in ('product', 'account_name', 'rate', 'spend', 'note', 'source_row')} | {'ad_cost': amount(d['ad_cost'])})
        if sum((Decimal(d['ad_cost']) for d in details), Decimal(0)) != Decimal(cost):
            raise ValidationError('Tổng chi phí chi tiết không khớp nhân sự.')
        days[day].append({'employee_uuid': ref['uuid'], 'employee_code': code, 'name': ref['name'],
            'count': count, 'value': value, 'ad_cost': cost, 'history_policy': POLICY,
            'history_ad_cost': cost, 'history_value': value, 'history_count': count,
            'history_products': products, 'history_costs': details})
    owners = [{p['employee_uuid'] for p in ps} for ps in days.values()]
    if not owners or not owners[0] or any(s != owners[0] for s in owners):
        raise ValidationError('Mỗi ngày phải có đầy đủ cùng danh sách nhân sự, kể cả số 0.')
    # Detail rows not represented by an aggregate must never disappear silently.
    keys = {(r['employee_code'].strip().upper(), r['date']) for r in payload['cells']}
    if any((d['employee_code'].strip().upper(), d['date']) not in keys for d in payload['cost_details']):
        raise ValidationError('Chi phí có dòng ngoài phạm vi tổng hợp.')
    return days


def publish(payload, ctx, *, expected_baseline, reason):
    """Operational import with optimistic baseline, immutable evidence and repeat safety."""
    days = prepare(payload, ctx)
    team = payload['team_uuid']
    period = dates(*payload['period'])
    digest = hashlib.sha256(json.dumps([POLICY, team, days, payload['source']], sort_keys=True).encode()).hexdigest()
    if not reason or len(reason) > 2000:
        raise ValidationError('Cần lý do công bố lịch sử.')
    with transaction.atomic():
        WriteLock.objects.select_for_update().get(pk=1)
        old = ImportBatch.objects.filter(kind='sheet_metrics', sha256=digest, committed_at__isnull=False).first()
        if old:
            if all(SheetDay.objects.filter(team_uuid=team, date=d, batch=old).exists() for d in period):
                return old
            raise Conflict('Bản cũ đã được thay thế; không phát hành lại ngầm.')
        current = baseline(team, period)
        if current != expected_baseline:
            raise Conflict('Lịch sử đã thay đổi; kiểm tra lại trước khi ghi.')
        from .models import ProductReference
        from .product_mapping import load_catalog, lookup, key as product_key
        catalog = load_catalog(team)
        names = {p['name'] for rows in days.values() for r in rows for p in r['history_products']}
        names.update(d['product'] for rows in days.values() for r in rows for d in r['history_costs'])
        for name in sorted(names):
            if not name:
                continue
            ref = lookup(name, catalog)
            if ref['reason'] == 'ambiguous_alias':
                raise ValidationError('Sản phẩm Sheet có tên ghép mơ hồ: ' + name)
            if ref['product_uuid']:
                continue
            if len(name) > 200 or len(product_key(name)) > 200:
                raise ValidationError('Tên sản phẩm lịch sử vượt giới hạn.')
            product, created = ProductReference.objects.get_or_create(team_uuid=team, name_key=product_key(name),
                defaults={'name': name, 'evidence': {'source': payload['source'], 'purpose': POLICY}})
            if created:
                Audit.objects.create(actor_uuid=ctx['employee_uuid'], action='product.history.reference',
                    kind='product_reference', object_uuid=product.pk, after={'name': name, 'source': payload['source']}, reason=reason)
            catalog = load_catalog(team)
        previous = list(SheetDay.objects.filter(team_uuid=team, date__in=period).values('date', 'batch_id', 'people'))
        now = timezone.now()
        batch = ImportBatch.objects.create(kind='sheet_metrics', actor_uuid=ctx['employee_uuid'],
            filename='Historical Sheet publication', storage_key='', sha256=digest,
            expires_at=now + timedelta(days=90), team_uuids=[team], baseline=current,
            committed_at=now, result={'history_policy': POLICY, 'from': str(period[0]), 'to': str(period[-1]),
                'source': payload['source'], 'sales_basis': 'gross-before-90-percent', 'reason': reason,
                'confirmed_employee_mappings': payload.get('confirmed_employee_mappings', []),
                'days': days, 'previous': json.loads(json.dumps(previous, default=str))})
        for day, people in days.items():
            for person in people:
                person['sources'] = {s: {'batch_uuid': str(batch.pk), 'published_at': now.isoformat()} for s in ('orders', 'costs')}
            SheetDay.objects.update_or_create(team_uuid=team, date=day, defaults={'batch': batch, 'people': people})
        Audit.objects.create(actor_uuid=ctx['employee_uuid'], action='sheet.history.publish', kind='sheet_metrics',
            object_uuid=batch.pk, before=current, after={'sha256': digest, 'from': str(period[0]), 'to': str(period[-1]), 'policy': POLICY}, reason=reason)
        from .report_publication import record_publication
        record_publication('sheet', batch.pk, period[0], period[-1])
        return batch


def apply(base, sheet, params, team, period):
    """Replace only explicitly published historical days; later live values remain live."""
    covered = {str(d) for d in SheetDay.objects.filter(team_uuid=team, date__in=period,
        batch__result__history_policy=POLICY).values_list('date', flat=True)}
    if not covered:
        return base
    historical = {(r['employee_uuid'], r['date']): r for r in sheet['groups']['employee_date']
                  if r.get('history_policy') == POLICY and r['date'] in covered}
    # Rows below only get top-level keys set or removed: a shallow copy per row keeps `base`
    # untouched without a deepcopy of every nested list (~0.14 s on EDU, 23/11/2026).
    # A row object listed twice keeps the old deepcopy behaviour.
    rows = base['groups']['employee_date']
    daily = [dict(r) for r in rows] if len({id(r) for r in rows}) == len(rows) else deepcopy(rows)
    account = next((a['name'] for a in base.get('accounts', []) if a['uuid'] == params.get('account')), None)
    for r in daily:
        if r['date'] not in covered:
            continue
        h = historical.get((r['employee_uuid'], r['date']))
        for key in ('sales_overlap_pending', 'sales_partial', 'history_products', 'history_costs'):
            r.pop(key, None)
        r.update(count=None, value=None, ad_cost=None, sales_origin='sheet_history',
                 ratio_applicable=False, sales_scope_partial=False, sales_reconciled=False,
                 sales_confirmed_zero=False, cost_complete=False, cost_sources_complete=False)
        if h:
            details = [d for d in h['history_costs'] if account is None or d['account_name'] == account]
            r.update(count=h['history_count'], value=h['history_value'],
                ad_cost=format(sum((Decimal(d['ad_cost']) for d in details), Decimal(0)), 'f'),
                history_products=h['history_products'], history_costs=details,
                version=h['version'], published_at=h['published_at'],
                history_policy=POLICY, sales_reconciled=True, sales_partial=False,
                sales_confirmed_zero=Decimal(h['history_value']) == 0,
                cost_complete=True, cost_sources_complete=True, cost_window_complete=True,
                ratio_applicable=account is None, ratio_scope='configured_sources',
                reconciliation_reason=[], reconciliation_run=None, reconciliation_checked_at=h['published_at'])
    people = [{k: r[k] for k in ('key', 'employee_uuid', 'team_uuid', 'employee_code', 'name')}
              for r in base['groups']['employee_uuid']]
    result = {**base, **summarize_report(daily, people, period, {team: True}, base['source'])}
    result['historical_periods'] = sorted(covered)
    result['definitions'] = 'Ngày lịch sử đã xác nhận dùng số Sheet trước hệ số; ngày ngoài phạm vi tiếp tục dùng nguồn đồng bộ.'
    if result.get('webcake_sales'):
        result['webcake_sales'] = {**result['webcake_sales'], 'overlap_pending': [r for r in result['webcake_sales'].get('overlap_pending', []) if r['date'] not in covered]}
    result['unassigned_ad_cost'] = format(sum((Decimal(r['ad_cost']) for r in daily if not r['employee_uuid'] and r['ad_cost'] is not None), Decimal(0)), 'f')
    if 'product_costs' in base:
        result['product_costs'] = cost_projection(base['product_costs'], daily, covered, team, period)
    return result


def cost_projection(old, daily, covered, team, period):
    from .product_mapping import load_catalog, lookup
    catalog = load_catalog(team)
    details = [deepcopy(d) for d in old['details'] if d['date'] not in covered]
    for r in daily:
        for d in r.get('history_costs', []):
            ref = lookup(d['product'], catalog)
            details.append({'date': r['date'], 'product': ref['name'], 'product_uuid': ref['product_uuid'],
                'employee_uuid': r['employee_uuid'], 'employee_code': r['employee_code'], 'employee_name': r['name'],
                'ad_cost': d['ad_cost'], 'rate': d['rate'], 'currency': None, 'note': 'AGENCY', 'ads_spend': d['spend'], 'account_name': d['account_name'],
                'source': 'sheet_history', 'source_row': d['source_row'], 'version': r['version']})
    sums = defaultdict(lambda: Decimal(0))
    for d in details:
        sums[(d['product_uuid'], d['product'], d['date'])] += Decimal(d['ad_cost'])
    days = []
    for day in map(str, period):
        cells = [r for r in daily if r['date'] == day and r['employee_uuid']]
        known = [Decimal(r['ad_cost']) for r in cells if r['ad_cost'] is not None]
        days.append({'date': day, 'ad_cost': format(sum(known, Decimal(0)), 'f') if known else None,
                     'complete': bool(known) and all(r.get('cost_complete') for r in cells if r['ad_cost'] is not None)})
    rows = []
    for pid, name in sorted({(p, n) for p, n, _ in sums}, key=lambda v: v[1]):
        cells = [{'date': d['date'], 'ad_cost': format(sums[(pid, name, d['date'])], 'f')
                  if (pid, name, d['date']) in sums or d['complete'] else None} for d in days]
        rows.append({'product_uuid': pid, 'name': name, 'days': cells,
                     'ad_cost': format(sum((Decimal(c['ad_cost']) for c in cells if c['ad_cost'] is not None), Decimal(0)), 'f')})
    return {'rows': rows, 'days': days, 'details': details,
            'ad_cost': format(sum((Decimal(d['ad_cost']) for d in days if d['ad_cost'] is not None), Decimal(0)), 'f'),
            'complete': all(d['complete'] for d in days)}
