"""Explicit read-only preview on the real statistics table; never publishes test money."""
from copy import deepcopy
from decimal import Decimal
from django.db.models import Sum, Count
from rest_framework.exceptions import ValidationError, PermissionDenied
from .models import WebcakeTestReceipt
from .webcake_test import scoped_config
from .sheet_metrics import dates, summarize_report


def apply_test_sales(base, params, ctx):
    c = scoped_config(ctx)
    if params.get('team') != c['team_uuid']:
        raise PermissionDenied()
    if params.get('view') not in (None, '', 'employee_day', 'employee_uuid'):
        raise ValidationError('Bản thử dùng bảng nhân sự.')
    result = deepcopy(base)
    period = dates(params.get('from'), params.get('to'))
    entries = WebcakeTestReceipt.objects.filter(page_id=c['page_id'], employee_uuid=c['employee_uuid'],
        team_uuid=c['team_uuid'], date__in=period, state='accepted')
    if params.get('employee') and params['employee'] != c['employee_uuid']:
        entries = entries.none()
    totals = list(entries.values('date').annotate(sales=Sum('amount'), orders=Count('pk')))
    if totals:
        people = [{k:r[k] for k in ('key','team_uuid','employee_uuid','name','employee_code')}
                  for r in result['groups']['employee_uuid']]
        identity = next((p for p in people if p['employee_uuid'] == c['employee_uuid']),None)
        if identity is None:
            identity = dict(key=c['team_uuid']+'/'+c['employee_uuid'], team_uuid=c['team_uuid'],
                employee_uuid=c['employee_uuid'], name=c['employee_code'], employee_code=c['employee_code'])
            people.append(identity)
        daily = result['groups']['employee_date']
        for day in period:
            if not any(r['key']==identity['key'] and r['date']==str(day) for r in daily):
                daily.append({**identity,'date':str(day),'value':None,'count':None,'ad_cost':None,'cost_complete':False})
        for part in totals:
            row = next(r for r in daily if r['key']==identity['key'] and r['date']==str(part['date']))
            row['value'] = str(Decimal(row['value'] or '0') + part['sales'])
            row['count'] = (row['count'] or 0) + part['orders']
        summary = summarize_report(daily, people, period, {c['team_uuid']: True},base['source'])
        result.update(summary)
    result['test_preview'] = {'employee_code':c['employee_code'],'order_count':sum(r['orders'] for r in totals),
        'sales':str(sum((r['sales'] for r in totals),Decimal(0))),'currency':'VND'}
    # Test revenue must not look like a verified advertising efficiency metric.
    result['metrics']['ratio_applicable'] = False
    for rows in result['groups'].values():
        for row in rows:
            row['ratio_applicable'] = False
    return result
