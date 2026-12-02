"""CPQC rules are the same every month: the latest committed policy carries forward."""
from decimal import Decimal
from django.core.cache import cache
from django.test import override_settings
from .models import CampaignDay
from .test_cpqc import CpqcTests

MISSING = 'Chưa xác nhận quy tắc CPQC cho một số ngày.'


class CarryForwardTests(CpqcTests):
    def november(self, **changes):
        return self.report(**{'from': '2026-11-01', 'to': '2026-11-30', **changes}).data

    def setUp(self):
        super().setUp()
        job = self.snapshot('5', day='2026-11-02')
        CampaignDay.objects.create(reset=job, campaign_id='2', name='NV001 - TEST - QA', source_status='ACTIVE',
                                   date='2026-11-02', spend='7', employee_uuid=self.me, team_uuid=self.team,
                                   employee_code='NV001', basis='initial')

    def test_new_month_uses_last_month_rules(self):
        self.publish(rules={**self.data['rules'], 'mode': 'vit_only'})
        data = self.november()
        self.assertNotIn(MISSING, data['issues'])
        self.assertEqual(Decimal(data['metrics']['ad_cost']), Decimal('5') * Decimal('26250'))

    def test_cached_multi_day_path_carries_too(self):
        self.publish(rules={**self.data['rules'], 'mode': 'vit_only'})
        cache.clear()
        with override_settings(CRM_REPORT_CACHE_ENABLED=True):
            first = self.november()
            again = self.november()
        cache.clear()
        for data in (first, again):
            self.assertNotIn(MISSING, data['issues'])
            self.assertEqual(Decimal(data['metrics']['ad_cost']), Decimal('5') * Decimal('26250'))

    def test_new_policy_replaces_the_carried_one(self):
        self.publish(rules={**self.data['rules'], 'mode': 'vit_only'})
        self.publish(**{'from': '2026-11-01', 'to': '2026-11-30'},
                     rules={'accounts': [{'account_id': 'act_123', 'currency': 'USD', 'rate': '26000'}],
                            'mode': 'all_recognized', 'campaigns': []})
        self.assertEqual(Decimal(self.november()['metrics']['ad_cost']), Decimal('12') * Decimal('26000'))

    def test_a_later_policy_never_applies_backwards(self):
        self.publish(**{'from': '2026-11-01', 'to': '2026-11-30'},
                     rules={'accounts': [{'account_id': 'act_123', 'currency': 'USD', 'rate': '30000'}], 'mode': 'all_recognized', 'campaigns': []})
        data = self.report().data  # October is before the Team's first rule: the default, never November's rate.
        self.assertNotIn(MISSING, data['issues'])
        self.assertEqual(Decimal(data['metrics']['ad_cost']), Decimal('82.32') * Decimal('26250'))

    def test_no_policy_at_all_uses_the_default(self):
        # ADR-0108: a Team with no rule counts VIT campaigns at its month box, like Google; TEST campaigns are left out.
        data = self.november()
        self.assertNotIn(MISSING, data['issues'])
        self.assertEqual(Decimal(data['metrics']['ad_cost']), Decimal('5') * Decimal('26250'))
