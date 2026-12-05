"""Token switching end to end (ADR-0080/0088): CRM screen actions against the real reader Configuration.

The reader's token files live in a temporary folder and Facebook is faked as "which ad accounts each token
reads". Each test walks a journey and checks, after every step, the files, the CRM connection and the screen.
"""
import base64
import hashlib
import json
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import Audit, CampaignAccount, CampaignCollection, CampaignConnection
from .reader_client import MetaError as CRMMetaError
from .tests import context

READER = Path(__file__).resolve().parents[3] / 'facebook-reader'
if str(READER) not in sys.path:
    sys.path.insert(0, str(READER))
import configurator  # noqa: E402  (the reader's own module, not a copy)
import meta  # noqa: E402

SHARED, OLD_OWN, NEW_OWN, THIRD = 'SHARED_FAKE_TOKEN_0000000001', 'OWN_FAKE_TOKEN_A_000000001', 'OWN_FAKE_TOKEN_B_000000002', 'OWN_FAKE_TOKEN_C_000000003'
# What each (fake) token may read. The shared token reads act_1 and act_2.
READS = {SHARED: ['act_1', 'act_2'], OLD_OWN: ['act_1', 'act_9'], NEW_OWN: ['act_9'], THIRD: ['act_5']}
UNSAFE = 'WRITE_FAKE_TOKEN_00000000009'
revision = lambda token: hashlib.sha256(token.encode()).hexdigest() if token else hashlib.sha256(b'').hexdigest()


def rows(token):
    return [{'id': a, 'name': a.upper(), 'currency': 'USD', 'timezone_name': 'Asia/Ho_Chi_Minh'} for a in READS.get(token, [])]


class FakeMeta:
    """Stands in for both the reader's MetaClient(token=…) and CRM's MetaClient(source=…)."""
    calls = []
    def __init__(self, token=None, source=None, expected_revision=None, **kwargs):
        self.token = token if token is not None else meta.token_value(source or 'legacy')
        if expected_revision and expected_revision != revision(self.token):
            raise CRMMetaError('revision')
        FakeMeta.calls.append(source or 'check')
    def verify_read_only(self):
        if self.token == UNSAFE:
            raise meta.MetaError('unsafe_permissions')
        if self.token not in READS:
            raise meta.MetaError('token')
    def pages(self, path, params):
        assert path == 'me/adaccounts'
        yield from rows(self.token)


class TokenSwitchHarness(TestCase):
    """Reader + CRM plumbing shared with test_multi_token (ADR-0124); no tests of its own."""
    def setUp(self):
        self.ctx = context('ceo')
        self.team, self.other = self.ctx['teams'][0]['uuid'], self.ctx['teams'][1]['uuid']
        self.all_teams = list(self.ctx['teams'])
        self.leader = str(uuid4())
        self.folder = tempfile.TemporaryDirectory(); self.addCleanup(self.folder.cleanup)
        self.base = Path(self.folder.name) / 'facebook-token'
        self.base.write_text(SHARED)
        for patcher in [patch.object(meta.settings, 'FACEBOOK_TOKEN_FILE', str(self.base)),
                        patch('crm_domain.identity.fetch_context', side_effect=lambda r: self.ctx),
                        patch('crm_domain.facebook_configuration.configuration_call', side_effect=self.reader_call),
                        patch('crm_domain.facebook_configuration.MetaClient', FakeMeta)]:
            patcher.start(); self.addCleanup(patcher.stop)
        designation = Path(self.folder.name) / 'designation.json'
        designation.write_text(json.dumps({'enabled': True, 'employee_uuid': self.leader, 'team_uuid': self.team}))
        setting = override_settings(FACEBOOK_CONFIG_DESIGNATION=str(designation)); setting.enable(); self.addCleanup(setting.disable)
        self.config = configurator.Configuration(revision, FakeMeta)
        for team in (self.team, self.other):
            connection = CampaignConnection.objects.create(team_uuid=team, source_id='legacy', source_revision=revision(SHARED))
            for account in READS[SHARED]:
                CampaignAccount.objects.create(connection=connection, account_id=account, currency='USD', timezone='Asia/Ho_Chi_Minh')
        self.client = APIClient(); self.url = '/api/v1/crm/facebook/configuration/'

    # -- plumbing -------------------------------------------------------------------------------------------
    def reader_call(self, operation, body):
        try:
            return self.config.dispatch('/configuration/' + operation, json.loads(json.dumps(body)))
        except meta.MetaError as error:
            raise CRMMetaError(error.code) from None

    def as_role(self, role, team=None, employee=None):
        self.ctx['role'] = role
        self.ctx['employee_uuid'] = employee or str(uuid4())
        if team:
            self.ctx['teams'] = [t for t in self.all_teams if t['uuid'] == team]
        else:
            self.ctx['teams'] = list(self.all_teams)
        self.ctx['write_teams'] = list(self.ctx['teams'])
        self.config.rotated = {}  # each step is a separate person/minute unless a test says otherwise

    def screen(self, team=None):
        response = self.client.get(self.url, {'team': team or self.team})
        assert response.status_code == 200, (response.status_code, response.data)
        return response.data

    def post(self, action, team=None, **body):
        return self.client.post(self.url, {'team': team or self.team, 'action': action, **body}, format='json')

    def change_token(self, token, team=None, busy=False):
        """What the "Đổi token" button does: challenge (create when on the shared token), encrypt, rotate."""
        team = team or self.team
        screen = self.screen(team)
        mode = 'create' if screen['source'] == 'shared' and not screen['can_configure'] or (screen['source'] == 'shared' and screen['can_create']) else 'rotate'
        challenge = self.post('challenge', team, **({'mode': 'create'} if mode == 'create' else {}))
        if challenge.status_code != 200:
            return challenge
        data = challenge.data
        aes = AESGCM.generate_key(bit_length=256); iv = b'123456789012'
        public = serialization.load_der_public_key(base64.b64decode(data['public_key']))
        encode = lambda v: base64.b64encode(v).decode()
        envelope = {'nonce': data['nonce'], 'iv': encode(iv),
                    'key': encode(public.encrypt(aes, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))),
                    'ciphertext': encode(AESGCM(aes).encrypt(iv, json.dumps({'token': token, 'actor': data['actor'], 'source': data['source'], 'revision': data['revision']}).encode(), data['nonce'].encode()))}
        extra = {'source': data['source']} if mode == 'create' else {}
        if busy:
            self.config.lock.acquire()  # another person's save is being checked right now
            try:
                return self.post('rotate', team, envelope=envelope, **extra)
            finally:
                self.config.lock.release()
        return self.post('rotate', team, envelope=envelope, **extra)

    def source(self, team=None):
        return CampaignConnection.objects.get(team_uuid=team or self.team)

    def token_of(self, team=None):
        return meta.token_value(self.source(team).source_id)

    def available(self, team=None):
        return sorted(CampaignAccount.objects.filter(connection=self.source(team), available=True).values_list('account_id', flat=True))


class TokenSwitchMatrix(TokenSwitchHarness):
    # -- journeys -------------------------------------------------------------------------------------------
    def test_leader_switches_back_and_forth_many_times_and_other_teams_never_move(self):
        self.as_role('leader', self.team)
        self.assertTrue(self.screen()['can_create'])
        self.assertFalse(self.screen()['can_restore'])  # nothing to go back to yet
        # 1. First own token: the Team leaves the shared token; its accounts are exactly what the token reads.
        response = self.change_token(OLD_OWN)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual((self.token_of(), self.available()), (OLD_OWN, ['act_1', 'act_9']))
        screen = self.screen()
        self.assertEqual((screen['source'], screen['previous']['kind'], screen['previous']['fingerprint']), ('own', 'shared', revision(SHARED)[:8]))
        # 2. Replace the own token: the reader keeps the replaced one.
        self.as_role('leader', self.team)
        self.assertEqual(self.change_token(NEW_OWN).status_code, 200)
        self.assertEqual((self.token_of(), self.available()), (NEW_OWN, ['act_9']))
        self.assertEqual(self.screen()['previous']['fingerprint'], revision(OLD_OWN)[:8])
        # 3. Back and forth between the two own tokens, five times; no token is ever lost.
        for step in range(5):
            self.as_role('leader', self.team)
            response = self.post('restore')
            self.assertEqual(response.status_code, 200, (step, response.data))
            expected = OLD_OWN if step % 2 == 0 else NEW_OWN
            self.assertEqual(self.token_of(), expected, step)
            self.assertEqual(self.screen()['previous']['fingerprint'], revision(NEW_OWN if expected == OLD_OWN else OLD_OWN)[:8])
        # The other Team and the shared token were never touched.
        self.assertEqual((self.source(self.other).source_id, self.base.read_text()), ('legacy', SHARED))
        self.assertEqual(self.available(self.other), ['act_1', 'act_2'])

    def test_first_own_token_toggles_with_the_shared_token(self):
        self.as_role('leader', self.team)
        self.assertEqual(self.change_token(OLD_OWN).status_code, 200)
        own = self.source().source_id
        for step in range(4):
            self.as_role('leader', self.team)
            response = self.post('restore')
            self.assertEqual(response.status_code, 200, (step, response.data))
            if step % 2 == 0:
                self.assertEqual((self.source().source_id, self.screen()['previous']['kind']), ('legacy', 'own'))
                self.assertTrue(meta.token_path(own).exists(), 'the own token stays on the server to come back to')
            else:
                self.assertEqual((self.source().source_id, self.token_of()), (own, OLD_OWN))
        self.assertEqual(self.base.read_text(), SHARED)

    def test_back_on_shared_token_accounts_only_the_own_token_read_stop_counting(self):
        # The own token read act_9, the shared token does not: once back on the shared token, act_9 cannot be read.
        self.as_role('leader', self.team)
        self.change_token(OLD_OWN)
        self.as_role('leader', self.team)
        self.assertEqual(self.post('restore').status_code, 200)
        self.assertEqual(self.source().source_id, 'legacy')
        self.assertNotIn('act_9', self.available(), 'an account the shared token cannot read must not stay readable')

    def test_entering_the_same_token_again_keeps_the_real_previous_token(self):
        self.as_role('leader', self.team)
        self.change_token(OLD_OWN)
        self.as_role('leader', self.team)
        self.change_token(NEW_OWN)
        self.as_role('leader', self.team)
        response = self.change_token(NEW_OWN)  # pasted the same token twice by mistake
        self.assertIn(response.status_code, (200, 409))
        self.as_role('leader', self.team)
        self.assertEqual(self.post('restore').status_code, 200)
        self.assertEqual(self.token_of(), OLD_OWN, 'going back must reach the token used before, not the same token')

    def test_third_token_drops_the_oldest_and_keeps_two(self):
        self.as_role('leader', self.team)
        self.change_token(OLD_OWN)
        self.as_role('leader', self.team); self.post('restore')          # back on shared, OLD_OWN kept
        kept = CampaignConnection.objects.get(team_uuid=self.team)
        old_source = Audit.objects.filter(object_uuid=kept.pk, action='facebook_source_restored').latest('created_at').before['source']
        self.as_role('leader', self.team)
        self.assertEqual(self.change_token(THIRD).status_code, 200)        # a new own token from the shared one
        # 18/11: the removal comes right after the same person's save; the reader must not refuse it.
        self.assertFalse(meta.token_path(old_source).exists(), 'the oldest Team token is removed')
        self.assertEqual((self.token_of(), self.available()), (THIRD, ['act_5']))
        self.assertEqual(self.screen()['previous']['kind'], 'shared')

    # -- refusals: nothing changes ----------------------------------------------------------------------------
    def test_bad_tokens_change_nothing(self):
        self.as_role('leader', self.team)
        self.change_token(OLD_OWN)
        before = (self.token_of(), self.source().source_revision, self.available())
        for bad, code in [('NOT_A_KNOWN_TOKEN_0000000007', 'token'), (UNSAFE, 'unsafe_permissions'), ('EMPTY_TOKEN_READS_NOTHING_01', None)]:
            READS.setdefault('EMPTY_TOKEN_READS_NOTHING_01', [])
            with self.subTest(bad=bad):
                self.as_role('leader', self.team)
                response = self.change_token(bad)
                self.assertEqual(response.status_code, 409, response.data)
                if code:
                    self.assertEqual(response.data['code'], code)
                self.assertEqual((self.token_of(), self.source().source_revision, self.available()), before)
        self.assertEqual(self.screen()['previous']['fingerprint'], revision(SHARED)[:8])

    def test_shared_token_rotation_needs_every_attached_account_and_restore_too(self):
        self.as_role('ceo')
        response = self.change_token_shared(NEW_OWN)  # reads act_9 only: misses act_1/act_2
        self.assertEqual((response.status_code, response.data.get('code')), (409, 'permission'))
        self.assertEqual(self.base.read_text(), SHARED)
        READS['SHARED_FAKE_TOKEN_0000000002'] = ['act_1', 'act_2', 'act_3']
        self.as_role('ceo')
        self.assertEqual(self.change_token_shared('SHARED_FAKE_TOKEN_0000000002').status_code, 200)
        self.assertEqual(self.base.read_text(), 'SHARED_FAKE_TOKEN_0000000002')
        # Every Team on the shared token adopted the new revision.
        self.assertEqual({c.source_revision for c in CampaignConnection.objects.all()}, {revision('SHARED_FAKE_TOKEN_0000000002')})
        self.as_role('ceo')
        self.assertEqual(self.post('restore').status_code, 200)
        self.assertEqual(self.base.read_text(), SHARED)

    def change_token_shared(self, token):
        challenge = self.post('challenge')
        data = challenge.data
        aes = AESGCM.generate_key(bit_length=256); iv = b'123456789012'
        public = serialization.load_der_public_key(base64.b64decode(data['public_key']))
        encode = lambda v: base64.b64encode(v).decode()
        envelope = {'nonce': data['nonce'], 'iv': encode(iv),
                    'key': encode(public.encrypt(aes, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))),
                    'ciphertext': encode(AESGCM(aes).encrypt(iv, json.dumps({'token': token, 'actor': data['actor'], 'source': data['source'], 'revision': data['revision']}).encode(), data['nonce'].encode()))}
        return self.post('rotate', envelope=envelope)

    # -- roles ---------------------------------------------------------------------------------------------
    def test_roles_who_may_do_what(self):
        cases = [  # role, Team scope, employee → may create own / may rotate shared / may restore after own exists
            ('ceo', None, None, True, True, True),
            ('leader', self.team, self.leader, True, True, True),     # designated Leader of this Team
            ('leader', self.team, None, True, False, True),           # another Leader of this Team
            ('accountant', None, None, False, False, False),
            ('ads', self.team, None, False, False, False),
            ('viewer', None, None, False, False, False),
        ]
        blocked = {'accountant', 'viewer'}  # no access to Facebook campaigns at all: the screen itself is 403
        for role, team, employee, create, rotate_shared, restore in cases:
            with self.subTest(role=role, employee=employee):
                self.as_role(role, team, employee)
                if role in blocked:
                    self.assertEqual(self.client.get(self.url, {'team': self.team}).status_code, 403)
                    self.assertEqual(self.post('challenge').status_code, 403)
                    continue
                screen = self.screen()
                self.assertEqual((bool(screen.get('can_create')), bool(screen.get('can_configure'))), (create, rotate_shared))
                self.assertEqual(self.post('challenge').status_code, 200 if rotate_shared else 403)
        # Restore of a Team's own token: once it exists, only its managers may switch.
        self.as_role('leader', self.team); self.change_token(OLD_OWN)
        for role, team, employee, create, rotate_shared, restore in cases:
            with self.subTest(restore=role, employee=employee):
                self.as_role(role, team, employee)
                if role not in blocked:
                    self.assertEqual(bool(self.screen().get('can_restore')), restore)
                if not restore:
                    self.assertEqual(self.post('restore').status_code, 403)
                    self.assertEqual(self.token_of(), OLD_OWN)

    def test_leader_of_another_team_cannot_touch_this_team(self):
        self.as_role('leader', self.other)
        self.assertEqual(self.client.get(self.url, {'team': self.team}).status_code, 403)
        for action in ('challenge', 'restore', 'remove'):
            self.assertEqual(self.post(action).status_code, 403)
        self.assertEqual((self.source().source_id, self.base.read_text()), ('legacy', SHARED))

    # -- reader limits seen by people ------------------------------------------------------------------------
    def test_same_person_switching_two_teams_within_a_minute_is_refused_then_allowed(self):
        self.as_role('ceo')
        self.assertEqual(self.change_token(OLD_OWN, self.team).status_code, 200)
        response = self.change_token(THIRD, self.other)  # same CEO, same minute
        self.assertEqual((response.status_code, response.data.get('code')), (409, 'rate_limit'))
        self.config.rotated = {k: v - 61 for k, v in self.config.rotated.items()}
        self.assertEqual(self.change_token(THIRD, self.other).status_code, 200)
        self.assertEqual((self.token_of(self.team), self.token_of(self.other)), (OLD_OWN, THIRD))

    def test_two_people_saving_at_the_same_moment_one_is_told_to_retry(self):
        self.as_role('leader', self.team)
        response = self.change_token(OLD_OWN, busy=True)
        self.assertEqual((response.status_code, response.data.get('code')), (409, 'rate_limit'))
        self.assertEqual(self.source().source_id, 'legacy')
        self.as_role('leader', self.team)
        self.assertEqual(self.change_token(OLD_OWN).status_code, 200)

    def test_switch_cancels_open_collections_of_that_team_only(self):
        from uuid import UUID
        for team in (self.team, self.other):
            connection = self.source(team)
            CampaignCollection.objects.create(connection=connection, actor_uuid=uuid4(), revision=connection.revision,
                                              source_revision=connection.source_revision, date_from='2026-11-01', date_to='2026-11-30')
        self.as_role('leader', self.team)
        self.assertEqual(self.change_token(OLD_OWN).status_code, 200)
        statuses = dict(CampaignCollection.objects.values_list('connection__team_uuid', 'status'))
        self.assertEqual((statuses[UUID(self.team)], statuses[UUID(self.other)]), ('cancelled', 'collecting'))

    def test_every_switch_is_audited_and_no_response_contains_a_token(self):
        self.as_role('leader', self.team)
        bodies = [self.change_token(OLD_OWN).data]
        self.as_role('leader', self.team); bodies.append(self.post('restore').data)
        self.as_role('leader', self.team); bodies.append(self.post('restore').data)
        bodies.append(self.screen())
        text = json.dumps(bodies, default=str)
        for token in (SHARED, OLD_OWN):
            self.assertNotIn(token, text)
        actions = list(Audit.objects.filter(kind='facebook').order_by('created_at').values_list('action', flat=True))
        self.assertIn('facebook_source_created', actions)
        self.assertEqual(actions.count('facebook_source_restored'), 2)
