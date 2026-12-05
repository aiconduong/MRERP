"""ADR-0096 (user 20/11/2026, direction A): one Google key per Team reads several MCCs."""
from datetime import datetime
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.test import TestCase
from rest_framework.test import APIClient

from . import google_sync
from .google_ads import ReaderError
from .models import Audit, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsMcc
from .test_google_ads import ENVELOPE
from .tests import context

MCC1, MCC2, MCC3, DENIED = '1234567890', '5555555555', '6666666666', '7777777777'
LISTS = {
    MCC1: [('1234567890', True, 'MCC TULT'), ('2222222222', False, 'TULT B1')],
    MCC2: [('5555555555', True, 'MCC THUONGPH'), ('3333333333', False, 'THUONGPH B1'), ('2222222222', False, 'TULT B1')],
    MCC3: [('6666666666', True, 'MCC KHANHVN'), ('4444444444', False, 'KHANHVN B1')],
}


def rows(mcc):
    return [{'customer_id': cid, 'name': name, 'currency': 'USD', 'timezone': 'Asia/Manila', 'manager': manager, 'status': 'ENABLED'}
            for cid, manager, name in LISTS[mcc]]


class Reader:
    def __init__(self):
        self.calls, self.lists = [], dict(LISTS)

    def configure(self, operation, body):
        if operation == 'challenge':
            return {'nonce': 'n' * 20, 'revision': '', 'public_key': 'AAAA', 'expires_in': 300}
        if operation == 'status':
            return {'configured': True, 'previous': None}
        return {'configured': True, 'revision': 'a' * 64, 'mcc': MCC1, 'identity': 'crm-reader@mre.iam.gserviceaccount.com', 'accounts': rows(MCC1)}

    def read(self, source, operation, **query):
        self.calls.append((operation, query.get('mcc'), query.get('account')))
        mcc = query.get('mcc', MCC1)
        if mcc == DENIED or mcc not in self.lists:
            raise ReaderError('permission')
        if operation == 'status':
            return {'revision': 'a' * 64, 'configured': True, 'mcc': mcc}
        if operation == 'costs':
            return {'revision': 'a' * 64, 'account': {'currency': 'USD'}, 'data': [
                {'campaign_id': '9', 'name': 'DONGNT - VIT - GLOVES', 'status': 'ENABLED', 'date': query['from'], 'cost_micros': '1000000'}]}
        return {'revision': 'a' * 64, 'data': rows(mcc)}


class MccTests(TestCase):
    cfg = '/api/v1/crm/google/configuration/'

    def setUp(self):
        self.ctx = context('leader')
        self.team, self.other = self.ctx['teams'][0]['uuid'], self.ctx['teams'][1]['uuid']
        patch('crm_domain.identity.fetch_context', side_effect=lambda r: self.ctx).start()
        self.reader = Reader()
        patch('crm_domain.google_ads.configure', side_effect=self.reader.configure).start()
        patch('crm_domain.google_ads.read', side_effect=self.reader.read).start()
        self.addCleanup(patch.stopall)
        self.client = APIClient()

    def save(self, team=None):
        team = team or self.team
        challenge = self.client.post(self.cfg, {'team': team, 'action': 'challenge'}, format='json')
        return self.client.post(self.cfg, {'team': team, 'action': 'rotate', 'envelope': ENVELOPE, 'source': challenge.data['source']}, format='json')

    def add(self, mcc, team=None, name='THUONGPH'):
        return self.client.post('/api/v1/crm/google/mccs/', {'team': team or self.team, 'mcc': mcc, 'name': name}, format='json')

    def test_the_key_brings_its_first_mcc_and_more_are_added_without_a_new_file(self):
        self.assertEqual(self.save().status_code, 200)
        self.assertEqual(list(GoogleAdsMcc.objects.values_list('mcc_id', flat=True)), [MCC1])
        r = self.add('555-555-5555')
        self.assertEqual(r.status_code, 201, r.content)
        cards = {c['mcc']: c for c in r.data['mccs']}
        self.assertEqual((cards[MCC2]['name'], cards[MCC2]['state'], cards[MCC2]['accounts']), ('THUONGPH', 'ok', 1))
        by_id = {a['customer_id']: a for a in r.data['accounts']}
        self.assertEqual(by_id['3333333333']['mcc'], MCC2)
        # TULT B1 is under both MCCs: one row, still read through the MCC added first (no double cost).
        self.assertEqual(GoogleAdsAccount.objects.filter(customer_id='2222222222').count(), 1)
        self.assertEqual(by_id['2222222222']['mcc'], MCC1)
        self.assertTrue(Audit.objects.filter(action='google_mcc_added', after__mcc=MCC2).exists())
        self.assertIn(('status', MCC2, None), self.reader.calls)

    def test_an_mcc_without_read_only_access_is_not_added(self):
        self.save()
        r = self.add(DENIED)
        self.assertEqual(r.status_code, 409)
        self.assertIn('chưa được thêm vào MCC', r.data['detail'])
        self.assertFalse(GoogleAdsMcc.objects.filter(mcc_id=DENIED).exists())
        self.assertEqual(self.add('12345').status_code, 400)

    def test_one_mcc_never_belongs_to_two_teams(self):
        self.save(); self.add(MCC2)
        self.ctx['write_teams'] = self.ctx['teams']
        self.save(self.other)
        r = self.add(MCC2, team=self.other)
        self.assertEqual(r.status_code, 400)
        self.assertIn('đang gắn cho Team', str(r.data))
        self.assertEqual(GoogleAdsMcc.objects.get(mcc_id=MCC2).connection.team_uuid.hex, self.team.replace('-', ''))

    def test_removing_keeps_read_costs_stops_new_reads_and_the_last_mcc_too(self):
        self.save(); self.add(MCC2)
        card = GoogleAdsMcc.objects.get(mcc_id=MCC2)
        google_sync.tick(datetime(2026, 11, 20, 9, 5, tzinfo=ZoneInfo('Asia/Ho_Chi_Minh')))
        self.assertEqual({a for op, _, a in self.reader.calls if op == 'costs'}, {'2222222222', '3333333333'})
        self.assertIn(('costs', MCC2, '3333333333'), self.reader.calls)  # each account read through its own MCC
        self.assertIn(('costs', MCC1, '2222222222'), self.reader.calls)
        kept = GoogleAdsCampaignDay.objects.filter(account__customer_id='3333333333').count()
        r = self.client.delete(f'/api/v1/crm/google/mccs/{card.pk}/')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([c['mcc'] for c in r.data['mccs']], [MCC1])
        self.assertEqual(GoogleAdsCampaignDay.objects.filter(account__customer_id='3333333333').count(), kept)
        self.reader.calls.clear()
        google_sync.tick(datetime(2026, 11, 20, 10, 5, tzinfo=ZoneInfo('Asia/Ho_Chi_Minh')))
        self.assertEqual({a for op, _, a in self.reader.calls if op == 'costs'}, {'2222222222'})
        # ADR-0124 (user 02/12/2026): the last MCC can be removed too; the key stays, nothing is read.
        last = GoogleAdsMcc.objects.get(mcc_id=MCC1)
        r = self.client.delete(f'/api/v1/crm/google/mccs/{last.pk}/')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data['mccs'], [])
        self.assertTrue(GoogleAdsConnection.objects.get(team_uuid=self.team).source_revision)
        self.reader.calls.clear()
        google_sync.tick(datetime(2026, 11, 20, 11, 5, tzinfo=ZoneInfo('Asia/Ho_Chi_Minh')))
        self.assertEqual([c for c in self.reader.calls if c[0] == 'costs'], [])
        r = self.client.post('/api/v1/crm/google/accounts/refresh/', {'team': self.team}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertFalse(GoogleAdsAccount.objects.filter(available=True).exists())  # refresh does not bring them back
        self.assertEqual(GoogleAdsCampaignDay.objects.filter(account__customer_id='3333333333').count(), kept)
        r = self.add(MCC1)  # adding it again works
        self.assertIn(r.status_code, (200, 201), r.content)
        self.assertTrue(GoogleAdsAccount.objects.get(customer_id='2222222222').available)
        self.assertTrue(Audit.objects.filter(action='google_mcc_removed', before__mcc=MCC2).exists())
        self.assertTrue(Audit.objects.filter(action='google_mcc_removed', before__mcc=MCC1).exists())

    def test_check_again_marks_lost_access_and_mirror_stays_per_mcc(self):
        self.save(); self.add(MCC2); self.add(MCC3, name='KHANHVN')
        card = GoogleAdsMcc.objects.get(mcc_id=MCC2)
        del self.reader.lists[MCC2]  # the MCC admin took the email away
        r = self.client.post(f'/api/v1/crm/google/mccs/{card.pk}/')
        self.assertEqual((r.status_code, r.data['state']), (200, 'permission'))
        self.assertFalse(GoogleAdsAccount.objects.get(customer_id='3333333333').available)
        self.assertTrue(GoogleAdsAccount.objects.get(customer_id='4444444444').available)  # another MCC is untouched
        self.assertTrue(GoogleAdsAccount.objects.get(customer_id='2222222222').available)

    def test_a_new_key_keeps_every_mcc_and_checks_them_again(self):
        self.save(); self.add(MCC2)
        self.reader.calls.clear()
        r = self.save()
        self.assertEqual(r.status_code, 200)
        self.assertEqual(sorted(c['mcc'] for c in r.data['mccs']), [MCC1, MCC2])
        self.assertIn(('status', MCC2, None), self.reader.calls)

    def test_configuration_lists_the_cards_and_the_mcc_of_each_account(self):
        self.save(); self.add(MCC2)
        got = self.client.get(self.cfg, {'team': self.team}).data
        self.assertEqual([c['mcc'] for c in got['mccs']], [MCC1, MCC2])
        self.assertEqual({a['customer_id']: a['mcc'] for a in got['accounts']}['3333333333'], MCC2)

    def test_ads_staff_can_see_but_not_add_or_remove(self):
        self.save(); self.add(MCC2)
        self.ctx = {**context('ads'), 'teams': self.ctx['teams']}
        self.assertEqual(self.add(MCC3).status_code, 403)
        card = GoogleAdsMcc.objects.get(mcc_id=MCC2)
        self.assertEqual(self.client.delete(f'/api/v1/crm/google/mccs/{card.pk}/').status_code, 403)
