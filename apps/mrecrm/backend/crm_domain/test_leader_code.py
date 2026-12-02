"""User 01/12/2026: "Gán mã TAMVD cho Leader Tâm" — a Leader may own an Ads code; the Leader then has a row in
Tổng hợp MKT (the cost stops sitting in "Nhân sự mới · TAMVD"), but no person tab and no Ads ranking."""
from uuid import uuid4

from django.test import TestCase

from .ads_participation import filter_ads_ranking, filter_ads_report
from .google_ads_codes import pickable
from .models import AdsCodeAlias


class LeaderCodeTests(TestCase):
    def setUp(self):
        self.team, self.other = str(uuid4()), str(uuid4())
        self.leader = {'uuid': str(uuid4()), 'code': 'MRE020', 'name': 'Tâm', 'team_uuid': self.team, 'job_title': '', 'rank': 'leader'}
        self.staff = {'uuid': str(uuid4()), 'code': 'MRE025', 'name': 'Hữu', 'team_uuid': self.team, 'job_title': 'Ads Facebook', 'rank': 'staff'}
        self.other_leader = {'uuid': str(uuid4()), 'code': 'MRE004', 'name': 'Dũng', 'team_uuid': self.other, 'job_title': '', 'rank': 'leader'}
        self.ctx = {'role': 'ceo', 'employee_uuid': 'me', 'employees': [], 'former_employees': [],
                    'performance_employees': [self.leader, self.staff, self.other_leader]}

    def row(self, person):
        return {'key': f"{person['team_uuid']}/{person['uuid']}", 'employee_uuid': person['uuid'], 'team_uuid': person['team_uuid']}

    def report(self):
        rows = [self.row(p) for p in (self.leader, self.staff, self.other_leader)]
        return {'groups': {'employee_uuid': rows, 'employee_date': [{**r, 'date': '2026-12-01'} for r in rows]}}

    def test_a_leader_can_take_a_code_but_not_a_non_ads_staff(self):
        self.assertTrue(pickable(self.leader))
        self.assertTrue(pickable(self.staff))
        self.assertFalse(pickable({**self.staff, 'job_title': 'Kế toán'}))
        self.assertFalse(pickable({**self.leader, 'rank': 'ceo'}))

    def test_leader_with_a_code_keeps_a_report_row(self):
        shown = lambda: {r['employee_uuid'] for r in filter_ads_report(self.report(), self.ctx)['groups']['employee_uuid']}
        self.assertEqual(shown(), {self.staff['uuid']})  # no code yet: Leaders stay hidden as before
        AdsCodeAlias.objects.create(team_uuid=self.team, code='TAMVD', employee_uuid=self.leader['uuid'], created_by=uuid4())
        self.assertEqual(shown(), {self.staff['uuid'], self.leader['uuid']})
        days = filter_ads_report(self.report(), self.ctx)['groups']['employee_date']
        self.assertIn(self.leader['uuid'], {r['employee_uuid'] for r in days})
        self.assertNotIn(self.other_leader['uuid'], {r['employee_uuid'] for r in days})  # a code in another Team only

    def test_leader_is_never_ranked(self):
        AdsCodeAlias.objects.create(team_uuid=self.team, code='TAMVD', employee_uuid=self.leader['uuid'], created_by=uuid4())
        ranked = filter_ads_ranking({'results': [{'employee_uuid': self.leader['uuid'], 'rank': 1},
                                                 {'employee_uuid': self.staff['uuid'], 'rank': 2}]}, self.ctx)
        self.assertEqual([r['employee_uuid'] for r in ranked['results']], [self.staff['uuid']])
