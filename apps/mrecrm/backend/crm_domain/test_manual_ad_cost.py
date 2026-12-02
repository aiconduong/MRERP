"""ADR-0112 (user 28/11/2026): typed ad costs on the Quảng cáo table, counted in CPQC.
Leader/CEO: any person of the Team, any typed row. Ads staff: only themselves, only rows they created."""
from decimal import Decimal
from uuid import uuid4

from django.core.cache import cache
from django.test import TestCase, override_settings

from .models import Audit, ManualAdCost, SalesExchangeRate
from . import test_cpqc as base  # module import: its tests are not collected again

URL = '/api/v1/crm/ads/manual-costs/'


class ManualAdCostTests(TestCase):
    snapshot, sheet, preview, commit, publish, report = (base.CpqcTests.snapshot, base.CpqcTests.sheet, base.CpqcTests.preview,
                                                         base.CpqcTests.commit, base.CpqcTests.publish, base.CpqcTests.report)

    def setUp(self):
        base.CpqcTests.setUp(self)
        self.other = str(uuid4())
        self.ctx['employees'].append({'uuid': self.other, 'code': 'NV002', 'name': 'Trần Bình', 'job_title': 'Nhân sự chạy Ads',
                                      'rank': 'staff', 'team_uuid': self.team})
        self.ctx['write_teams'] = list(self.ctx['teams'])
        self.publish()

    def as_role(self, role, me=None):
        self.ctx['role'] = role
        if me:
            self.ctx['employee_uuid'] = me

    def add(self, **changes):
        body = {'team': self.team, 'employee_uuid': self.me, 'date': '2026-10-01', 'product': 'Chà là Iran',
                'amount': '1500000', 'currency': 'VND', 'note': 'TIKTOK', 'account_label': 'Agency', **changes}
        return self.client.post(URL, body, format='json')

    def cell(self, eid=None, day='2026-10-01', **query):
        data = self.report(**query).data
        return next(r for r in data['groups']['employee_date'] if r['employee_uuid'] == (eid or self.me) and r['date'] == day)

    # --- counted in CPQC ------------------------------------------------------------------------------------------
    def test_typed_cost_adds_to_cpqc_and_shows_as_its_own_product_row(self):
        before = Decimal(self.cell()['ad_cost'])
        made = self.add()
        self.assertEqual(made.status_code, 201, made.data)
        self.assertEqual(Decimal(self.cell()['ad_cost']), before + 1500000)
        detail = [r for r in self.report(view='product_day').data['product_costs']['details'] if r.get('manual')]
        self.assertEqual(len(detail), 1)
        self.assertEqual((detail[0]['product'], Decimal(detail[0]['ad_cost']), detail[0]['note'], detail[0]['account_name']),
                         ('Chà là Iran', Decimal(1500000), 'TIKTOK', 'Agency'))
        deleted = self.client.delete(URL + made.data['uuid'] + '/')
        self.assertEqual(deleted.status_code, 204)
        self.assertEqual(Decimal(self.cell()['ad_cost']), before)
        self.assertTrue(ManualAdCost.objects.get().deleted_at)  # soft delete
        self.assertEqual(Audit.objects.filter(kind='manual_ad_cost').count(), 2)

    def test_foreign_currency_uses_the_month_rate_and_keeps_it(self):
        self.assertEqual(self.add(currency='MYR', amount='100').status_code, 400)  # no MYR rate yet
        SalesExchangeRate.objects.create(team_uuid=self.team, month='2026-10', rate=450, rates={'MYR': '5600'})
        made = self.add(currency='USD', amount='30')
        self.assertEqual(made.status_code, 201, made.data)
        self.assertEqual(Decimal(made.data['amount_vnd']), Decimal(30) * Decimal(made.data['rate']))
        SalesExchangeRate.objects.filter(team_uuid=self.team).update(usd_rate=99999)
        edited = self.client.patch(URL + made.data['uuid'] + '/', {'note': 'AGENCY', 'version': 1}, format='json')
        self.assertEqual(edited.status_code, 200, edited.data)
        self.assertEqual(edited.data['amount_vnd'], made.data['amount_vnd'])  # edit keeps the saved rate

    def test_account_filter_and_report_cache_follow_typed_rows(self):
        with override_settings(CRM_REPORT_CACHE_ENABLED=True):
            cache.clear()
            before = Decimal(self.cell()['ad_cost'])
            self.add()
            self.assertEqual(Decimal(self.cell()['ad_cost']), before + 1500000)  # cache key changed
        filtered = self.cell(account=str(self.account.pk))
        self.assertEqual(Decimal(filtered['ad_cost']), before)  # a typed row belongs to no Facebook account

    # --- who may do what ------------------------------------------------------------------------------------------
    def test_leader_adds_for_anyone_and_edits_any_typed_row(self):
        self.as_role('leader')
        made = self.add(employee_uuid=self.other)
        self.assertEqual(made.status_code, 201, made.data)
        row = ManualAdCost.objects.get()
        row.created_by = uuid4(); row.save()
        self.assertEqual(self.client.patch(URL + str(row.pk) + '/', {'amount': '2000000'}, format='json').status_code, 200)

    def test_ads_staff_only_for_self_and_only_own_rows(self):
        self.as_role('ads')
        self.assertEqual(self.add(employee_uuid=self.other).status_code, 403)
        mine = self.add()
        self.assertEqual(mine.status_code, 201, mine.data)
        theirs = ManualAdCost.objects.create(team_uuid=self.team, employee_uuid=self.me, date='2026-10-01', product='X',
                                             amount=1, amount_vnd=1, created_by=self.other)
        self.assertEqual(self.client.patch(URL + str(theirs.pk) + '/', {'amount': '5'}, format='json').status_code, 403)
        self.assertEqual(self.client.delete(URL + str(theirs.pk) + '/').status_code, 403)
        self.assertEqual(self.client.patch(URL + mine.data['uuid'] + '/', {'employee_uuid': self.other}, format='json').status_code, 403)
        self.assertEqual(self.client.delete(URL + mine.data['uuid'] + '/').status_code, 204)
        options = self.client.get(URL, {'team': self.team}).data
        self.assertEqual((options['level'], [p['uuid'] for p in options['people']]), ('own', [self.me]))

    def test_accountant_and_other_team_cannot_write(self):
        self.as_role('accountant')
        self.assertEqual(self.add().status_code, 403)
        self.assertFalse(self.client.get(URL, {'team': self.team}).data['can_add'])
        self.as_role('ceo')
        self.ctx['write_teams'] = [t for t in self.ctx['teams'] if t['uuid'] != self.team]
        self.assertEqual(self.add().status_code, 403)
        outside = ManualAdCost.objects.create(team_uuid=uuid4(), employee_uuid=self.me, date='2026-10-01', product='X',
                                              amount=1, amount_vnd=1, created_by=self.me)
        self.assertEqual(self.client.delete(URL + str(outside.pk) + '/').status_code, 404)

    def test_bad_input_is_refused(self):
        for changes in ({'amount': '0'}, {'amount': '-5'}, {'amount': 'abc'}, {'product': '  '}, {'note': 'XYZ'},
                        {'date': '2099-01-01'}, {'employee_uuid': str(uuid4())}):
            self.assertEqual(self.add(**changes).status_code, 400, changes)
        self.assertFalse(ManualAdCost.objects.exists())

    def test_stale_edit_is_refused(self):
        made = self.add()
        self.assertEqual(self.client.patch(URL + made.data['uuid'] + '/', {'amount': '1', 'version': 1}, format='json').status_code, 200)
        self.assertEqual(self.client.patch(URL + made.data['uuid'] + '/', {'amount': '2', 'version': 1}, format='json').status_code, 400)
