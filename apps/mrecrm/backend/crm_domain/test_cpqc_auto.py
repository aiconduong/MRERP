"""ADR-0097: newly read Facebook accounts join the month's CPQC rule at the rate already in CRM."""
from datetime import date
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from . import test_campaigns as base
from .cpqc_auto import current_policy
from .models import Audit, CampaignAccount, CpqcPolicy
from .source_accounts import _lock, mirror
from django.db import transaction

GOOGLE = {'account_id': '1234567890', 'currency': 'USD', 'rate': '25000'}


def row(account_id, name, currency='USD'):
    return {'id': account_id, 'name': name, 'currency': currency, 'timezone_name': 'Asia/Ho_Chi_Minh', 'account_status': 1}


@override_settings(CACHES={'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache', 'LOCATION': 'cpqc-auto-tests'}})
class AutoExtendTests(TestCase):
    setUp_base = base.CampaignTests.setUp

    def setUp(self):
        self.setUp_base()
        cache.clear()
        self.connection.source_id = 'team-0123456789ab'; self.connection.source_revision = 'a' * 64; self.connection.save()
        CampaignAccount.objects.filter(connection=self.connection).update(available=False)
        self.old = CampaignAccount.objects.create(connection=self.connection, account_id='act_1', name='EDU 1', currency='USD', timezone='Asia/Ho_Chi_Minh')
        today = timezone.localdate()
        self.start, self.end = today.replace(day=1), today.replace(day=28)

    def policy(self, accounts, committed=True, mode='vit_only'):
        return CpqcPolicy.objects.create(team_uuid=self.team, actor_uuid=self.me, date_from=self.start, date_to=self.end,
                                         rules={'mode': mode, 'campaigns': [], 'accounts': accounts}, evidence='Leader điền tỷ giá tháng',
                                         baseline='x', committed_at=timezone.now() if committed else None)

    def read(self, rows):
        with transaction.atomic():
            return mirror(_lock(self.connection.pk), rows, self.me)

    def test_new_account_joins_with_the_rule_rate_and_google_entries_stay(self):
        first = self.policy([{'account_id': 'act_1', 'currency': 'USD', 'rate': '26250'}, GOOGLE])
        self.read([row('act_1', 'EDU 1'), row('act_115', 'EDU 115')])
        now = current_policy(self.team)
        self.assertNotEqual(now.pk, first.pk)
        self.assertEqual(now.rules['mode'], 'vit_only')
        self.assertIn({'account_id': 'act_115', 'currency': 'USD', 'rate': '26250'}, now.rules['accounts'])
        self.assertIn(GOOGLE, now.rules['accounts'])
        self.assertEqual((now.date_from, now.date_to), (first.date_from, first.date_to))
        self.assertTrue(Audit.objects.filter(action='cpqc.policy.auto_extend', object_uuid=now.pk).exists())
        # Reading again adds nothing more.
        self.read([row('act_1', 'EDU 1'), row('act_115', 'EDU 115')])
        self.assertEqual(current_policy(self.team).pk, now.pk)
        self.assertEqual(self.client.get('/api/v1/crm/campaigns/source/', {'team': self.team}).json()['policy_pending'], [])

    def test_no_single_rate_or_no_rule_never_guesses_and_is_listed(self):
        first = self.policy([{'account_id': 'act_1', 'currency': 'USD', 'rate': '26250'},
                             {'account_id': 'act_2', 'currency': 'USD', 'rate': '26000'}])
        CampaignAccount.objects.create(connection=self.connection, account_id='act_2', name='EDU 2', currency='USD', timezone='Asia/Ho_Chi_Minh')
        self.read([row('act_1', 'EDU 1'), row('act_2', 'EDU 2'), row('act_115', 'EDU 115'), row('act_9', 'PH 9', 'PHP')])
        self.assertEqual(current_policy(self.team).pk, first.pk)
        pending = self.client.get('/api/v1/crm/campaigns/source/', {'team': self.team}).json()['policy_pending']
        self.assertEqual(pending, ['EDU 115', 'PH 9'])
        first.delete()
        self.read([row('act_1', 'EDU 1')])
        self.assertIsNone(current_policy(self.team))

    def test_shared_source_and_uncommitted_drafts_are_left_alone(self):
        draft = self.policy([{'account_id': 'act_1', 'currency': 'USD', 'rate': '26250'}], committed=False)
        self.read([row('act_1', 'EDU 1'), row('act_115', 'EDU 115')])
        self.assertEqual(CpqcPolicy.objects.filter(team_uuid=self.team).count(), 1)
        committed = self.policy([{'account_id': 'act_1', 'currency': 'USD', 'rate': '26250'}])
        self.connection.source_id = 'legacy'; self.connection.save()
        self.read([row('act_1', 'EDU 1'), row('act_116', 'EDU 116')])
        self.assertEqual(current_policy(self.team).pk, committed.pk)
        self.assertTrue(CpqcPolicy.objects.filter(pk=draft.pk, committed_at__isnull=True).exists())

    def test_reports_use_the_extended_rule(self):
        from .cpqc import sources
        self.policy([{'account_id': 'act_1', 'currency': 'USD', 'rate': '26250'}])
        self.read([row('act_1', 'EDU 1'), row('act_115', 'EDU 115')])
        _, _, policies, _ = sources(self.team, self.start, self.end)
        # Reports take the last committed rule covering a day (policies are ordered by commit time).
        latest = [p for p in policies if p.date_from <= self.start <= p.date_to][-1]
        self.assertEqual(latest.pk, current_policy(self.team).pk)
        self.assertIn('act_115', {a['account_id'] for a in latest.rules['accounts']})
