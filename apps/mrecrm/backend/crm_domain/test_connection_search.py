"""ADR-0116 (user 28/11/2026): the search box on Cấu hình kết nối, for the Team on screen only."""
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase

from . import test_campaigns as base
from .connection_search import fold, matches
from .models import AdsCodeAlias, CampaignAccount, GoogleAdsAccount, GoogleAdsConnection

URL = '/api/v1/crm/connections/search/'


class ConnectionSearchTests(TestCase):
    setUp_base = base.CampaignTests.setUp

    def setUp(self):
        self.setUp_base()
        self.ctx['team_uuid'] = self.team
        CampaignAccount.objects.create(connection=self.connection, account_id='act_1065212755871475', name='MR - EDU 85',
                                       currency='USD', timezone='Asia/Shanghai')
        google = GoogleAdsConnection.objects.create(team_uuid=self.team, source_id='gg-qa')
        GoogleAdsAccount.objects.create(connection=google, customer_id='1234567890', name='MR EDU GG 01', currency='USD')
        self.ctx['employees'][0].update(name='Lê Xuân Hữu', code='HUULX')
        AdsCodeAlias.objects.create(team_uuid=self.team, code='HUU', employee_uuid=self.me, created_by=self.me)
        self.pages = [{'page_id': str(uuid4()), 'team_uuid': self.team, 'employee_uuid': None, 'employee_name': 'Chưa phân bổ',
                       'name': 'Sketchup USB', 'location': 'usb.mrecom.store/sketchup', 'source': 'webcake',
                       'order_people': [{'uuid': self.me, 'name': 'Lê Xuân Hữu', 'orders': 3, 'last_order_at': None}]},
                      {'page_id': str(uuid4()), 'team_uuid': self.team, 'employee_uuid': None, 'employee_name': 'Chưa phân bổ',
                       'name': 'denngu.mrecom.store', 'location': 'denngu.mrecom.store/den-ngu', 'source': 'ladipage', 'order_people': []},
                      {'page_id': str(uuid4()), 'team_uuid': self.other_team, 'employee_uuid': None, 'employee_name': '',
                       'name': 'Hạt dẻ rang', 'location': 'hatde.mrecom.store/hat-de', 'source': 'webcake', 'order_people': []}]

    def find(self, q, team=None):
        with patch('crm_domain.webcake_manage.runtime', return_value=({}, None)), \
                patch('crm_domain.webcake_manage.page_rows', return_value=self.pages):
            return self.client.get(URL, {'team': team or self.team, 'q': q})

    def titles(self, q):
        r = self.find(q)
        self.assertEqual(r.status_code, 200, r.data)
        return [(x['group'], x['title'], x['tab'], x['source']) for x in r.data['results']]

    def test_accounts_by_name_and_any_part_of_the_id(self):
        self.assertEqual(self.titles('EDU 85'), [('account', 'MR - EDU 85', 'cpqc', 'facebook')])
        self.assertEqual(self.titles('1065')[0][1], 'MR - EDU 85')
        self.assertEqual(self.titles('act_10652')[0][1], 'MR - EDU 85')
        self.assertEqual(self.titles('123-456-7890'), [('account', 'MR EDU GG 01', 'cpqc', 'google')])

    def test_pages_and_people_without_accents_only_in_the_open_team(self):
        self.assertEqual(self.titles('denngu'), [('page', 'denngu.mrecom.store', 'sales', 'ladipage')])
        found = self.titles('huu')
        self.assertIn(('person', 'HUULX · Lê Xuân Hữu', 'sales', 'webcake'), found)
        self.assertIn(('page', 'Sketchup USB', 'sales', 'webcake'), found)  # the person's orders are on it
        self.assertEqual(self.titles('hat de'), [])  # another Team's page: never in this Team's search

    def test_short_query_other_team_and_accountant(self):
        self.assertEqual(self.find('E').data['results'], [])
        self.assertEqual(self.find('EDU', team=self.other_team).status_code, 403)
        self.ctx['role'] = 'accountant'
        self.assertEqual(self.find('EDU').status_code, 403)

    def test_ads_staff_see_only_their_published_accounts(self):
        self.ctx['role'] = 'ads'
        self.assertEqual([t for t in self.titles('EDU 85') if t[0] == 'account'], [])

    def test_fold(self):
        self.assertEqual(fold('Đỗ Phương Thùy'), 'do phuong thuy')
        self.assertTrue(matches('huu', 'Lê Xuân Hữu'))
        self.assertTrue(matches('2602', 'act_2602971466808357'))
