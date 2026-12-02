"""User 01/12/2026: every Team gets a cost-report tab per Ads person, built from the ERP Team once per page load.
erp_code orders the tabs; tab_label = historical campaign alias, else the Team's single Ads code, else the short
given name (the full name when the Team has two people with that name). `code` stays as before.
(Moved here 02/12/2026 when test_report_tabs.py became the ADR-0122 manual-tab tests.)"""
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from rest_framework.test import APIClient

from .models import AdsCodeAlias, CampaignRecognition


def person(team, code, name, **extra):
    return {'uuid': str(uuid4()), 'code': code, 'name': name, 'job_title': 'Ads Facebook', 'rank': 'staff', 'team_uuid': team, **extra}


class ReportTabLabelTests(TestCase):
    def setUp(self):
        self.team, self.other = str(uuid4()), str(uuid4())
        self.hist = person(self.team, 'MRE008', 'Hoàng Trung Minh')
        self.table = person(self.team, 'MRE10', 'Lê Xuân Hữu')
        self.two = person(self.team, 'MRE2', 'Trần Văn Nam')
        self.plain = person(self.team, 'MRE065', 'Phan Anh Thái')
        self.same_a = person(self.other, 'MRE070', 'Nguyễn Thị Lan')
        self.same_b = person(self.other, 'MRE071', 'Trần Thị Lan')
        people = [self.hist, self.table, self.two, self.plain, self.same_a, self.same_b]
        self.ctx = {'employee_uuid': self.hist['uuid'], 'role': 'ceo', 'team_uuid': self.team, 'company_scope': True,
                    'teams': [{'uuid': self.team, 'code': 'MY', 'name': 'Malaysia'}, {'uuid': self.other, 'code': 'TH', 'name': 'Thái Lan'}],
                    'employees': people, 'performance_employees': people}
        self.client = APIClient()
        p = patch('crm_domain.identity.fetch_context', side_effect=lambda request: self.ctx)
        p.start(); self.addCleanup(p.stop)
        CampaignRecognition.objects.create(account_id='act_1', campaign_id='c1', history=[{'employee_uuid': self.hist['uuid'], 'team_uuid': self.team, 'employee_code': 'TRUNGHM'}])
        AdsCodeAlias.objects.create(team_uuid=self.team, code='HUULX', employee_uuid=self.table['uuid'], created_by=uuid4())
        for code in ('NAMTV', 'NAMTV2'):
            AdsCodeAlias.objects.create(team_uuid=self.team, code=code, employee_uuid=self.two['uuid'], created_by=uuid4())
        AdsCodeAlias.objects.create(team_uuid=self.other, code='HUULX', employee_uuid=self.plain['uuid'], created_by=uuid4())  # another Team's table

    def tabs(self):
        r = self.client.get('/api/v1/crm/context/')
        self.assertEqual(r.status_code, 200)
        return {p['uuid']: p for p in r.data['report_employees']}

    def test_labels_and_erp_codes(self):
        tabs = self.tabs()
        self.assertEqual(tabs[self.hist['uuid']]['tab_label'], 'TRUNGHM')      # campaign history
        self.assertEqual(tabs[self.table['uuid']]['tab_label'], 'HUULX')       # the Team's Ads code table
        self.assertEqual(tabs[self.two['uuid']]['tab_label'], 'Nam')           # two codes: not used, short name
        self.assertEqual(tabs[self.plain['uuid']]['tab_label'], 'Thái')        # other Team's code is not his
        self.assertEqual(tabs[self.same_a['uuid']]['tab_label'], 'Nguyễn Thị Lan')  # shared short name: full name
        for p in (self.hist, self.table, self.two, self.plain):
            self.assertEqual(tabs[p['uuid']]['erp_code'], p['code'])

    def test_existing_code_is_unchanged(self):
        tabs = self.tabs()
        self.assertEqual(tabs[self.hist['uuid']]['code'], 'TRUNGHM')
        self.assertEqual(tabs[self.table['uuid']]['code'], 'MRE10')
        self.assertEqual(tabs[self.plain['uuid']]['code'], 'MRE065')
