"""Statistics-only sales overlay; reward rankings retain their published source."""
from decimal import Decimal

from .campaigns import allowed_team
from .models import CompanyOrderSource
from .sheet_metrics import dates, summarize_report


from .sales_amount import rate_config, sales_amount, vnd


def apply_combo_sales(base, params, ctx):
    team = allowed_team(ctx, params.get('team'))
    period = dates(params.get('from'), params.get('to'))
    sources = CompanyOrderSource.objects.filter(
        state='accepted', order__isnull=False, team_uuid=team, date__in=period)
    if params.get('employee'):
        sources = sources.filter(employee_uuid=params['employee'])
    people = {p['key']: {k: p[k] for k in
              ('key', 'team_uuid', 'employee_uuid', 'name', 'employee_code')}
              for p in base['groups']['employee_uuid']}
    refs = {e['uuid']: e for e in ctx.get('performance_employees', ctx['employees'])}
    team_name = next(t['name'] for t in ctx['teams'] if t['uuid'] == team)
    rates = {month: rate_config(team, month) for month in {str(d)[:7] for d in period}}
    fx = rates[str(period[0])[:7]]
    totals = {}
    for source in sources:
        employee = str(source.employee_uuid)
        key = f'{team}/{employee}'
        ref = refs.get(employee, {})
        people.setdefault(key, {'key': key, 'team_uuid': team, 'employee_uuid': employee,
                               'name': ref.get('name', 'Nhân sự lưu trong lịch sử') + ' · ' + team_name,
                               'employee_code': ref.get('code', '')})
        cell = totals.setdefault((key, str(source.date)), {'count': 0, 'priced_count': 0, 'value': Decimal(0)})
        cell['count'] += 1
        price = source.pricing
        if price.get('amount') is not None and vnd(Decimal(0), price.get('currency'), rates[str(source.date)[:7]]) is not None:
            native, complete = sales_amount(price['amount'], price.get('shipping'))
            cell['priced_count'] += int(complete)
            cell['value'] += vnd(native, price['currency'], rates[str(source.date)[:7]])
            cell['has_amount'] = True
    existing = {(r['key'], r['date']): r for r in base['groups']['employee_date']}
    daily = []
    for key, identity in people.items():
        for day in period:
            date = str(day)
            sales = totals.get((key, date))
            row = {**identity, **existing.get((key, date), {'ad_cost': None, 'cost_complete': False}),
                   'date': date, 'count': sales['count'] if sales else None,
                   'value': format(sales['value'], 'f') if sales and sales.get('has_amount') else None,
                   'priced_count': sales['priced_count'] if sales else 0,
                   'sales_partial': True, 'ratio_applicable': False}
            daily.append(row)
    result = summarize_report(daily, list(people.values()), period, {team: True}, base['source'])
    for rows in result['groups'].values():
        for row in rows:
            row.update(sales_partial=True, ratio_applicable=False)
    result['metrics'].update(sales_partial=True, ratio_applicable=False)
    result['coverage']['complete'] = False
    result['sales_fx'] = dict(fx)
    result['sales_source'] = 'accepted_company_orders'
    result['definitions'] = 'Doanh số từ tiền hàng + ship của đơn đã nhập; tỷ giá theo Team/tháng.'
    for key in ('issues', 'source_signature', 'accounts', 'selected_account', 'product_costs'):
        if key in base:
            result[key] = base[key]
    return result


def report_combo_cpqc(params, ctx):
    from .cpqc import report_cpqc
    return apply_combo_sales(report_cpqc(params, ctx), params, ctx)
