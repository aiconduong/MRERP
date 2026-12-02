"""Prod 28/11/2026: the Quảng cáo page showed "Bạn không được cấp quyền…" for the CEO. The Team's last Facebook
collection of the month (11/11) listed accounts that are no longer read (available=False), so reading its progress
was refused and the whole page showed the error. A batch the viewer may not see is now simply not shown (no data
from it is disclosed); actions on it stay refused."""
from django.test import TestCase

from .models import CampaignAccount, CampaignCollection
from . import test_campaign_collection as base  # module import: do not rerun its tests here

URL = '/api/v1/crm/campaigns/collections/'


class ClosedAccountCollectionTests(TestCase):
    setUp = base.CollectionTests.setUp
    start = base.CollectionTests.start
    action = base.CollectionTests.action

    def get(self):
        return self.client.get(URL, {'team': self.team, 'from': str(self.day), 'to': str(self.day)})

    def batch_with_closed_account(self, status):
        self.assertIn(self.start().status_code, {201, 202})
        batch = CampaignCollection.objects.get()
        CampaignCollection.objects.filter(pk=batch.pk).update(status=status)
        CampaignAccount.objects.filter(pk=self.account.pk).update(available=False)
        return batch

    def test_finished_batch_with_a_closed_account_is_not_an_error(self):
        self.batch_with_closed_account('complete')
        r = self.get()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNone(r.data['collection'])

    def test_open_batch_with_a_closed_account_shows_busy_not_an_error(self):
        batch = self.batch_with_closed_account('collecting')
        r = self.get()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNone(r.data['collection'])
        self.assertTrue(r.data['busy_elsewhere'])
        self.assertEqual(self.action(batch, 'pause').status_code, 403)  # actions on it stay refused

    def test_visible_batch_is_still_shown(self):
        self.assertIn(self.start().status_code, {201, 202})
        r = self.get()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNotNone(r.data['collection'])

    def test_other_team_still_refused(self):
        r = self.client.get(URL, {'team': self.other_team, 'from': str(self.day), 'to': str(self.day)})
        self.assertEqual(r.status_code, 403)
