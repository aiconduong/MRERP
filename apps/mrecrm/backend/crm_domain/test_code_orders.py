"""ADR-0122 (user 02/12/2026, "Tab + cộng đơn theo mã"): an order whose form Ads code belongs to nobody of the Team is
counted for the Team under the code; mapping the code to a person moves it with no reprocessing.

ADR-0128 (user 03/12/2026): until an ERP profile holds the code those orders are in the Team's one "Chưa nhận diện"
row, and only the ERP profile maps a code."""
from datetime import date

from django.test import TestCase

from . import test_webcake_order_attribution as _attribution
from .ads_code_fix import UNASSIGNED, code_person, code_targets, release_code, sources_of, target_of, unowned_code_sales
from .models import AdsCodeAlias, Order, WebcakeReportOrder, WebcakeWebhookInbox


class CodeOrderTests(TestCase):
    send = _attribution.AttributionTests.send
    process = _attribution.AttributionTests.process
    receipt = _attribution.AttributionTests.receipt

    def setUp(self):
        _attribution.AttributionTests.setUp(self)
        self.team = self.c['report_webhook']['team_uuid']

    def counted(self, display, code):
        self.receipt(display, radio=code, ad=False)
        self.process()
        return WebcakeWebhookInbox.objects.get(display_id=str(display))

    def test_an_unknown_code_is_counted_for_the_team_under_the_code(self):
        row = self.counted(701, 'DAT')
        self.assertEqual(row.state, 'accepted', row.reason)
        report = WebcakeReportOrder.objects.get(state='accepted')
        self.assertEqual((report.binding.attribution_key, str(report.binding.employee_uuid)), ('code:DAT', code_person(self.team, 'DAT')))
        self.assertEqual(str(report.binding.team_uuid), self.team)
        self.assertEqual(Order.objects.get().employee_name, 'Chưa nhận diện · DAT')
        day = report.date
        self.assertEqual(unowned_code_sales(self.team, [day]), [('DAT', str(day))])
        self.assertEqual(target_of(self.team, code_person(self.team, 'DAT')), UNASSIGNED)

    def test_mapping_the_code_moves_the_order_to_the_person(self):
        self.counted(702, 'DAT')
        person = self.ctx['employees'][1]
        AdsCodeAlias.objects.create(team_uuid=self.team, code='DAT', employee_uuid=person['uuid'], created_by=person['uuid'])
        stand_in = code_person(self.team, 'DAT')
        self.assertEqual(target_of(self.team, stand_in), person['uuid'])         # reports read the code table
        self.assertIn(stand_in, sources_of(self.team, [person['uuid']]))
        self.assertEqual(unowned_code_sales(self.team, [WebcakeReportOrder.objects.get().date]), [])
        release_code(self.team, 'DAT', person['uuid'], person['name'])
        order = Order.objects.get()
        self.assertEqual((str(order.employee_uuid), order.employee_name), (person['uuid'], person['name']))

    def unrecognised_report(self, day):
        from .sheet_metrics import summarize_report
        from .webcake_reporting import apply_report_sales
        row = dict(key=f'{self.team}/__unassigned__', employee_uuid=None, team_uuid=self.team, name='Chưa nhận diện', employee_code='')
        base = summarize_report([dict(row, date=str(day), value=None, count=None, ad_cost=None)], [row], [day],
                                {self.team: True}, 'facebook_sheet')
        return apply_report_sales(base, {}, self.ctx, [day], self.team)

    def test_the_report_counts_the_unrecognised_row_then_the_person_row(self):
        from .sheet_metrics import summarize_report
        from .webcake_reporting import apply_report_sales
        from .test_team_onboarding_simulation import erp_code
        self.counted(703, 'DAT')
        day = WebcakeReportOrder.objects.get().date
        result = self.unrecognised_report(day)
        self.assertEqual(result['groups']['employee_date'][0]['count'], 1)
        self.assertEqual(result['metrics']['count'], 1)
        # The code is filled on Person B's ERP profile: the same order now counts on Person B's row.
        person = self.ctx['employees'][1]
        erp_code(self.team, 'DAT', person['uuid'])
        self.assertIsNone(self.unrecognised_report(day)['groups']['employee_date'][0]['count'])
        prow = dict(key=f"{self.team}/{person['uuid']}", employee_uuid=person['uuid'], team_uuid=self.team, name=person['name'],
                    employee_code='BBB')
        base = summarize_report([dict(prow, date=str(day), value=None, count=None, ad_cost=None)], [prow], [day],
                                {self.team: True}, 'facebook_sheet')
        result = apply_report_sales(base, {}, self.ctx, [day], self.team)
        self.assertEqual(result['groups']['employee_date'][0]['count'], 1)
        order = Order.objects.get()
        self.assertEqual(str(order.employee_uuid), person['uuid'])  # the ERP sync moved the order too

    def test_the_orders_link_of_the_unrecognised_row_lists_code_orders(self):
        from unittest.mock import patch
        from rest_framework.test import APIClient
        self.counted(709, 'DAT')
        ctx = {**self.ctx, 'role': 'leader', 'team_read_access': True}
        with patch('crm_domain.identity.fetch_context', side_effect=lambda request: ctx):
            r = APIClient().get('/api/v1/crm/orders/', {'team': self.team, 'employee': 'unassigned'})
        self.assertEqual(r.status_code, 200, r.content)
        rows = r.json()['results'] if isinstance(r.json(), dict) else r.json()
        self.assertEqual(len(rows), 1)

    def test_a_code_two_people_share_still_waits_for_a_reviewer(self):
        a, b = self.ctx['employees']
        self.ctx['performance_employees'] = [{**a, 'code': 'DUO'}, {**b, 'code': 'DUO'}]
        row = self.counted(704, 'DUO')
        self.assertEqual((row.state, row.reason), ('pending', 'radio_identity_unverified'))
        self.assertFalse(WebcakeReportOrder.objects.exists())

    def test_a_code_of_another_team_is_never_counted_here(self):
        from uuid import uuid4
        AdsCodeAlias.objects.create(team_uuid=uuid4(), code='TULT', employee_uuid=uuid4(), created_by=uuid4())
        row = self.counted(705, 'TULT')
        self.assertNotEqual(row.state, 'accepted')
        self.assertFalse(code_targets(self.team))

    def test_a_repeat_under_the_code_is_still_dropped(self):
        self.receipt(706, radio='DAT', phone='0900000706', ad=False)
        self.receipt(707, radio='DAT', phone='0900000706', ad=False)
        for _ in range(2):
            self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='707').reason, 'duplicate_auto_excluded')

    def test_a_form_code_never_waits_for_facebook(self):
        from unittest.mock import patch
        from .reader_client import MetaError
        self.receipt(708, radio='BBB')  # BBB is Person B; the link carries an ad id
        with patch('crm_domain.webcake_order_attribution.lookup', side_effect=MetaError('invalid_data')) as asked:
            self.process()
        row = WebcakeWebhookInbox.objects.get(display_id='708')
        self.assertEqual(row.state, 'accepted', row.reason)
        self.assertFalse(asked.called)
        self.assertEqual(str(Order.objects.get().employee_uuid), self.ctx['employees'][1]['uuid'])
