"""ADR-0090: who may open "Cấu hình kết nối" (accountants and the BackOffice Team may not)."""
from uuid import uuid4

from django.test import SimpleTestCase, TestCase

from .test_webcake_manage import ManageTests
from .webcake_manage import can_open_connections


def ctx(role, code='T01', superuser=False, home=True):
    team = str(uuid4())
    return {'role': role, 'team_uuid': team if home else None, 'mkt_sales_gross': superuser,
            'teams': [{'uuid': team, 'code': code}, {'uuid': str(uuid4()), 'code': 'T02'}]}


class RuleTests(SimpleTestCase):
    def test_who_may_open(self):
        self.assertTrue(can_open_connections(ctx('ceo')))
        self.assertTrue(can_open_connections(ctx('ceo', 'BACKOFFICE')))  # CEO sees every Team
        self.assertTrue(can_open_connections(ctx('leader')))
        self.assertTrue(can_open_connections(ctx('ads')))
        self.assertTrue(can_open_connections(ctx('viewer', superuser=True)))  # system admin
        self.assertTrue(can_open_connections(ctx('viewer')))  # staff without a CRM grant: read only
        self.assertFalse(can_open_connections(ctx('viewer', 'BACKOFFICE')))
        self.assertFalse(can_open_connections(ctx('accountant')))
        self.assertFalse(can_open_connections(ctx('rewards_reader')))
        self.assertFalse(can_open_connections(ctx('ads', 'BACKOFFICE')))
        self.assertFalse(can_open_connections(ctx('leader', ' backoffice ')))
        self.assertFalse(can_open_connections({'role': 'accountant', 'mkt_sales_gross': 'true'}))  # claim must be the boolean


class ScreenAccessTests(TestCase):
    # Reuse the Webcake manage fixture without re-running its tests.
    post, setUp, listing, check = ManageTests.post, ManageTests.setUp, ManageTests.listing, ManageTests.check

    def home(self, code):
        team = next(t for t in self.ctx['teams'] if t['uuid'] == self.ctx.get('team_uuid')) if self.ctx.get('team_uuid') else None
        if team is None:
            self.ctx['team_uuid'] = self.team
            team = next(t for t in self.ctx['teams'] if t['uuid'] == self.team)
        team['code'] = code

    def reads(self):
        return [
            self.listing(),
            self.client.get(self.base + 'pages/', {'employee': self.owner['uuid']}),
            self.check(),
            self.client.get(self.base + 'history/', {'team': self.team}),
            self.client.post(self.base + 'configuration/', {'configuration_id': 'x', 'team_uuid': self.team}, format='json'),
        ]

    def test_accountant_and_backoffice_are_refused_on_every_read(self):
        self.ctx['role'] = 'accountant'
        for r in self.reads():
            self.assertEqual(r.status_code, 403, r.data)
        self.ctx['role'] = 'leader'
        self.home('BACKOFFICE')
        for r in self.reads():
            self.assertEqual(r.status_code, 403, r.data)
        self.assertFalse(self.client.get('/api/v1/crm/context/').data['can_open_connections'])

    def test_ceo_and_leader_open_it_and_context_says_so(self):
        self.assertEqual(self.listing().status_code, 200)
        self.assertTrue(self.client.get('/api/v1/crm/context/').data['can_open_connections'])
        self.ctx['role'] = 'accountant'
        self.assertFalse(self.client.get('/api/v1/crm/context/').data['can_open_connections'])
