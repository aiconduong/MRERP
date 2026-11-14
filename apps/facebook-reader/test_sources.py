"""ADR-0080 phase 2: one token per Team source; `legacy` stays the shared source."""
import base64
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import meta
import server
from configurator import Configuration
from meta import MetaError

SOURCE = 'team-0123456789ab'
REV = 'b' * 64


class Fake:
    error = None
    rows = [{'id': 'act_7', 'name': 'MR - SALE 7', 'currency': 'USD', 'timezone_name': 'Asia/Ho_Chi_Minh'}]
    def __init__(self, token=None, **kwargs): self.token = token
    def verify_read_only(self):
        if self.error: raise MetaError(self.error)
    def pages(self, path, params):
        assert path == 'me/adaccounts'
        yield from self.rows


class TokenPathTests(unittest.TestCase):
    def test_legacy_keeps_original_file_and_team_source_is_a_sibling(self):
        with patch('meta.settings.FACEBOOK_TOKEN_FILE', '/run/meta/facebook-token'):
            self.assertEqual(meta.token_path('legacy'), Path('/run/meta/facebook-token'))
            self.assertEqual(meta.token_path(SOURCE), Path('/run/meta/facebook-token.' + SOURCE))

    def test_source_cannot_escape_the_secret_directory(self):
        for bad in ['../x', 'team-../../etc', 'team-0123456789AB', 'team-0123', 'other', '', None, 'legacy/..']:
            with self.subTest(bad=bad), self.assertRaises(MetaError):
                meta.token_path(bad)


class ServerSourceTests(unittest.TestCase):
    def test_operation_reads_the_token_of_its_own_source(self):
        with patch('server.token_value', return_value='TEAM_FAKE_TOKEN') as stored, patch('server.revision', return_value=REV), \
                patch('server.MetaClient') as client:
            client.return_value.metrics = {}
            result = server.dispatch(f'/v1/{SOURCE}/status')
        self.assertEqual(result['source_id'], SOURCE)
        self.assertTrue(stored.call_args_list and all(c.args == (SOURCE,) for c in stored.call_args_list))
        self.assertEqual(client.call_args.kwargs['token'], 'TEAM_FAKE_TOKEN')

    def test_legacy_path_still_reads_legacy(self):
        with patch('server.token_value', return_value='LEGACY_FAKE') as stored, patch('server.revision', return_value=REV), \
                patch('server.MetaClient') as client:
            client.return_value.metrics = {}
            self.assertEqual(server.dispatch('/v1/legacy/status')['source_id'], 'legacy')
        self.assertTrue(all(c.args == ('legacy',) for c in stored.call_args_list))

    def test_unknown_or_malformed_source_rejected_before_any_token_read(self):
        for target in ['/v1/team-xyz/status', '/v1/team-0123456789abc/status', '/v1/team-0123456789ab/../legacy/status',
                       '/v1/TEAM-0123456789ab/status', '/v1//status']:
            with self.subTest(target=target), patch('server.token_value') as stored, self.assertRaises(MetaError):
                server.dispatch(target)
            stored.assert_not_called()


class ConfigurationSourceTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory(); self.addCleanup(self.folder.cleanup)
        self.legacy = Path(self.folder.name) / 'facebook-token'; self.legacy.write_text('LEGACY_FAKE_TOKEN_1234567890')
        self.team = Path(self.folder.name) / ('facebook-token.' + SOURCE)
        p = patch('meta.settings.FACEBOOK_TOKEN_FILE', str(self.legacy)); p.start(); self.addCleanup(p.stop)
        self.config = Configuration(lambda t: hashlib.sha256(t.encode()).hexdigest(), Fake)
        self.actor = str(uuid4()); Fake.error = None
        Fake.rows = [{'id': 'act_7', 'name': 'MR - SALE 7', 'currency': 'USD', 'timezone_name': 'Asia/Ho_Chi_Minh'}]

    def envelope(self, source=SOURCE, payload_source=None, accounts=(), token='TEAM_FAKE_TOKEN_1234567890'):
        challenge = self.config.dispatch('/configuration/challenge', {'actor': self.actor, 'accounts': list(accounts), 'source': source})
        aes = AESGCM.generate_key(bit_length=256); iv = b'123456789012'
        public = serialization.load_der_public_key(base64.b64decode(challenge['public_key']))
        encode = lambda v: base64.b64encode(v).decode()
        body = {'token': token, 'actor': self.actor, 'source': payload_source or source, 'revision': challenge['revision']}
        return {'nonce': challenge['nonce'], 'iv': encode(iv),
                'key': encode(public.encrypt(aes, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))),
                'ciphertext': encode(AESGCM(aes).encrypt(iv, json.dumps(body).encode(), challenge['nonce'].encode()))}

    def rotate(self, envelope, source=SOURCE, accounts=()):
        return self.config.dispatch('/configuration/rotate', {'actor': self.actor, 'envelope': envelope, 'accounts': list(accounts), 'source': source})

    def test_new_team_source_is_created_without_touching_legacy(self):
        legacy_before = self.config.state()['revision']
        self.assertFalse(self.config.state(SOURCE)['configured'])
        result = self.rotate(self.envelope())
        self.assertEqual(self.team.read_text(), 'TEAM_FAKE_TOKEN_1234567890')
        self.assertEqual(self.legacy.read_text(), 'LEGACY_FAKE_TOKEN_1234567890')
        self.assertEqual(self.config.state()['revision'], legacy_before)
        self.assertEqual(result['source'], SOURCE)
        self.assertTrue(result['configured'])
        self.assertEqual(result['accounts'], Fake.rows)
        self.assertNotIn('TOKEN', json.dumps(result))

    def test_rotating_a_team_source_does_not_change_another(self):
        self.rotate(self.envelope())
        self.config.rotated = {}
        other = 'team-ba9876543210'
        self.rotate(self.envelope(source=other, token='OTHER_FAKE_TOKEN_1234567890'), source=other)
        self.assertEqual(self.team.read_text(), 'TEAM_FAKE_TOKEN_1234567890')
        self.assertEqual((Path(self.folder.name) / ('facebook-token.' + other)).read_text(), 'OTHER_FAKE_TOKEN_1234567890')

    def test_challenge_is_bound_to_its_source(self):
        cases = {
            'payload': lambda: self.rotate(self.envelope(payload_source='legacy')),
            'request': lambda: self.rotate(self.envelope(), source='team-ba9876543210'),
            'legacy': lambda: self.rotate(self.envelope(), source='legacy'),
        }
        for name, call in cases.items():
            self.config.rotated = {}
            with self.subTest(case=name), self.assertRaises(MetaError):
                call()
        self.assertFalse(self.team.exists())
        self.assertEqual(self.legacy.read_text(), 'LEGACY_FAKE_TOKEN_1234567890')

    def test_token_reading_no_account_or_without_ads_read_is_refused(self):
        for error, rows in [(None, []), ('permission', Fake.rows), ('token', Fake.rows)]:
            Fake.error, Fake.rows = error, rows
            self.config.rotated = {}
            with self.subTest(error=error, rows=len(rows)), self.assertRaises(MetaError):
                self.rotate(self.envelope())
            self.assertFalse(self.team.exists())

    def test_legacy_still_requires_its_granted_accounts(self):
        with self.assertRaises(MetaError):
            self.config.dispatch('/configuration/challenge', {'actor': self.actor, 'accounts': [], 'source': 'legacy'})
        with self.assertRaises(MetaError):
            self.config.dispatch('/configuration/challenge', {'actor': self.actor, 'accounts': []})

    def test_old_crm_body_without_source_addresses_legacy(self):
        self.assertEqual(self.config.dispatch('/configuration/status', {'actor': self.actor})['source'], 'legacy')
        for source in ['../x', 'team-zz', 7]:
            with self.subTest(source=source), self.assertRaises(MetaError):
                self.config.dispatch('/configuration/status', {'actor': self.actor, 'source': source})

    def test_remove_deletes_only_the_team_file_and_never_legacy(self):
        self.rotate(self.envelope())
        self.config.rotated = {}
        result = self.config.dispatch('/configuration/remove', {'actor': self.actor, 'source': SOURCE})
        self.assertFalse(result['configured'])
        self.assertFalse(self.team.exists())
        self.assertEqual(self.legacy.read_text(), 'LEGACY_FAKE_TOKEN_1234567890')
        self.config.rotated = {}
        self.assertFalse(self.config.dispatch('/configuration/remove', {'actor': self.actor, 'source': SOURCE})['configured'])  # idempotent
        for body in [{'actor': self.actor}, {'actor': self.actor, 'source': 'legacy'}, {'actor': self.actor, 'source': '../x'}]:
            self.config.rotated = {}
            with self.subTest(body=body), self.assertRaises(MetaError):
                self.config.dispatch('/configuration/remove', body)
        self.assertTrue(self.legacy.exists())

    def test_listing_never_echoes_the_token(self):
        Fake.rows = [{'id': 'act_7', 'name': 'TEAM_FAKE_TOKEN_1234567890', 'currency': 'USD', 'timezone_name': 'UTC'},
                     {'id': 'act_8', 'name': 'MR - SALE 8', 'currency': 'USD', 'timezone_name': 'UTC'}]
        result = self.rotate(self.envelope())
        self.assertEqual([a['id'] for a in result['accounts']], ['act_8'])
        self.assertNotIn('TEAM_FAKE_TOKEN', json.dumps(result))


if __name__ == '__main__':
    unittest.main()
