"""ADR-0080 phase 1: Team CPQC source view (identity, accounts, access, CPQC state)."""
import json
from datetime import timedelta
from unittest.mock import patch
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from . import test_campaigns as base
from .models import CampaignAccount, CampaignConnection, CampaignReset

REV = 'a' * 64
TOKEN = 'FAKE-ONLY-SOURCE-TOKEN'
URL = '/api/v1/crm/campaigns/source/'
INFO = {'revision': REV, 'identity': {'id': '122129416923024771', 'name': 'EDU'}, 'app': {'id': '1287450093312214', 'name': 'MRE CRM Reader'},
        'permissions': ['ads_read'], 'accounts': [{'id': 'act_123', 'name': 'Shared QA', 'currency': 'USD', 'account_status': 1,
                                                   'business': {'id': '1029384756', 'name': 'MR ECOM BM'}}]}


@override_settings(CACHES={'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache', 'LOCATION': 'campaign-source-tests'}})
class CampaignSourceTests(TestCase):
    setUp_base = base.CampaignTests.setUp

    def setUp(self):
        self.setUp_base()
        cache.clear()
        self.connection.source_revision = REV; self.connection.save()
        self.missing = CampaignAccount.objects.create(connection=self.connection, account_id='act_115', name='EDU 115', currency='USD', timezone='Asia/Shanghai')

    def refresh(self, info=INFO):
        with patch('crm_domain.reader_client.MetaClient.call', return_value=info) as call:
            response = self.client.post(URL, {'team': self.team, 'action': 'refresh'}, format='json')
        return response, call

    def test_before_refresh_shows_accounts_without_identity(self):
        data = self.client.get(URL, {'team': self.team}).json()
        self.assertEqual(data['source']['fingerprint'], REV[:8])
        self.assertNotIn('identity', data['source'])
        self.assertEqual({a['account_id']: a['access'] for a in data['accounts']}, {'act_123': 'unknown', 'act_115': 'unknown'})
        self.assertTrue(data['can_refresh'])

    def test_refresh_shows_identity_app_business_and_missing_permission(self):
        response, call = self.refresh()
        self.assertEqual(response.status_code, 200, response.content)
        call.assert_called_once_with('source-info', {})
        data = response.json()
        self.assertEqual(data['source']['identity'], INFO['identity'])
        self.assertEqual(data['source']['app'], INFO['app'])
        self.assertEqual(data['source']['businesses'], [{'id': '1029384756', 'name': 'MR ECOM BM'}])
        rows = {a['account_id']: a for a in data['accounts']}
        self.assertEqual((rows['act_123']['access'], rows['act_123']['cpqc']), ('readable', 'counting'))
        self.assertEqual((rows['act_115']['access'], rows['act_115']['cpqc']), ('missing_permission', 'blocked'))
        self.assertNotIn(TOKEN, json.dumps(data))
        # The snapshot is reused on the next read without calling the reader.
        with patch('crm_domain.reader_client.MetaClient.call') as again:
            self.assertEqual(self.client.get(URL, {'team': self.team}).json()['source']['identity'], INFO['identity'])
        again.assert_not_called()

    def test_refresh_is_rate_limited(self):
        self.refresh()
        response, call = self.refresh()
        self.assertEqual(response.status_code, 400)
        call.assert_not_called()

    def test_permission_failure_without_snapshot_marks_account(self):
        CampaignReset.objects.create(account=self.missing, revision=1, actor_uuid=self.me, date_from=self.day, date_to=self.day,
                                     status='failed', error_code='permission', finished_at=timezone.now(), currency='USD', timezone='UTC')
        rows = {a['account_id']: a for a in self.client.get(URL, {'team': self.team}).json()['accounts']}
        self.assertEqual((rows['act_115']['access'], rows['act_115']['cpqc'], rows['act_115']['error_code']), ('missing_permission', 'blocked', 'permission'))

    def test_previous_token_failures_and_run_errors_are_not_shown_after_a_token_change(self):
        from .models import CampaignCollection, CampaignSchedule
        old = 'b' * 64
        CampaignReset.objects.create(account=self.missing, revision=1, actor_uuid=self.me, date_from=self.day, date_to=self.day,
                                     status='failed', error_code='account_permission', finished_at=timezone.now(),
                                     source_revision=old, currency='USD', timezone='UTC')
        batch = CampaignCollection.objects.create(connection=self.connection, actor_uuid=self.me, date_from=self.day, date_to=self.day,
                                                  revision=1, source_revision=old, status='partial')
        CampaignSchedule.objects.create(connection=self.connection, actor_uuid=self.me, enabled=True, collection=batch,
                                        error_code='account_permission', state='partial')
        data = self.client.get(URL, {'team': self.team}).json()
        rows = {a['account_id']: a for a in data['accounts']}
        self.assertEqual((rows['act_115']['access'], rows['act_115']['error_code']), ('unknown', ''))
        self.assertEqual((data['health']['status'], data['health']['error'], data['health']['missing_permission']), ('new_token', '', 0))
        # Once a run uses the current token, its errors count again.
        batch.source_revision = REV; batch.save(update_fields=['source_revision'])
        self.assertEqual(self.client.get(URL, {'team': self.team}).json()['health']['error_code'], 'account_permission')

    def test_later_success_clears_old_failure(self):
        old = timezone.now() - timedelta(hours=2)
        CampaignReset.objects.create(account=self.missing, revision=1, actor_uuid=self.me, date_from=self.day, date_to=self.day,
                                     status='failed', error_code='network', finished_at=old, currency='USD', timezone='UTC')
        CampaignReset.objects.create(account=self.missing, revision=1, actor_uuid=self.me, date_from=self.day, date_to=self.day,
                                     status='complete', fetched_at=timezone.now(), currency='USD', timezone='UTC')
        row = next(a for a in self.client.get(URL, {'team': self.team}).json()['accounts'] if a['account_id'] == 'act_115')
        self.assertEqual((row['error_code'], row['cpqc']), ('', 'counting'))

    def test_shared_account_names_other_team_only_when_visible(self):
        other = CampaignConnection.objects.create(team_uuid=self.other_team, source_revision=REV)
        CampaignAccount.objects.create(connection=other, account_id='act_123', name='Shared QA', currency='USD', timezone='Asia/Shanghai')
        row = next(a for a in self.client.get(URL, {'team': self.team}).json()['accounts'] if a['account_id'] == 'act_123')
        self.assertEqual(row['shared_with'], ['Team khác'])

    def test_out_of_scope_team_and_forbidden_roles(self):
        self.assertEqual(self.client.get(URL, {'team': self.other_team}).status_code, 403)
        self.ctx['role'] = 'accountant'
        self.assertEqual(self.client.get(URL, {'team': self.team}).status_code, 403)
        self.ctx['role'] = 'ads'
        self.assertEqual(self.client.get(URL, {'team': self.team}).status_code, 200)
        self.assertFalse(self.client.get(URL, {'team': self.team}).json()['can_refresh'])
        response, call = self.refresh()
        self.assertEqual(response.status_code, 403)
        call.assert_not_called()

    def test_ads_role_never_sees_identity(self):
        self.refresh()
        self.ctx['role'] = 'ads'
        source = self.client.get(URL, {'team': self.team}).json()['source']
        self.assertNotIn('identity', source)
        self.assertNotIn('app', source)

    def test_leader_outside_write_teams_cannot_refresh(self):
        self.ctx['team_read_access'] = True
        self.ctx['write_teams'] = []
        response, call = self.refresh()
        self.assertEqual(response.status_code, 403)
        call.assert_not_called()

    def test_malformed_reader_reply_and_reader_error_not_cached(self):
        response, _ = self.refresh({**INFO, 'identity': {'id': 'x', 'name': 'EDU'}})
        self.assertEqual(response.status_code, 502)
        cache.clear()
        from .reader_client import MetaError
        with patch('crm_domain.reader_client.MetaClient.call', side_effect=MetaError('permission')):
            response = self.client.post(URL, {'team': self.team, 'action': 'refresh'}, format='json')
        self.assertEqual((response.status_code, response.json()['code']), (502, 'permission'))
        self.assertNotIn('identity', self.client.get(URL, {'team': self.team}).json()['source'])

    def test_rejects_extra_fields_and_unknown_action(self):
        for body in [{'team': self.team, 'action': 'rotate'}, {'team': self.team, 'action': 'refresh', 'token': TOKEN}]:
            with self.subTest(body=body), patch('crm_domain.reader_client.MetaClient.call') as call:
                self.assertEqual(self.client.post(URL, body, format='json').status_code, 400)
            call.assert_not_called()

    def test_summary_lists_teams(self):
        self.refresh()
        data = self.client.get(URL).json()['teams']
        self.assertEqual(data, [{'team': self.team, 'configured': True, 'identity': INFO['identity'], 'accounts': 2,
                                 'missing_permission': 1, 'checked_at': data[0]['checked_at']}])
