from decimal import Decimal
from unittest.mock import patch
from django.test import TestCase
from rest_framework.test import APIClient
from rest_framework.exceptions import ValidationError, PermissionDenied
from .tests import context
from .models import SheetDay, ImportBatch, Order, AdCost
from .sheet_metrics import preview_sheet, commit_sheet, report_sheet, money
from .services import Conflict
from .tasks import purge_sources
from django.utils import timezone
from datetime import timedelta


class SheetTests(TestCase):
    def test_display_identity_is_consistent_across_months_without_rewriting_source(self):
        from .models import CampaignRecognition
        self.publish()
        before = self.report()
        employee = self.ctx['employees'][0]
        employee['name'] = 'Current ERP Name'
        employee['code'] = 'MRE016'
        CampaignRecognition.objects.create(account_id='qa', campaign_id='qa', history=[{
            'employee_uuid': employee['uuid'], 'team_uuid': employee['team_uuid'], 'employee_code': 'LINHTX',
        }])
        october = self.report()
        november = report_sheet({'from': '2026-11-01', 'to': '2026-11-30', 'team': self.team}, self.ctx)
        for report in (october, november):
            for group in ('employee_uuid', 'employee_date'):
                rows = [r for r in report['groups'][group] if r['employee_uuid'] == employee['uuid']]
                self.assertTrue(rows)
                self.assertTrue(all(r['name'].startswith('LINHTX · ') and r['employee_code'] == 'LINHTX' for r in rows))
        self.assertEqual(before['metrics'], october['metrics'])
        self.assertEqual(before['groups']['date'], october['groups']['date'])
        self.assertEqual(SheetDay.objects.order_by('date').first().people[0]['employee_code'], 'NV001')

    def test_source_code_survives_hr_code_change(self):
        from .models import CampaignRecognition
        employee = self.ctx['employees'][0]
        CampaignRecognition.objects.create(account_id='qa-account', campaign_id='qa-campaign', history=[{
            'employee_uuid': employee['uuid'], 'team_uuid': employee['team_uuid'], 'employee_code': 'SOURCE001',
        }])
        employee['code'] = 'HR016'
        data = {**self.data, 'orders_tsv': self.data['orders_tsv'].replace('NV001', 'SOURCE001'),
                'costs_tsv': self.data['costs_tsv'].replace('NV001', 'SOURCE001')}
        preview = preview_sheet(data, self.ctx)
        self.assertEqual(preview['result']['unmapped'], [])
        self.assertEqual(preview['result']['mapping']['SOURCE001']['uuid'], employee['uuid'])
        commit_sheet(preview['uuid'], {'version': 1, 'complete': True}, self.ctx)
        person = SheetDay.objects.order_by('date').first().people[0]
        self.assertEqual(person['employee_code'], 'SOURCE001')
        self.assertEqual(person['employee_uuid'], employee['uuid'])
        self.assertEqual(employee['code'], 'HR016')

    def test_source_code_ambiguity_requires_mapping(self):
        from uuid import uuid4
        from .models import CampaignRecognition
        employee = self.ctx['employees'][0]
        for index, owner in enumerate([employee['uuid'], str(uuid4())]):
            CampaignRecognition.objects.create(account_id='qa-account', campaign_id=str(index), history=[{
                'employee_uuid': owner, 'team_uuid': employee['team_uuid'], 'employee_code': 'SOURCE001',
            }])
        preview = preview_sheet({**self.data, 'orders_tsv': self.data['orders_tsv'].replace('NV001', 'SOURCE001')}, self.ctx)
        self.assertEqual(preview['result']['unmapped'], ['SOURCE001'])

    def setUp(self):
        self.ctx = context()
        self.team = self.ctx['team_uuid']
        self.data = {'kind': 'sheet_metrics', 'team_uuid': self.team, 'from': '2026-10-01', 'to': '2026-10-02',
                     'orders_tsv': 'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t242.352,125\n01/10\tNV001\t242.352,125',
                     'costs_tsv': 'Ngày\tMã nhân sự\tCPQC\n2026-10-01\tNV001\t100.000,25'}

    def publish(self, data=None, reason=''):
        p = preview_sheet(data or self.data, self.ctx)
        return commit_sheet(p['uuid'], {'version': p['version'], 'complete': True, 'reason': reason}, self.ctx)

    def report(self):
        return report_sheet({'from': self.data['from'], 'to': self.data['to'], 'team': self.team}, self.ctx)

    def test_preview_private_publish_decimal_zero_and_retry(self):
        p = preview_sheet(self.data, self.ctx)
        self.assertEqual(self.report()['metrics']['count'], None)
        self.assertTrue(p['result']['warnings'])
        result = commit_sheet(p['uuid'], {'version': 1, 'complete': True}, self.ctx)
        commit_sheet(p['uuid'], {'version': 1, 'complete': True}, self.ctx)
        r = self.report()
        self.assertEqual(r['metrics']['count'], 2)
        self.assertEqual(Decimal(r['metrics']['value']), Decimal('484704.250'))
        self.assertEqual(r['groups']['date'][1]['count'], 0)
        self.assertEqual(SheetDay.objects.count(), 2)
        self.assertTrue(result['committed_at'])
        self.assertFalse(Order.objects.exists() or AdCost.objects.exists())

    def test_overlap_conflict_and_partial_replacement(self):
        stale = preview_sheet(self.data, self.ctx)
        self.publish()
        with self.assertRaises(Conflict):
            commit_sheet(stale['uuid'], {'version': 1, 'complete': True}, self.ctx)
        self.publish({**self.data, 'to': '2026-10-01', 'orders_tsv': '', 'costs_tsv': '', 'orders_empty': True, 'costs_empty': True}, 'Điều chỉnh')
        self.assertEqual(self.report()['metrics']['count'], 0)
        self.assertEqual(SheetDay.objects.count(), 2)

    def test_errors_and_mapping(self):
        p = preview_sheet({**self.data, 'orders_tsv': self.data['orders_tsv'].replace('NV001', 'ALIAS')}, self.ctx)
        self.assertEqual(p['result']['unmapped'], ['ALIAS'])
        with self.assertRaises(ValidationError):
            commit_sheet(p['uuid'], {'version': 1, 'complete': True}, self.ctx)
        p = self.publish({**self.data, 'orders_tsv': self.data['orders_tsv'].replace('NV001', 'ALIAS'), 'mapping': {'ALIAS': self.ctx['employee_uuid']}})
        self.assertEqual(p['result']['after']['count'], 2)

    def test_invalid_inputs_and_extra_columns(self):
        for raw in ['', '-1', 'NaN', '1.23', '1,1234567']:
            with self.assertRaises(ValueError):
                money(raw)
        for row in ['03/10\tNV001\t1', '01/10\tNV001\t', '01/10\t\t1', '01/10\tNV001\t1\textra']:
            p = preview_sheet({**self.data, 'orders_tsv': 'Ngày\tMã nhân sự\tDoanh số\n'+row}, self.ctx)
            self.assertTrue(p['errors'])
            self.assertEqual(p['rows'], [{'date': '2026-10-01', 'code': 'NV001', 'amount': '100000.25', 'kind': 'costs'}])

    def test_partial_coverage_and_roster_change(self):
        self.publish({**self.data, 'to': '2026-10-01'})
        r = self.report()
        self.assertEqual(Decimal(r['metrics']['value']), Decimal('484704.250'))
        self.assertFalse(r['coverage']['complete'])
        self.assertEqual(r['groups']['employee_uuid'][0]['count'], 2)
        self.ctx['employees'][0]['team_uuid'] = self.ctx['teams'][1]['uuid']
        self.assertEqual(self.report()['groups']['employee_date'][0]['team_uuid'], self.team)

    def test_transaction_rollback(self):
        p = preview_sheet(self.data, self.ctx)
        with patch('crm_domain.sheet_metrics.Audit.objects.create', side_effect=RuntimeError('simulate failure')):
            with self.assertRaises(RuntimeError):
                commit_sheet(p['uuid'], {'version': 1, 'complete': True}, self.ctx)
        self.assertFalse(SheetDay.objects.exists())
        self.assertIsNone(ImportBatch.objects.get(pk=p['uuid']).committed_at)

    def test_raw_retention_preserves_published_values(self):
        p = self.publish()
        ImportBatch.objects.filter(pk=p['uuid']).update(expires_at=timezone.now()-timedelta(days=1))
        purge_sources()
        self.assertEqual(ImportBatch.objects.get(pk=p['uuid']).rows, [])
        self.assertEqual(self.report()['metrics']['count'], 2)

    def test_api_permissions_source_and_no_grant(self):
        p = self.publish()
        client = APIClient()
        with patch('crm_domain.identity.fetch_context', side_effect=lambda request: self.ctx):
            for role in ['leader', 'ads']:
                self.ctx['role'] = role
                self.assertEqual(client.get(f"/api/v1/crm/imports/{p['uuid']}/").status_code, 403)
                self.assertEqual(client.post('/api/v1/crm/imports/', self.data, format='json').status_code, 403)
                r = client.get(f'/api/v1/crm/reports/?report_source=sheet&from=2026-10-01&to=2026-10-02&team={self.team}')
                self.assertEqual(r.status_code, 200)
                self.assertNotIn('rows', r.data)
            self.ctx['role'] = 'accountant'
            self.assertEqual(client.post('/api/v1/crm/imports/', self.data, format='json').status_code, 201)
        with patch('crm_domain.identity.fetch_context', side_effect=PermissionDenied('revoked')):
            self.assertEqual(client.get('/api/v1/crm/reports/?report_source=sheet').status_code, 403)

class IndividualSheetTests(SheetTests):
    def setUp(self):
        super().setUp()
        from uuid import uuid4
        self.other = {'uuid': str(uuid4()), 'code': 'NV002', 'name': 'Trần Hải Yến', 'team_uuid': self.team}
        self.ctx['employees'].append(self.other)
        self.single = {'kind': 'sheet_metrics', 'team_uuid': self.team, 'employee_uuid': self.ctx['employee_uuid'],
                       'from': '2026-10-01', 'to': '2026-10-02', 'sources': ['costs'],
                       'costs_tsv': 'Ngày\tCPQC\n01/10/2026\t100.000,25'}

    def own_report(self):
        return report_sheet({**{k: self.single[k] for k in ('from', 'to')}, 'team': self.team, 'employee': self.ctx['employee_uuid']}, self.ctx)

    def test_costs_first_orders_later_preserve_other_person(self):
        self.publish(self.single)
        own = self.own_report()
        self.assertIsNone(own['metrics']['count'])
        self.assertIsNone(own['metrics']['value'])
        self.assertEqual(own['metrics']['ad_cost'], '100000.25')
        self.assertEqual(own['groups']['date'][1]['ad_cost'], '0')
        self.assertFalse(own['coverage']['complete'])
        self.assertEqual(self.report()['metrics']['ad_cost'], '100000.25')
        self.publish({**self.single, 'employee_uuid': self.other['uuid'], 'costs_tsv': 'Ngày\tCPQC\n01/10\t500'}, 'QA khác người')
        self.publish({**self.single, 'sources': ['orders'], 'costs_tsv': '', 'orders_tsv': 'Ngày\tDoanh số\n01/10\t500.000\n01/10\t300.000'}, 'QA thêm đơn')
        own = self.own_report()
        self.assertEqual(own['metrics'], {'count': 2, 'value': '800000', 'ad_cost': '100000.25', 'ratio_applicable': True})
        self.assertTrue(own['coverage']['complete'])
        first = SheetDay.objects.get(date='2026-10-01')
        person = next(p for p in first.people if p['employee_uuid'] == self.ctx['employee_uuid'])
        self.assertNotEqual(person['sources']['orders']['batch_uuid'], person['sources']['costs']['batch_uuid'])
        self.publish({**self.single, 'costs_tsv': '', 'costs_empty': True}, 'QA không phát sinh')
        self.assertEqual(self.own_report()['metrics'], {'count': 2, 'value': '800000', 'ad_cost': '0', 'ratio_applicable': True})
        first.refresh_from_db()
        self.assertEqual(next(p for p in first.people if p['employee_uuid'] == self.other['uuid'])['ad_cost'], '500')

    def test_wrong_person_team_and_changed_team(self):
        from uuid import uuid4
        for changes in ({'employee_uuid': str(uuid4())}, {'team_uuid': self.ctx['teams'][1]['uuid']}):
            with self.assertRaises(PermissionDenied):
                preview_sheet({**self.single, **changes}, self.ctx)
        p = preview_sheet(self.single, self.ctx)
        self.ctx['employees'][0]['team_uuid'] = self.ctx['teams'][1]['uuid']
        with self.assertRaises(Conflict):
            commit_sheet(p['uuid'], {'version': 1, 'complete': True}, self.ctx)

    def test_stale_person_preview_and_legacy_team_preserved(self):
        self.publish()
        stale = preview_sheet(self.single, self.ctx)
        self.publish({**self.single, 'employee_uuid': self.other['uuid']}, 'QA')
        with self.assertRaises(Conflict):
            commit_sheet(stale['uuid'], {'version': 1, 'complete': True, 'reason': 'QA'}, self.ctx)
        self.publish({**self.single, 'costs_tsv': 'Ngày\tCPQC\n01/10\t100'}, 'QA')
        self.assertEqual(self.own_report()['metrics']['count'], 2)
        self.assertEqual(self.own_report()['metrics']['value'], '484704.250')

    def test_file_xlsx_csv_multipart_and_rejection(self):
        from io import BytesIO
        from openpyxl import Workbook
        from django.core.files.uploadedfile import SimpleUploadedFile
        from datetime import datetime
        wb = Workbook(); ws = wb.active
        ws.append(['Ngày', 'CPQC']); ws.append([datetime(2026, 10, 1), 123.456])
        out = BytesIO(); wb.save(out)
        client = APIClient()
        with patch('crm_domain.identity.fetch_context', return_value=self.ctx):
            response = client.post('/api/v1/crm/imports/', {**self.single, 'costs_tsv': '', 'costs_file': SimpleUploadedFile('costs.xlsx', out.getvalue())}, format='multipart')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['result']['after']['ad_cost'], '123.456')
        csv = SimpleUploadedFile('costs.csv', 'Ngày;CPQC\n01/10/2026;1.000,25'.encode('utf-8'))
        p = preview_sheet({**self.single, 'costs_tsv': '', 'costs_file': csv}, self.ctx)
        self.assertEqual(p['result']['after']['ad_cost'], '1000.25')
        ws['B2'] = '=1+1'; out = BytesIO(); wb.save(out)
        with self.assertRaises(ValidationError):
            preview_sheet({**self.single, 'costs_tsv': '', 'costs_file': SimpleUploadedFile('bad.xlsx', out.getvalue())}, self.ctx)
        p = preview_sheet({**self.single, 'costs_tsv': 'Ngày\tCPQC\n01/10\tNV001\t100'}, self.ctx)
        self.assertTrue(p['errors']); self.assertFalse(p['rows'])
        p = preview_sheet({**self.single, 'costs_tsv': 'Ngày\tCPQC\n03/10\t100'}, self.ctx)
        self.assertIn('ngoài kỳ', p['errors'][0]['message'])


    def test_unpublished_team_roster_is_complete_and_missing_not_zero(self):
        r = self.report()
        self.assertEqual({p['employee_uuid'] for p in r['groups']['employee_uuid']}, {self.ctx['employee_uuid'], self.other['uuid']})
        self.assertEqual(len(r['groups']['employee_date']), 4)
        self.assertTrue(all(p['ad_cost'] is None for p in r['groups']['employee_date']))
        self.assertFalse(r['coverage']['complete'])
        self.publish(self.single)
        r = self.report()
        own = [p for p in r['groups']['employee_date'] if p['employee_uuid'] == self.ctx['employee_uuid']]
        other = [p for p in r['groups']['employee_date'] if p['employee_uuid'] == self.other['uuid']]
        self.assertEqual([p['ad_cost'] for p in own], ['100000.25', '0'])
        self.assertTrue(all(p['ad_cost'] is None for p in other))
        self.assertEqual(r['metrics']['ad_cost'], '100000.25')
        # Team projection uses ERP scope, never leaks another Team's roster or money.
        self.ctx['teams'] = [self.ctx['teams'][1]]
        with self.assertRaises(PermissionDenied):
            self.report()
