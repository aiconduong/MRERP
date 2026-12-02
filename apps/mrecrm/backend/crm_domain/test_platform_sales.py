"""User 01/12/2026 ("Chuyển theo nền tảng", replaces "Giữ theo người" of 25/11): in a Team split into GG/FB, each
table counts the orders of its own platform (gclid… -> GG, fbclid -> FB; no click id -> the person's title).

The user's conditions: (1) still split per Team - Thái Lan's GG/FB never mix with Malaysia's; (2) each Team uses its
own sources. Synthetic data only."""
from datetime import date
from decimal import Decimal
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone

from .ads_units import report_order_unit, unit_sellers
from .models import WebcakeReportBinding, WebcakeReportOrder, WebcakeSourceOrder

DAY = date(2026, 11, 10)


def person(team, code, title):
    return {'uuid': str(uuid4()), 'team_uuid': team, 'code': code, 'name': code, 'job_title': title, 'rank': 'staff'}


class PlatformSalesTests(TestCase):
    def setUp(self):
        self.th, self.my = str(uuid4()), str(uuid4())
        self.th_fb, self.th_gg = person(self.th, 'THFB', 'Ads Facebook'), person(self.th, 'THGG', 'Ads Google')
        self.my_fb, self.my_gg = person(self.my, 'MYFB', 'Ads Facebook'), person(self.my, 'MYGG', 'Ads Google')
        people = [self.th_fb, self.th_gg, self.my_fb, self.my_gg]
        teams = [{'uuid': self.th, 'name': 'Thái Lan', 'code': 'TH', 'units': ['FB', 'GG']},
                 {'uuid': self.my, 'name': 'Malaysia', 'code': 'MY', 'units': ['FB', 'GG']}]
        self.ctx = {'employee_uuid': str(uuid4()), 'role': 'ceo', 'team_read_access': True, 'teams': teams,
                    'write_teams': teams, 'employees': people, 'performance_employees': people, 'unit_scope': {}}
        self.bindings = {}
        # Thái Lan: the Ads Facebook person also sold from Google clicks; the Ads Google person from a Facebook click.
        for p, platform, amount in [(self.th_fb, 'facebook', 100), (self.th_fb, 'google', 200), (self.th_fb, '', 300),
                                    (self.th_gg, 'google', 400), (self.th_gg, '', 500), (self.th_gg, 'facebook', 600),
                                    (self.my_fb, 'google', 1000), (self.my_gg, 'facebook', 2000)]:
            self.order(p, platform, amount)

    def order(self, p, platform, amount):
        now = timezone.now()
        binding = self.bindings.get(p['uuid']) or WebcakeReportBinding.objects.create(
            organization_id='org-' + p['team_uuid'], page_id=uuid4(), employee_uuid=p['uuid'], team_uuid=p['team_uuid'],
            employee_code=p['code'], date_from=DAY, new_orders_from=now, price_mode='source', currency='VND')
        self.bindings[p['uuid']] = binding
        source = WebcakeSourceOrder.objects.create(organization_id=binding.organization_id, source_id=uuid4(), source_created_at=now,
                                                   source_updated_at=now, last_seen_at=now, platform=platform)
        WebcakeReportOrder.objects.create(source=source, binding=binding, date=DAY, state='accepted', reason='',
                                          amount=Decimal(amount), currency='VND', business_hash=str(uuid4()))

    def total(self, team, unit):
        orders = WebcakeReportOrder.objects.filter(binding__team_uuid=team, state='accepted')
        if unit:
            orders = orders.filter(report_order_unit(self.ctx, team, unit))
        return sum(o.amount for o in orders)

    def test_each_table_counts_its_platform_and_the_two_add_up_to_the_team(self):
        self.assertEqual(self.total(self.th, 'GG'), 200 + 400 + 500)  # Google clicks + no click of the Ads Google person
        self.assertEqual(self.total(self.th, 'FB'), 100 + 300 + 600)  # Facebook clicks + no click of everyone else
        self.assertEqual(self.total(self.th, 'GG') + self.total(self.th, 'FB'), self.total(self.th, ''))

    def test_teams_never_mix(self):
        self.assertEqual(self.total(self.my, 'GG'), 1000)
        self.assertEqual(self.total(self.my, 'FB'), 2000)
        self.assertEqual(self.total(self.th, '') + self.total(self.my, ''), sum(o.amount for o in WebcakeReportOrder.objects.all()))

    def test_a_person_selling_on_both_platforms_has_a_row_in_both_tables(self):
        self.assertEqual(unit_sellers(self.ctx, self.th, 'GG', [DAY]), {self.th_fb['uuid'], self.th_gg['uuid']})
        self.assertEqual(unit_sellers(self.ctx, self.th, 'FB', [DAY]), {self.th_fb['uuid'], self.th_gg['uuid']})
        self.assertEqual(unit_sellers(self.ctx, self.my, 'GG', [DAY]), {self.my_fb['uuid']})  # never Thái Lan's people

    def test_the_sales_column_and_the_product_report_read_the_same_orders(self):
        from .product_report import unit_orders
        from .webcake_reporting import apply_report_sales
        people = [{'key': f"{self.th}/{p['uuid']}", 'employee_uuid': p['uuid'], 'team_uuid': self.th, 'name': p['code'],
                   'employee_code': p['code']} for p in (self.th_fb, self.th_gg)]
        for unit, want in (('GG', {self.th_fb['uuid']: 200, self.th_gg['uuid']: 900}),
                           ('FB', {self.th_fb['uuid']: 400, self.th_gg['uuid']: 600})):
            base = {'source': 'facebook_sheet', 'groups': {'employee_uuid': [dict(p) for p in people],
                    'employee_date': [{**p, 'date': str(DAY), 'value': None, 'count': None} for p in people]}}
            out = apply_report_sales(base, {'unit': unit}, self.ctx, [DAY], self.th)
            got = {r['employee_uuid']: Decimal(r['value']) for r in out['groups']['employee_date'] if r.get('value') is not None}
            self.assertEqual(got, {k: Decimal(v) for k, v in want.items()}, unit)
            product_orders = unit_orders(out, WebcakeReportOrder.objects.filter(binding__team_uuid=self.th))
            self.assertEqual(sum(o.amount for o in product_orders), sum(want.values()), unit)
