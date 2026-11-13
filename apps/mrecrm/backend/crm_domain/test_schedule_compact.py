from unittest.mock import patch
from django.test import TestCase
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied
from .test_campaigns import CampaignTests
from .models import CampaignSchedule


class CompactScheduleTests(TestCase):
    setUp = CampaignTests.setUp
    path = '/api/v1/crm/campaigns/schedule/'

    def schedule(self):
        return CampaignSchedule.objects.create(connection=self.connection, actor_uuid=self.me, mode='selective', enabled=True)

    def test_compact_preserves_state_without_computing_inventory(self):
        self.schedule()
        with patch('crm_domain.selective_sync.status_data', return_value={'accounts': []}) as details:
            compact = self.client.get(self.path, {'team': self.team, 'compact': '1'})
            details.assert_not_called()
            full = self.client.get(self.path, {'team': self.team})
        self.assertEqual(compact.status_code, 200)
        self.assertEqual(full.status_code, 200)
        self.assertNotIn('selective', compact.data)
        self.assertEqual(compact.data, {k: v for k, v in full.data.items() if k != 'selective'})

    def test_compact_keeps_team_and_role_checks(self):
        self.schedule()
        self.assertEqual(self.client.get(self.path, {'team': self.other_team, 'compact': '1'}).status_code, 403)
        for role in ('ads', 'viewer', 'accountant'):
            self.ctx['role'] = role
            self.assertEqual(self.client.get(self.path, {'team': self.team, 'compact': '1'}).status_code, 403)

    def test_compact_still_requires_current_valid_identity(self):
        self.schedule()
        for error in (AuthenticationFailed('Expired session'), PermissionDenied('Inactive employment')):
            with patch('crm_domain.identity.fetch_context', side_effect=error):
                self.assertIn(self.client.get(self.path, {'team': self.team, 'compact': '1'}).status_code, (401, 403))

    def test_compact_does_not_skip_explicit_money_check(self):
        self.schedule()
        with patch('crm_domain.selective_sync.money_check', return_value={'difference': '0'}) as check:
            result = self.client.get(self.path, {'team': self.team, 'compact': '1', 'check': '1', 'from': str(self.day), 'to': str(self.day)})
        self.assertEqual(result.status_code, 200)
        check.assert_called_once()
        self.assertEqual(result.data, {'difference': '0'})
