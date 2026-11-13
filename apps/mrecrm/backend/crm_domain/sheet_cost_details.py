"""Separate Sheet cost detail snapshots. No recalculation of copied CPQC."""
import csv
import hashlib
import io
from collections import defaultdict
from datetime import datetime
from decimal import Decimal

from django.db import transaction
from rest_framework.exceptions import PermissionDenied
from .models import SheetCostSnapshot, WriteLock


def import_details(tsv, *, team, employees, year, source, observed_at):
    codes = {}
    for person in employees:
        if person['team_uuid'] == team:
            codes.setdefault(person['code'], []).append(person)
    rows = []
    for index, cells in enumerate(csv.reader(io.StringIO(tsv), delimiter='\t'), 1):
        if not any(cells):
            continue
        if len(cells) != 8 or len(codes.get(cells[2], [])) != 1:
            raise ValueError(f'Invalid columns or ambiguous ERP code at row {index}')
        day, product, code, note, amount, rate, spend, account = cells
        def number(value):
            result = Decimal(value.strip().replace('.', '').replace(',', '.'))
            if not result.is_finite() or result < 0:
                raise ValueError(f'Invalid amount at row {index}')
            return str(result)
        employee = codes[code][0]
        if not product.strip():
            raise ValueError(f'Missing product at row {index}')
        rows.append({'date': datetime.strptime(f'{day}/{year}', '%d/%m/%Y').date().isoformat(),
                     'product': product, 'employee_uuid': employee['uuid'], 'employee_code': code,
                     'employee_name': employee['name'], 'note': note, 'ad_cost': number(amount),
                     'rate': number(rate), 'ads_spend': number(spend), 'account_name': account, 'currency': '', 'source_row': index})
    if not rows:
        raise ValueError('No detail rows')
    digest = hashlib.sha256(('sheet-cost-detail-v2\n' + tsv).encode()).hexdigest()
    with transaction.atomic():
        WriteLock.objects.select_for_update().get(pk=1)
        snapshot, _ = SheetCostSnapshot.objects.get_or_create(team_uuid=team, sha256=digest,
            defaults={'source': source, 'observed_at': observed_at, 'rows': rows})
    return snapshot


def report_details(period, teams, employee, ctx):
    if (ctx['role'] == 'ads' and not ctx.get('team_read_access')):
        if employee and employee != ctx['employee_uuid']:
            raise PermissionDenied('Chỉ được xem chi tiết chi phí của mình.')
        employee = ctx['employee_uuid']
    snapshots = list(SheetCostSnapshot.objects.filter(team_uuid__in=teams).order_by('-observed_at', '-created_at'))
    latest = {}
    for snapshot in snapshots:
        latest.setdefault(str(snapshot.team_uuid), snapshot)
    if not latest:
        return None
    dates = {str(d) for d in period}
    details = [dict(row, source_row=f'{snapshot.pk}/{row["source_row"]}')
               for snapshot in latest.values() for row in snapshot.rows
               if row['date'] in dates and (not employee or row['employee_uuid'] == employee)]
    details.sort(key=lambda r: (r['date'], r['employee_code'], r['product'], r['source_row']))
    products, days = defaultdict(Decimal), defaultdict(Decimal)
    for row in details:
        products[row['product']] += Decimal(row['ad_cost'])
        days[row['date']] += Decimal(row['ad_cost'])
    # Observed rows do not certify absence of costs on other dates or people.
    return {'details': details, 'rows': [{'name': name, 'ad_cost': str(total), 'days': []} for name, total in sorted(products.items())],
            'days': [{'date': str(d), 'ad_cost': str(days[str(d)]) if str(d) in days else None, 'complete': False} for d in period],
            'ad_cost': str(sum(products.values(), Decimal(0))) if details else None, 'complete': False,
            'source_label': 'CHI PHÍ · Giá trị hiển thị đã sao chép',
            'observed_at': max(s.observed_at for s in latest.values()).isoformat()}
