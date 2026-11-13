"""Run inside the explicitly isolated CRM QA containers; never against local/demo."""
import json
import os
from pathlib import Path
from django.conf import settings

output = Path('/qa')
database = settings.DATABASES['default']['NAME']
if settings.APP_ENV != 'test' or database not in {'mrerp_qa_crm', 'mrecrm_qa'}:
    raise RuntimeError('Only the isolated CRM QA databases are accepted')
if database == 'mrerp_qa_crm':
    from django.core.management import call_command
    from people_domain.models import Employee, Team, CRMAccessGrant
    call_command('seed_demo', password=os.environ['E2E_DEMO_PASSWORD'])
    for username, role in [('ceo.demo', 'ceo'), ('leader.demo', 'leader'), ('staff.demo', 'ads'), ('hr.demo', 'accountant')]:
        CRMAccessGrant.objects.update_or_create(employee=Employee.objects.get(identity_user__username=username), defaults={'role': role})
    CRMAccessGrant.objects.filter(employee__identity_user__username='other.demo').update(role='')
    gamma, _ = Team.objects.get_or_create(code='GAMMA', defaults={'name': 'Team Hoàng Hôn'})
    from django.contrib.auth import get_user_model
    from django.contrib.auth.models import Group
    from people_domain.capabilities import STAFF_GROUP
    given_names = ['Minh Anh', 'Quốc Bảo', 'Thu Hà', 'Đức Long', 'Ngọc Mai', 'Tuấn Kiệt', 'Hoài An', 'Phương Thảo', 'Quang Hưng', 'Thùy Dung', 'Trung Kiên', 'Tuấn Anh', 'Ngọc Lan', 'Mai Chi', 'Duy Khánh', 'Minh Châu', 'Thanh Tùng', 'Bảo Ngọc', 'Hải Yến', 'Gia Huy']
    for index, code in enumerate(['ALPHA', 'BETA', 'GAMMA']):
        team = Team.objects.get(code=code)
        for number, name in enumerate(given_names, 1):
            employee_code = f'QA-{code}-{number:02}'
            account = None
            if code == 'ALPHA' and number <= 10:
                account, _ = get_user_model().objects.get_or_create(username=f'ads.qa{number:02}')
                account.set_password(os.environ['E2E_DEMO_PASSWORD']); account.is_active = True; account.save()
                account.groups.add(Group.objects.get(name=STAFF_GROUP))
            employee, _ = Employee.objects.update_or_create(employee_code=employee_code, defaults={'display_name': ['Nguyễn ', 'Trần ', 'Lê '][index] + name, 'team': team, 'rank': 'staff', 'employment_status': 'official', 'identity_user': account})
            if account:
                CRMAccessGrant.objects.update_or_create(employee=employee, defaults={'role': 'ads'})
    refs = {'teams': [{'uuid': str(t.pk), 'code': t.code, 'name': t.name} for t in Team.objects.all()], 'employees': [{'uuid': str(e.pk), 'code': e.employee_code, 'name': e.display_name, 'team_uuid': str(e.team_id) if e.team_id else None} for e in Employee.objects.all()]}
    (output / 'references.json').write_text(json.dumps(refs), encoding='utf-8')
else:
    from crm_domain.workbooks import workbook, COLUMNS
    from crm_domain.tests import order_row, cost_row, settlement_row
    from crm_domain.test_performance import performance_row
    refs = json.loads((output / 'references.json').read_text(encoding='utf-8'))
    rows = [order_row(f'QA-{i:03}', team_code='ALPHA' if i % 3 else 'BETA', employee_code='STF01' if i % 3 else 'OTH01', product=['Sách mẫu', 'Bình nước mẫu', 'Túi vải mẫu'][i % 3]) for i in range(1, 61)]
    rows.append(order_row('QA-001', team_code='ALPHA', employee_code='STF01', line_code='L2', quantity='1', unit_price='20000', product='Quà tặng mẫu'))
    files = {'orders': ('orders', rows), 'orders-invalid': ('orders', [order_row(team_code='NO-TEAM')]), 'costs': ('costs', [cost_row(team_code='ALPHA', employee_code='STF01'), cost_row(code='CP002', team_code='ALPHA', employee_code='', amount='50000')]), 'settlements': ('settlements', [settlement_row(waybill='QA-001-VD')]), 'settlements-correction': ('settlements', [settlement_row(waybill='QA-001-VD', received='85000')])}
    for name, (kind, data) in files.items():
        (output / f'{name}.xlsx').write_bytes(workbook(COLUMNS[kind], data, ctx=refs))
    for kind in COLUMNS:
        (output / f'MRECRM-{kind}-v1.xlsx').write_bytes(workbook(COLUMNS[kind], [], ctx=refs))
    totals = []
    for index, e in enumerate(e for e in refs['employees'] if e['code'].startswith('QA-')):
        code = next(t['code'] for t in refs['teams'] if t['uuid'] == e['team_uuid'])
        totals.append(performance_row(team_code=code, employee_code=e['code'], personal_sales=str(1000000 + index % 10 * 100000), clearance_target='100000', clearance_sales=str(80000 + index % 6 * 10000), clearance_profit=str(-5000 if index % 7 == 0 else 25000), clearance_cost='30000'))
    totals.append(performance_row(team_code='ALPHA', employee_code='STF01'))
    for code in ['ALPHA', 'BETA', 'GAMMA']:
        (output / f'performance-{code}.xlsx').write_bytes(workbook(COLUMNS['performance'], [r for r in totals if r['team_code'] == code], ctx=refs, kind='performance'))
    load_rows = [dict(r) for r in totals if r['team_code'] == 'ALPHA']
    load_rows[0]['personal_sales'] = '9876543'
    (output / 'performance-load.xlsx').write_bytes(workbook(COLUMNS['performance'], load_rows, ctx=refs, kind='performance'))
    (output / 'performance.xlsx').write_bytes(workbook(COLUMNS['performance'], totals, ctx=refs, kind='performance'))
print('Synthetic fixture ready in guarded QA only; debug/pilot data unchanged.')
