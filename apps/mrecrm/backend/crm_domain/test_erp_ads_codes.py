"""ADR-0121 (user 02/12/2026): the Ads code on the ERP profile fills the Team's Ads code table; ERP wins."""
from copy import deepcopy
from uuid import uuid4

from django.core.cache import cache

from . import erp_ads_codes
from .models import AdsCodeAlias, Audit
from .test_ads_codes import URL, Base
from .webcake_order_attribution import references


class ErpAdsCodeTests(Base):
    def setUp(self):
        super().setUp()
        cache.clear()
        for e in self.ctx['employees']:
            e.setdefault('ads_code', '')

    def person(self, uuid):
        return next(e for e in self.ctx['employees'] if e['uuid'] == uuid)

    def table(self, team=None):
        return {r.code: str(r.employee_uuid) for r in AdsCodeAlias.objects.filter(team_uuid=team or self.team)}

    def test_code_on_the_profile_recognizes_the_person(self):
        self.person(self.gg)['ads_code'] = 'BHANH'
        self.assertEqual(erp_ads_codes.sync(self.ctx), 1)
        self.assertEqual(self.table(), {'BHANH': self.gg})
        self.assertEqual(AdsCodeAlias.objects.get(code='BHANH').created_by, erp_ads_codes.ERP_SOURCE)
        self.assertTrue(Audit.objects.filter(action='ads_code_erp_added').exists())
        # The order rule (webcake_order_attribution) now knows BHANH as this person.
        self.assertIn(('BHANH', self.gg), {(r['code'], r['uuid']) for r in references(self.ctx, self.team)})
        self.assertEqual(erp_ads_codes.sync(self.ctx), 0)  # nothing changed: nothing written

    def test_erp_wins_over_a_crm_row_for_another_person(self):
        AdsCodeAlias.objects.create(team_uuid=self.team, code='TULT', employee_uuid=self.fb, created_by=self.lead)
        self.person(self.gg)['ads_code'] = 'tult'
        erp_ads_codes.sync(self.ctx)
        self.assertEqual(self.table(), {'TULT': self.gg})
        audit = Audit.objects.get(action='ads_code_erp_set')
        self.assertEqual(audit.before['employee'], self.fb)

    def test_clearing_or_changing_the_code_in_erp(self):
        self.person(self.gg)['ads_code'] = 'BHANH'
        erp_ads_codes.sync(self.ctx)
        self.person(self.gg)['ads_code'] = 'BHANH2'
        erp_ads_codes.sync(self.ctx)
        self.assertEqual(self.table(), {'BHANH2': self.gg})
        self.person(self.gg)['ads_code'] = ''
        erp_ads_codes.sync(self.ctx)
        self.assertEqual(self.table(), {})
        self.assertTrue(Audit.objects.filter(action='ads_code_erp_removed').exists())

    def test_leader_rows_erp_does_not_name_stay(self):
        AdsCodeAlias.objects.create(team_uuid=self.team, code='KHANHDN', employee_uuid=self.fb, created_by=self.lead)
        self.person(self.gg)['ads_code'] = 'BHANH'
        erp_ads_codes.sync(self.ctx)
        self.assertEqual(self.table(), {'KHANHDN': self.fb, 'BHANH': self.gg})

    def test_only_teams_the_context_lists_and_never_without_ads_code(self):
        far = str(uuid4())
        AdsCodeAlias.objects.create(team_uuid=far, code='FAR', employee_uuid=uuid4(), created_by=erp_ads_codes.ERP_SOURCE)
        erp_ads_codes.sync(self.ctx)
        self.assertEqual(self.table(far).keys(), {'FAR'})  # a Team this context does not list is never touched
        old = deepcopy(self.ctx)
        for e in old['employees']:
            e.pop('ads_code')
        AdsCodeAlias.objects.create(team_uuid=self.team, code='KEEP', employee_uuid=self.gg, created_by=erp_ads_codes.ERP_SOURCE)
        self.assertEqual(erp_ads_codes.sync(old), 0)  # an ERP that does not send ads_code yet changes nothing
        self.assertIn('KEEP', self.table())

    def test_person_who_left_keeps_the_code(self):
        self.person(self.gg)['ads_code'] = 'BHANH'
        erp_ads_codes.sync(self.ctx)
        gone = self.person(self.gg)
        self.ctx['employees'] = [e for e in self.ctx['employees'] if e['uuid'] != self.gg]
        self.ctx['former_employees'] = [{**gone, 'status': 'terminated', 'left_on': '2026-11-30'}]
        erp_ads_codes.sync(self.ctx)
        self.assertEqual(self.table(), {'BHANH': self.gg})

    def test_crm_screen_marks_erp_rows_and_refuses_to_remove_them(self):
        self.person(self.gg)['ads_code'] = 'BHANH'
        erp_ads_codes.sync(self.ctx)
        r = self.client.get(URL, {'team': self.team})
        row = next(c for c in r.data['codes'] if c['code'] == 'BHANH')
        self.assertTrue(row['from_erp'])
        r = self.client.delete(f"{URL}{row['uuid']}/")
        self.assertEqual(r.status_code, 403)  # ADR-0128: the CRM table is read-only
        self.assertIn('BHANH', self.table())

    def test_a_failure_never_blocks(self):
        from unittest.mock import patch
        self.person(self.gg)['ads_code'] = 'BHANH'
        with patch.object(erp_ads_codes, 'apply', side_effect=RuntimeError('db down')):
            self.assertEqual(erp_ads_codes.sync_quietly(self.ctx), 0)
