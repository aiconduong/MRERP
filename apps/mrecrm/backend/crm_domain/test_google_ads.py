"""ADR-0091: Google Ads key configuration, accounts and cost preview in CRM (reader faked)."""
import json
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Audit, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, SheetDay, AdCost
from .tests import context

ENVELOPE = {'nonce': 'n' * 20, 'key': 'k' * 40, 'iv': 'i' * 16, 'ciphertext': 'c' * 80}
ACCOUNTS = [{'customer_id': '1234567890', 'name': 'MCC', 'currency': 'PHP', 'timezone': 'Asia/Manila', 'manager': True, 'status': 'ENABLED'},
            {'customer_id': '2222222222', 'name': 'PH Search 01', 'currency': 'PHP', 'timezone': 'Asia/Manila', 'manager': False, 'status': 'ENABLED'}]


class FakeReader:
    def __init__(self):
        self.calls, self.previous = [], None

    def configure(self, operation, body):
        self.calls.append((operation, body))
        assert 'private_key' not in json.dumps(body)
        if operation == 'challenge':
            return {'nonce': 'n' * 20, 'revision': '', 'public_key': 'AAAA', 'expires_in': 300}
        if operation == 'status':
            return {'configured': True, 'previous': self.previous}
        if operation == 'remove':
            return {'configured': False, 'revision': '', 'mcc': None, 'identity': None}
        rev = ('a' if operation == 'rotate' else 'b') * 64
        return {'configured': True, 'revision': rev, 'mcc': '1234567890', 'identity': 'crm-reader@mre.iam.gserviceaccount.com', 'accounts': ACCOUNTS}

    def read(self, source, operation, **query):
        self.calls.append((operation, query))
        if operation == 'costs':
            day = query['from']
            return {'revision': 'a' * 64, 'account': {'currency': 'PHP'}, 'data': [
                {'campaign_id': '9', 'name': 'LINHTX-VIT-SERUM', 'status': 'ENABLED', 'date': day, 'cost_micros': '12500000'},
                {'campaign_id': '8', 'name': 'TEST-ABC', 'status': 'PAUSED', 'date': day, 'cost_micros': '1000000'}]}
        return {'revision': 'a' * 64, 'data': ACCOUNTS}


class GoogleAdsTests(TestCase):
    url = '/api/v1/crm/google/configuration/'

    def setUp(self):
        self.ctx = context('leader')
        self.team, self.other = self.ctx['teams'][0]['uuid'], self.ctx['teams'][1]['uuid']
        patch('crm_domain.identity.fetch_context', side_effect=lambda r: self.ctx).start()
        self.reader = FakeReader()
        patch('crm_domain.google_ads.configure', side_effect=self.reader.configure).start()
        patch('crm_domain.google_ads.read', side_effect=self.reader.read).start()
        self.addCleanup(patch.stopall)
        self.client = APIClient()

    def save(self, team=None):
        team = team or self.team
        challenge = self.client.post(self.url, {'team': team, 'action': 'challenge'}, format='json')
        self.assertEqual(challenge.status_code, 200, challenge.content)
        return self.client.post(self.url, {'team': team, 'action': 'rotate', 'envelope': ENVELOPE, 'source': challenge.data['source']}, format='json')

    def test_leader_saves_a_key_and_sees_accounts_without_any_secret(self):
        r = self.save()
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual((r.data['mcc'], r.data['fingerprint']), ('1234567890', 'a' * 8))
        connection = GoogleAdsConnection.objects.get(team_uuid=self.team)
        self.assertRegex(connection.source_id, r'^gteam-[a-f0-9]{12}$')
        self.assertEqual(sorted(GoogleAdsAccount.objects.values_list('customer_id', flat=True)), ['1234567890', '2222222222'])
        got = self.client.get(self.url, {'team': self.team}).data
        self.assertTrue(got['configured'] and got['can_configure'])
        self.assertEqual(len(got['accounts']), 2)
        self.assertTrue(Audit.objects.filter(action='google_source_saved', object_uuid=connection.pk).exists())
        blob = json.dumps([got, r.data, list(Audit.objects.values('before', 'after'))], default=str)
        self.assertNotIn('PRIVATE', blob)
        self.assertNotIn(ENVELOPE['ciphertext'], blob)

    def test_second_save_keeps_the_same_source_and_restore_and_remove(self):
        self.save()
        source = GoogleAdsConnection.objects.get().source_id
        self.assertEqual(self.save().status_code, 200)
        self.assertEqual(GoogleAdsConnection.objects.get().source_id, source)
        self.reader.previous = {'configured': True, 'revision': 'c' * 64, 'mcc': '1234567890', 'saved_at': 1700000000}
        got = self.client.get(self.url, {'team': self.team}).data
        self.assertEqual((got['can_restore'], got['previous']['fingerprint']), (True, 'c' * 8))
        restored = self.client.post(self.url, {'team': self.team, 'action': 'restore'}, format='json')
        self.assertEqual(restored.data['fingerprint'], 'b' * 8)
        removed = self.client.post(self.url, {'team': self.team, 'action': 'remove'}, format='json')
        self.assertFalse(removed.data['configured'])
        self.assertFalse(GoogleAdsAccount.objects.filter(available=True).exists())

    def test_cannot_take_another_teams_source_or_invent_one(self):
        self.save()
        source = GoogleAdsConnection.objects.get().source_id
        for bad in [source, 'gteam-XYZ', 'team-0123456789ab', '../x']:
            r = self.client.post(self.url, {'team': self.other, 'action': 'rotate', 'envelope': ENVELOPE, 'source': bad}, format='json')
            self.assertEqual(r.status_code, 400, bad)

    def test_rights(self):
        foreign = str(uuid4())
        self.assertEqual(self.client.get(self.url, {'team': foreign}).status_code, 403)
        for role in ['ads', 'viewer']:
            self.ctx['role'] = role
            with self.subTest(role=role):
                self.assertEqual(self.client.get(self.url, {'team': self.team}).status_code, 200)
                self.assertFalse(self.client.get(self.url, {'team': self.team}).data['can_configure'])
                self.assertEqual(self.client.post(self.url, {'team': self.team, 'action': 'challenge'}, format='json').status_code, 403)
        self.ctx['role'] = 'accountant'
        self.assertEqual(self.client.get(self.url, {'team': self.team}).status_code, 403)
        self.ctx['role'] = 'leader'
        self.ctx['teams'][0]['code'] = 'BACKOFFICE'
        self.ctx['team_uuid'] = self.team
        self.assertEqual(self.client.get(self.url, {'team': self.team}).status_code, 403)
        self.assertFalse([c for c in self.reader.calls if c[0] != 'status'])

    def test_bad_shapes_are_refused_before_the_reader(self):
        for body in [{'team': self.team, 'action': 'rotate', 'envelope': ENVELOPE},
                     {'team': self.team, 'action': 'rotate', 'envelope': {'key': 'x'}, 'source': 'gteam-0123456789ab'},
                     {'team': self.team, 'action': 'rotate', 'envelope': ENVELOPE, 'source': 'gteam-0123456789ab', 'key': '{}'},
                     {'team': self.team, 'action': 'mutate'}]:
            self.assertEqual(self.client.post(self.url, body, format='json').status_code, 400, body)
        self.assertEqual(self.reader.calls, [])

    def test_preview_reads_stores_and_never_touches_cpqc(self):
        self.save()
        day = (timezone.localdate() - timedelta(days=1)).isoformat()
        body = {'team': self.team, 'account': '2222222222', 'from': day, 'to': day}
        r = self.client.post('/api/v1/crm/google/preview/', body, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([(c['name'], c['total']) for c in r.data['campaigns']], [('LINHTX-VIT-SERUM', '12.50'), ('TEST-ABC', '1.00')])
        self.assertEqual((r.data['total'], r.data['counts_in_cpqc']), ('13.50', False))
        self.client.post('/api/v1/crm/google/preview/', body, format='json')  # a re-read replaces, never doubles
        self.assertEqual(GoogleAdsCampaignDay.objects.count(), 2)
        self.assertFalse(SheetDay.objects.exists() or AdCost.objects.exists())
        self.ctx['role'] = 'ads'
        self.assertEqual(self.client.get('/api/v1/crm/google/preview/', {'team': self.team, 'account': '2222222222', 'from': day, 'to': day}).data['total'], '13.50')
        self.assertEqual(self.client.post('/api/v1/crm/google/preview/', body, format='json').status_code, 403)

    def test_preview_period_and_account_scope(self):
        self.save()
        today = timezone.localdate()
        for account, start, end in [('1234567890', today, today), ('3333333333', today, today),
                                    ('2222222222', today - timedelta(days=40), today), ('2222222222', today, today + timedelta(days=1))]:
            r = self.client.post('/api/v1/crm/google/preview/', {'team': self.team, 'account': account, 'from': start.isoformat(), 'to': end.isoformat()}, format='json')
            self.assertIn(r.status_code, [400, 403], (account, start, end))

    def test_sources_list_only_visible_teams(self):
        self.save()
        hidden = GoogleAdsConnection.objects.create(team_uuid=uuid4(), source_id='gteam-aaaaaaaaaaaa', source_revision='d' * 64, mcc_id='9999999999')
        rows = self.client.get('/api/v1/crm/google/sources/').data['teams']
        self.assertEqual([r['team'] for r in rows], [self.team])
        self.assertNotIn(str(hidden.team_uuid), json.dumps(rows))
