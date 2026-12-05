"""ADR-0124 (user 02/12/2026): several Facebook tokens per Team, one per Business Manager.

"team thái lan có 2 BM nhưng hiện tại chỉ cho phép 1 BM rồi quay lại BM cũ": the Team keeps Token 1 and adds
Token 2; each box is replaced, restored or removed on its own, Token 1 included ("thêm xóa được bất cứ BM nào").
Runs the CRM screen actions against the real reader Configuration (token files in a temporary folder).
"""
import base64
import json
from unittest.mock import patch
from uuid import uuid4

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from . import test_token_switch_matrix as matrix
from .facebook_tokens import MAX_TOKENS, account_source
from .models import Audit, CampaignAccount, CampaignCollection, CampaignCollectionItem, CampaignConnection, CampaignReset, CampaignToken
from .reader_client import MetaError as CRMMetaError
from .test_token_switch_matrix import FakeMeta, TokenSwitchHarness, meta, revision

BM1, BM2, BM3 = 'BM1_FAKE_TOKEN_000000000001', 'BM2_FAKE_TOKEN_000000000002', 'BM3_FAKE_TOKEN_000000000003'
READS = {BM1: ['act_1', 'act_9'], BM2: ['act_5', 'act_9'], BM3: ['act_7']}
SECRETS = (BM1, BM2, BM3, matrix.SHARED)


def seal(data, token):
    aes = AESGCM.generate_key(bit_length=256); iv = b'123456789012'
    public = serialization.load_der_public_key(base64.b64decode(data['public_key']))
    encode = lambda v: base64.b64encode(v).decode()
    return {'nonce': data['nonce'], 'iv': encode(iv),
            'key': encode(public.encrypt(aes, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))),
            'ciphertext': encode(AESGCM(aes).encrypt(iv, json.dumps({'token': token, 'actor': data['actor'], 'source': data['source'],
                                                                     'revision': data['revision']}).encode(), data['nonce'].encode()))}


class MultiTokenTests(TokenSwitchHarness):
    def setUp(self):
        super().setUp()
        reads = patch.dict(matrix.READS, READS); reads.start(); self.addCleanup(reads.stop)
        self.responses = []
        self.as_role('leader', self.team)
        self.assertEqual(self.change_token(BM1).status_code, 200)  # the Team's own Token 1 (BM1)

    # -- helpers ---------------------------------------------------------------------------------------------
    def fresh(self):
        self.config.rotated, self.config.issued = {}, {}  # each save is a later minute

    def keep(self, response):
        self.responses.append(response)
        return response

    def add(self, token, team=None):
        self.fresh()
        challenge = self.keep(self.post('challenge', team, mode='add'))
        if challenge.status_code != 200:
            return challenge
        return self.keep(self.post('rotate', team, envelope=seal(challenge.data, token), source=challenge.data['source']))

    def replace(self, extra, token):
        self.fresh()
        challenge = self.keep(self.post('challenge', token=str(extra.pk)))
        self.assertEqual(challenge.status_code, 200, challenge.data)
        self.assertEqual(challenge.data['source'], extra.source_id)
        return self.keep(self.post('rotate', envelope=seal(challenge.data, token), source=challenge.data['source']))

    def owner(self, account_id):
        account = CampaignAccount.objects.get(connection=self.source(), account_id=account_id)
        return None if account.token_id is None else CampaignToken.objects.get(pk=account.token_id).source_id

    def file_exists(self, source):
        return meta.token_path(source).exists()

    # -- journeys --------------------------------------------------------------------------------------------
    def test_thai_team_keeps_both_business_managers(self):
        self.assertEqual(self.available(), ['act_1', 'act_9'])
        r = self.add(BM2)
        self.assertEqual(r.status_code, 200, r.data)
        extra = CampaignToken.objects.get(connection=self.source())
        # Nothing is switched off; Token 1's file and source are untouched.
        self.assertEqual(self.available(), ['act_1', 'act_5', 'act_9'])
        self.assertEqual(self.token_of(), BM1)
        self.assertEqual(meta.token_value(extra.source_id), BM2)
        self.assertEqual(extra.source_revision, revision(BM2))
        # The account both BMs read stays with the token added first.
        self.assertIsNone(self.owner('act_9'))
        self.assertEqual(self.owner('act_5'), extra.source_id)
        screen = self.screen()
        self.assertEqual([t['label'] for t in screen['tokens']], ['Token 2'])
        self.assertTrue(screen['can_add'])
        self.assertEqual(screen['max_tokens'], MAX_TOKENS)
        detail = self.client.get('/api/v1/crm/campaigns/source/', {'team': self.team}).data
        self.assertEqual([t['label'] for t in detail['tokens']], ['Token 1', 'Token 2'])
        self.assertEqual({a['account_id']: a['token'] for a in detail['accounts'] if a['account_id'] in {'act_5', 'act_9'}},
                         {'act_5': 'Token 2', 'act_9': 'Token 1'})
        self.assertTrue(Audit.objects.filter(action='facebook_token_added').exists())
        self.assert_no_secret()

    def test_each_box_is_replaced_and_restored_on_its_own(self):
        self.add(BM2)
        extra = CampaignToken.objects.get(connection=self.source())
        before = self.source().source_revision
        previous_of_token_1 = self.screen()['previous']
        r = self.replace(extra, BM3)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(meta.token_value(extra.source_id), BM3)
        self.assertEqual(self.token_of(), BM1)
        self.assertEqual(self.source().source_revision, before)
        self.assertEqual(self.available(), ['act_1', 'act_7', 'act_9'])  # act_5 only BM2 read
        box = self.screen()['tokens'][0]
        self.assertTrue(box['can_restore'])
        self.assertEqual(box['previous']['fingerprint'], revision(BM2)[:8])
        self.assertEqual(self.screen()['previous'], previous_of_token_1)
        self.fresh()
        r = self.keep(self.post('restore', token=str(extra.pk)))
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(meta.token_value(extra.source_id), BM2)
        self.assertEqual(self.available(), ['act_1', 'act_5', 'act_9'])
        self.assertEqual(self.token_of(), BM1)
        self.assert_no_secret()

    def test_removing_token_2_keeps_what_token_1_reads(self):
        self.add(BM2)
        extra = CampaignToken.objects.get(connection=self.source())
        r = self.keep(self.post('remove', token=str(extra.pk)))
        self.assertEqual(r.status_code, 200, r.data)
        self.assertFalse(CampaignToken.objects.exists())
        self.assertFalse(self.file_exists(extra.source_id))
        self.assertEqual(self.available(), ['act_1', 'act_9'])
        self.assertTrue(CampaignAccount.objects.filter(account_id='act_5', available=False).exists())  # history stays
        self.assertTrue(Audit.objects.filter(action='facebook_token_removed').exists())

    def test_removing_token_1_promotes_token_2(self):
        self.add(BM2)
        old = self.source().source_id
        extra = CampaignToken.objects.get(connection=self.source())
        r = self.keep(self.post('remove'))
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data['promoted'])
        connection = self.source()
        self.assertEqual(connection.source_id, extra.source_id)
        self.assertEqual(connection.source_revision, revision(BM2))
        self.assertFalse(CampaignToken.objects.exists())
        self.assertFalse(self.file_exists(old))
        self.assertEqual(self.token_of(), BM2)
        self.assertEqual(self.available(), ['act_5', 'act_9'])
        self.assertFalse(CampaignAccount.objects.filter(token__isnull=False).exists())
        self.assertEqual(self.screen()['source'], 'own')
        # The promoted token keeps working as Token 1: it can be replaced again.
        self.fresh()
        self.assertEqual(self.change_token(BM3).status_code, 200)
        self.assertEqual(self.available(), ['act_7'])

    def test_the_same_token_twice_is_refused_or_merged(self):
        files = sorted(p.name for p in meta.token_path('legacy').parent.iterdir())
        r = self.add(BM1)
        self.assertEqual(r.status_code, 400)
        self.assertIn('Token 1', str(r.data))
        r = self.add(matrix.SHARED)
        self.assertEqual(r.status_code, 400)
        self.assertFalse(CampaignToken.objects.exists())
        self.assertEqual(sorted(p.name for p in meta.token_path('legacy').parent.iterdir()), files)
        self.add(BM2)
        extra = CampaignToken.objects.get(connection=self.source())
        r = self.replace(extra, BM1)  # Token 2 now holds Token 1's token: the later box goes
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['merged_into'], 'Token 1')
        self.assertFalse(CampaignToken.objects.exists())
        self.assertEqual(self.available(), ['act_1', 'act_9'])

    def test_at_most_ten_tokens(self):
        connection = self.source()
        for i in range(MAX_TOKENS - 1):
            CampaignToken.objects.create(connection=connection, source_id=f'team-{i:012x}', source_revision=f'{i:064x}')
        r = self.add(BM2)
        self.assertEqual(r.status_code, 400)
        self.assertFalse(self.screen()['can_add'])

    def test_permissions(self):
        self.add(BM2)
        extra = CampaignToken.objects.get(connection=self.source())
        # Ads staff and a Leader of another Team cannot touch the Team's tokens.
        self.as_role('ads', self.team)
        self.assertEqual(self.post('challenge', mode='add').status_code, 403)
        self.assertEqual(self.post('remove', token=str(extra.pk)).status_code, 403)
        self.as_role('leader', self.other)
        self.assertEqual(self.post('remove', token=str(extra.pk)).status_code, 403)
        # A token id of another Team is never reachable through one's own Team.
        self.as_role('leader', self.other)
        self.assertEqual(self.post('remove', self.other, token=str(extra.pk)).status_code, 403)
        # A Team on the shared token adds a token of its own first (even the CEO).
        self.as_role('ceo')
        self.assertEqual(self.post('challenge', self.other, mode='add').status_code, 403)
        # Unknown shapes are refused.
        self.assertEqual(self.post('challenge', mode='add', token=str(extra.pk)).status_code, 400)
        self.assertEqual(self.post('remove', token='not-a-token').status_code, 400)
        self.assertTrue(CampaignToken.objects.filter(pk=extra.pk).exists())
        # The Leader of a Team without read-write access sees no button.
        self.as_role('ads', self.team)
        self.assertEqual(self.screen()['tokens'][0]['can_remove'], False)
        self.assertFalse(self.screen()['can_add'])

    def test_reader_down_saves_nothing(self):
        with patch('crm_domain.facebook_configuration.configuration_call', side_effect=CRMMetaError('network')):
            r = self.post('challenge', mode='add')
        self.assertEqual(r.status_code, 409)
        self.assertFalse(CampaignToken.objects.exists())
        self.assertEqual(self.available(), ['act_1', 'act_9'])

    def test_reads_use_the_token_of_each_account(self):
        self.add(BM2)
        extra = CampaignToken.objects.get(connection=self.source())
        connection = self.source()
        act5 = CampaignAccount.objects.get(connection=connection, account_id='act_5')
        act9 = CampaignAccount.objects.get(connection=connection, account_id='act_9')
        self.assertEqual(account_source(act5), (extra.source_id, revision(BM2)))
        self.assertEqual(account_source(act9), (connection.source_id, revision(BM1)))
        # A collection gives each job the revision of its own account's token.
        from . import campaign_collection
        from django.utils import timezone
        day = timezone.localdate()
        batch = CampaignCollection.objects.create(connection=connection, actor_uuid=uuid4(), revision=connection.revision,
                                                  source_revision=connection.source_revision, date_from=day, date_to=day)
        CampaignCollectionItem.objects.create(collection=batch, account=act5, date_to=day)
        with patch('crm_domain.campaign_collection.collect_campaigns'), patch('crm_domain.campaign_collection.require_current'):
            campaign_collection.step(batch)
        job = CampaignReset.objects.get(account=act5)
        self.assertEqual(job.source_revision, revision(BM2))
        # The reader is asked with Token 2's source for that job.
        seen = []

        class Spy(FakeMeta):
            def __init__(self, *args, source=None, **kwargs):
                seen.append(source)
                raise CRMMetaError('network')
        with patch('crm_domain.campaigns.MetaClient', Spy), patch('crm_domain.current_month.require_current'):
            from .campaigns import _collect_campaigns
            _collect_campaigns(str(job.pk))
        self.assertEqual(seen, [extra.source_id])
        # Accounts a verified run of Token 2 discovers are read by Token 2.
        from .source_accounts import add_listed_accounts
        add_listed_accounts(connection.pk, revision(BM2), [{'id': 'act_6', 'name': 'ACT_6', 'currency': 'USD', 'timezone_name': 'Asia/Ho_Chi_Minh'}])
        self.assertEqual(self.owner('act_6'), extra.source_id)

    def test_manual_add_reads_with_the_token_that_can(self):
        self.add(BM2)
        extra = CampaignToken.objects.get(connection=self.source())
        calls = []

        def call(client, operation, query):
            calls.append(client.source)
            if client.source != extra.source_id:
                raise CRMMetaError('permission')
            return {'data': {'id': query['account'], 'name': 'BM2 NEW', 'currency': 'USD', 'timezone_name': 'Asia/Ho_Chi_Minh'}}

        class Reader:
            def __init__(self, deadline=None, source=None, expected_revision=None):
                self.source = source

            def call(self, operation, query):
                return call(self, operation, query)
        with patch('crm_domain.manual_accounts.MetaClient', Reader), patch('crm_domain.campaign_collection.dispatch'):
            r = self.client.post('/api/v1/crm/campaigns/source/accounts/', {'team': self.team, 'ids': '1234567890123'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['results'][0]['state'], 'added')
        self.assertEqual(self.owner('act_1234567890123'), extra.source_id)
        self.assertEqual(calls, [self.source().source_id, extra.source_id])

    # -- secrets ---------------------------------------------------------------------------------------------
    def assert_no_secret(self):
        blobs = [json.dumps(list(Audit.objects.values('before', 'after')), default=str),
                 json.dumps(list(CampaignToken.objects.values()), default=str),
                 json.dumps(list(CampaignConnection.objects.values()), default=str),
                 json.dumps([r.data for r in self.responses], default=str), json.dumps(self.screen(), default=str)]
        for secret in SECRETS:
            for blob in blobs:
                self.assertNotIn(secret, blob)
