"""ADR-0118 (user 28/11/2026: "admin sửa THANHTT thành THANHNN thì tự động nhận diện và cộng doanh số vào người này";
"cả CEO và Leader"; "như sheet là leader sửa luôn tên, sau đó nhận diện luôn"): a typo'd Ads code is corrected to the
right code once; every cost (GG, FB) and form order carrying it then counts as the right code, past and future."""
from datetime import date
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone

from . import test_ads_codes as _codes, test_webcake_order_attribution as _attribution, test_webcake_webhook as _webhook
from .models import AdsCodeAlias, AdsCodeFix, Audit, GoogleAdsCampaignDay, Order, WebcakeWebhookInbox

FIX_URL = '/api/v1/crm/google/ads-codes/fixes/'
USD = Decimal('26250')  # default USD/VND box


class CodeFixReportTests(TestCase):
    setUp = _codes.Base.setUp
    as_role = _codes.Base.as_role
    costs = _codes.Base.costs
    gg_report = _codes.NewCodeRowTests.gg_report

    def campaigns(self):
        for cid, name, usd in [('11', 'THANHNN - VIT - CLOTHING BAG - 23/11 - C1', 10), ('12', 'THANHTT - VIT - TOILET BRUSH - 23/11 - C1', 1)]:
            GoogleAdsCampaignDay.objects.create(account=self.account, campaign_id=cid, name=name, status='ENABLED', date=date(2026, 11, 19),
                                                cost_micros=usd * 1_000_000, currency='USD', source_revision='r' * 64, fetched_at=timezone.now())

    def fix(self, wrong='THANHTT', right='THANHNN'):
        return self.client.post(FIX_URL, {'team': self.team, 'wrong': wrong, 'right': right}, format='json')

    def rows(self):
        return {p['name']: p for p in self.gg_report()['groups']['employee_uuid']}

    def test_fixing_a_typo_merges_its_row_into_the_right_code_and_keeps_the_total(self):
        self.campaigns()
        before = self.gg_report()['metrics']['ad_cost']
        r = self.fix()
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([(f['wrong'], f['right']) for f in r.data['fixes']], [('THANHTT', 'THANHNN')])
        rows = self.rows()
        self.assertNotIn('Nhân sự mới · THANHTT', rows)
        self.assertEqual(Decimal(rows['Nhân sự mới · THANHNN']['ad_cost']), 11 * USD)
        self.assertEqual(rows['Nhân sự mới · THANHNN']['fixed_from'], ['THANHTT'])
        self.assertEqual(self.gg_report()['metrics']['ad_cost'], before)
        self.assertTrue(Audit.objects.filter(action='ads_code_fixed').exists())

    def test_the_fixed_row_reaches_the_web_response_with_its_typo(self):
        """Through the real report endpoint: the sales and history steps rebuild person rows (person_refs)."""
        from . import cpqc
        self.campaigns(); self.fix()
        def sheet(params, ctx, details=True):
            return {'groups': {'employee_uuid': [], 'employee_date': []}}
        with patch.object(cpqc, 'report_sheet', sheet):
            r = self.client.get('/api/v1/crm/reports/', {'report_source': 'facebook_sheet', 'team': self.team, 'unit': 'GG',
                                                          'from': '2026-11-19', 'to': '2026-11-19'})
        self.assertEqual(r.status_code, 200, r.content)
        people = {p['name']: p for p in r.data['groups']['employee_uuid']}
        self.assertEqual(people['Nhân sự mới · THANHNN']['fixed_from'], ['THANHTT'])
        self.assertNotIn('Nhân sự mới · THANHTT', people)
        from .sheet_metrics import person_refs  # the Webcake sales / Sheet history steps keep it too
        self.assertEqual(person_refs([people['Nhân sự mới · THANHNN']])[0]['fixed_from'], ['THANHTT'])

    def test_mapping_the_right_code_later_takes_the_typo_too(self):
        self.campaigns(); self.fix()
        AdsCodeAlias.objects.create(team_uuid=self.team, code='THANHNN', employee_uuid=self.gg, created_by=self.lead)
        costs, _, _, _ = self.costs()
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), 11 * USD)
        from .cpqc import team_code_owners
        self.assertEqual(dict(team_code_owners(self.team))['THANHTT'], self.gg)  # Facebook code table too

    def test_undo_brings_the_row_back(self):
        self.campaigns()
        fix = self.fix().data['fixes'][0]
        r = self.client.delete(FIX_URL + fix['uuid'] + '/')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['fixes'], [])
        self.assertIn('Nhân sự mới · THANHTT', self.rows())

    def test_a_chain_is_flattened_and_a_loop_is_refused(self):
        self.assertEqual(self.fix('THANHT', 'THANHTT').status_code, 201)
        self.assertEqual(self.fix('THANHTT', 'THANHNN').status_code, 201)
        self.assertEqual(dict(AdsCodeFix.objects.values_list('wrong', 'right')), {'THANHT': 'THANHNN', 'THANHTT': 'THANHNN'})
        r = self.fix('THANHNN', 'THANHT')
        self.assertEqual(r.status_code, 400)
        self.assertIn('vòng', str(r.data))

    def test_bad_input_and_a_code_that_already_has_a_person_are_refused(self):
        AdsCodeAlias.objects.create(team_uuid=self.team, code='TULT', employee_uuid=self.gg, created_by=self.lead)
        for wrong, right in [('THANH TT', 'THANHNN'), ('THANHNN', 'THANHNN'), ('TULT', 'THANHNN')]:
            self.assertEqual(self.fix(wrong, right).status_code, 400, (wrong, right))
        self.assertIn('TULT', str(self.fix('TULT', 'THANHNN').data))
        self.assertFalse(AdsCodeFix.objects.exists())

    def test_ads_staff_and_another_team_cannot_fix(self):
        self.as_role('ads')
        self.assertIn(self.fix().status_code, {403, 404})
        r = self.client.post(FIX_URL, {'team': self.other, 'wrong': 'THANHTT', 'right': 'THANHNN'}, format='json')
        self.assertIn(r.status_code, {403, 404})
        self.assertFalse(AdsCodeFix.objects.exists())


class CodeFixOrderTests(TestCase):
    send = _webhook.WebhookTests.send
    process = _webhook.WebhookTests.process
    receipt = _attribution.AttributionTests.receipt

    def setUp(self):
        _attribution.AttributionTests.setUp(self)

    def test_a_typo_on_the_form_goes_to_the_right_person(self):
        team = self.c['report_webhook']['team_uuid']
        AdsCodeFix.objects.create(team_uuid=team, wrong='BBX', right='BBB', created_by=uuid4())
        self.receipt(801, radio='BBX', ad=False); self.process()
        row = WebcakeWebhookInbox.objects.get(display_id='801')
        self.assertEqual(row.state, 'accepted', row.reason)
        self.assertEqual(str(Order.objects.get().employee_uuid), self.ctx['employees'][1]['uuid'])
