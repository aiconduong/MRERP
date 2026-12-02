"""CPQC 'vit_only' rule: same as the accounting Apps Script (second '-' segment exactly VIT)."""
from decimal import Decimal
from .models import CampaignDay, CampaignReset
from .cpqc import is_vit
from .test_cpqc import CpqcTests


class VitOnlyTests(CpqcTests):
    def test_name_rule_matches_the_sheet(self):
        for name in ['NV001 - VIT - QA', 'LINHTX-VIT-PIANO - Test 2/8 VD3', 'A-vit-B', 'X - VIT']:
            self.assertTrue(is_vit(name), name)
        for name in ['DUNGEDU - TEST - DATA - ST2', 'test camp 0711', 'VIT', 'NV001 - VITA - QA', '', None]:
            self.assertFalse(is_vit(name), name)

    def test_vit_only_drops_test_and_misnamed_campaigns(self):
        job = CampaignReset.objects.filter(status='complete').order_by('-created_at').first()
        for cid, name in [('2', 'NV001 - TEST - QA'), ('3', 'random camp')]:
            CampaignDay.objects.create(reset=job, campaign_id=cid, name=name, source_status='ACTIVE', date='2026-10-01',
                                       spend='10', employee_uuid=self.me, team_uuid=self.team, employee_code='NV001', basis='initial')
        rules = self.data['rules']
        self.publish(rules=rules)
        everything = Decimal(self.report().data['metrics']['ad_cost'])
        self.publish(rules={**rules, 'mode': 'vit_only'})
        vit = Decimal(self.report().data['metrics']['ad_cost'])
        self.assertEqual(everything - vit, Decimal('20') * Decimal('26250'))
        self.assertEqual(vit, Decimal('82.32') * Decimal('26250'))

    def test_vit_only_takes_no_campaign_list(self):
        r = self.preview(rules={**self.data['rules'], 'mode': 'vit_only', 'campaigns': ['act_123/1']})
        self.assertEqual(r.status_code, 400)
