"""ADR-0113 (user 28/11/2026): the Leader adds the Team's Facebook ad accounts by ID (+ on the CPQC source table)."""
from unittest.mock import patch

from django.test import TestCase

from . import test_campaigns as base
from .models import Audit, CampaignAccount, CampaignCollection, CampaignCollectionItem
from .reader_client import MetaError

URL = '/api/v1/crm/campaigns/source/accounts/'
REV = 'a' * 64
NEW, BACK, DENIED = 'act_2894000000000001', 'act_1419000000000002', 'act_1799000000000003'


def meta(path, params=None):
    account = (params or {}).get('account')
    if account == DENIED:
        raise MetaError('account_permission')
    names = {NEW: 'MR - EDU 131', BACK: 'MR - EDU 83'}
    return {'revision': REV, 'data': {'id': account, 'name': names.get(account, 'X'), 'currency': 'USD', 'timezone_name': 'Asia/Shanghai'}}


class ManualAccountsTests(TestCase):
    setUp_base = base.CampaignTests.setUp

    def setUp(self):
        self.setUp_base()
        self.connection.source_revision = REV
        self.connection.source_id = 'team-' + 'c' * 12
        self.connection.save()
        self.ctx['write_teams'] = list(self.ctx['teams'])
        # CRM switched this one off on 18/11 when the token stopped listing it.
        CampaignAccount.objects.create(connection=self.connection, account_id=BACK, name='MR - EDU 83', currency='USD',
                                       timezone='Asia/Shanghai', available=False)
        CampaignAccount.objects.create(connection=self.connection, account_id='act_1065212755871475', name='MR - EDU 85',
                                       currency='USD', timezone='Asia/Shanghai')

    def add(self, ids, team=None):
        with patch('crm_domain.reader_client.MetaClient.call', side_effect=meta), \
                patch('crm_domain.campaign_collection.dispatch'):
            with self.captureOnCommitCallbacks(execute=True):
                return self.client.post(URL, {'team': team or self.team, 'ids': ids}, format='json')

    def test_leader_adds_new_brings_back_switched_off_and_reports_the_rest(self):
        r = self.add(f'{NEW}\n{BACK[4:]}\n{DENIED}\nact_1065212755871475\n12345\n{NEW}')
        self.assertEqual(r.status_code, 200, r.data)
        states = [(x['input'], x['state']) for x in r.data['results']]
        self.assertEqual(states, [(NEW, 'added'), (BACK[4:], 'reactivated'), (DENIED, 'permission'), ('act_1065212755871475', 'exists'), ('12345', 'invalid')])
        self.assertEqual(r.data['results'][0]['name'], 'MR - EDU 131')
        self.assertTrue(CampaignAccount.objects.get(account_id=NEW).available)
        self.assertTrue(CampaignAccount.objects.get(account_id=BACK).available)
        self.assertFalse(CampaignAccount.objects.filter(account_id=DENIED).exists())  # never stored without access
        batch = CampaignCollection.objects.get()
        self.assertEqual(batch.date_from.day, 1)
        self.assertEqual({i.account.account_id for i in CampaignCollectionItem.objects.filter(collection=batch)}, {NEW, BACK})
        self.assertTrue(Audit.objects.filter(action='campaign.source_accounts_manual').exists())

    def test_ads_staff_and_other_team_are_refused(self):
        self.ctx['role'] = 'ads'
        self.assertEqual(self.add(NEW).status_code, 403)
        self.ctx['role'] = 'leader'
        self.assertEqual(self.add(NEW, team=self.other_team).status_code, 403)
        self.assertFalse(CampaignAccount.objects.filter(account_id=NEW).exists())

    def test_empty_too_many_and_no_token(self):
        self.assertEqual(self.add('').status_code, 400)
        self.assertEqual(self.add('\n'.join(f'act_{1000000000 + i}' for i in range(21))).status_code, 400)
        self.connection.source_revision = ''
        self.connection.save()
        self.assertEqual(self.add(NEW).status_code, 400)

    def test_account_shared_with_another_team_is_added_and_named(self):
        from .models import CampaignConnection
        other = CampaignConnection.objects.create(team_uuid=self.other_team)
        CampaignAccount.objects.create(connection=other, account_id=NEW, name='MR - TREND 05', currency='USD', timezone='Asia/Shanghai')
        r = self.add(NEW)
        self.assertEqual((r.data['results'][0]['state'], r.data['results'][0]['shared_with']), ('added', ['Team khác']))
