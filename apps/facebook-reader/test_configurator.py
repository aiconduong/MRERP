import base64
import hashlib
import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from configurator import Configuration
from meta import MetaError


class Fake:
    error = None
    accounts = ['act_123']
    created = []
    def __init__(self, **kwargs): Fake.created.append(kwargs)
    def verify_read_only(self):
        if self.error: raise MetaError(self.error)
    def pages(self, path, params):
        assert path == 'me/adaccounts' and params == {'fields':'id,name,currency,timezone_name'}
        yield from ({'id':a} for a in self.accounts)


class ConfigTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory();self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name)/'token';self.path.write_text('OLD_FAKE_TOKEN_1234567890')
        patcher = patch('meta.settings.FACEBOOK_TOKEN_FILE',str(self.path));patcher.start();self.addCleanup(patcher.stop)
        self.config = Configuration(lambda t:hashlib.sha256(t.encode()).hexdigest(),Fake)
        self.actor = str(uuid4());Fake.error=None;Fake.accounts=['act_123']

    def envelope(self, token='NEW_FAKE_TOKEN_1234567890'):
        challenge = self.config.challenge(self.actor,['act_123'])
        aes = AESGCM.generate_key(bit_length=256);iv=b'123456789012'
        public = serialization.load_der_public_key(base64.b64decode(challenge['public_key']))
        encode = lambda v:base64.b64encode(v).decode()
        return {'nonce':challenge['nonce'], 'iv':encode(iv),
            'key':encode(public.encrypt(aes,padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),algorithm=hashes.SHA256(),label=None))),
            'ciphertext':encode(AESGCM(aes).encrypt(iv,json.dumps({'token':token,'actor':self.actor,'source':'legacy','revision':challenge['revision']}).encode(),challenge['nonce'].encode()))}

    def test_valid_atomic_rotation_and_replay(self):
        envelope=self.envelope();old=self.config.state()['revision']
        result=self.config.rotate(self.actor,envelope,['act_123'])
        self.assertNotEqual(result['revision'],old)
        self.assertNotIn('TOKEN',json.dumps(result))
        self.assertEqual(self.path.read_text(),'NEW_FAKE_TOKEN_1234567890')
        with self.assertRaises(MetaError):self.config.rotate(self.actor,envelope,['act_123'])

    def test_invalid_token_permission_accounts_preserve_old(self):
        for error in ['token','permission']:
            with self.subTest(error=error):
                Fake.error=error;self.config.rotated={}
                envelope=self.envelope()
                with self.assertRaises(MetaError):self.config.rotate(self.actor,envelope,['act_123'])
                self.assertEqual(self.path.read_text(),'OLD_FAKE_TOKEN_1234567890')
        Fake.error=None;Fake.accounts=[];self.config.rotated={}
        with self.assertRaises(MetaError):self.config.rotate(self.actor,self.envelope(),['act_123'])
        self.assertEqual(self.path.read_text(),'OLD_FAKE_TOKEN_1234567890')

    def test_expired_wrong_actor_tampered_changed_scope(self):
        for case in ['expired','actor','tamper','scope']:
            envelope=self.envelope();actor=self.actor;accounts=['act_123']
            if case=='expired':self.config.pending[envelope['nonce']]['expires']=time.monotonic()-1
            if case=='actor':actor=str(uuid4())
            if case=='tamper':envelope['ciphertext']='AAAA'
            if case=='scope':accounts=['act_456']
            with self.subTest(case=case),self.assertRaises(MetaError):self.config.rotate(actor,envelope,accounts)
        self.assertEqual(self.path.read_text(),'OLD_FAKE_TOKEN_1234567890')

    def test_changed_revision_and_atomic_failure(self):
        envelope=self.envelope();self.path.write_text('OTHER_FAKE_TOKEN_1234567890')
        with self.assertRaises(MetaError):self.config.rotate(self.actor,envelope,['act_123'])
        envelope=self.envelope()
        with patch('configurator.os.replace',side_effect=OSError()),self.assertRaises(OSError):
            self.config.rotate(self.actor,envelope,['act_123'])
        self.assertEqual(self.path.read_text(),'OTHER_FAKE_TOKEN_1234567890')
        self.assertEqual(list(Path(self.folder.name).glob('.rotation-*')),[])

    def test_fixed_contract_no_proxy_or_plaintext(self):
        for path,body in [('/configuration/rotate',{'actor':self.actor,'token':'FAKE'}),
                          ('/configuration/challenge?url=evil',{'actor':self.actor,'accounts':['act_123']}),
                          ('/configuration/challenge',{'actor':self.actor,'accounts':['../123']}),
                          ('/campaign/delete',{'actor':self.actor})]:
            with self.subTest(path=path),self.assertRaises(MetaError):self.config.dispatch(path,body)

    def previous(self):
        return Path(str(self.path)+'.previous')

    def test_rotation_keeps_previous_and_restore_swaps_back_and_forth(self):
        # ADR-0088: one previous token is kept; switching back keeps the replaced one.
        self.assertFalse(self.config.state()['previous']['configured'])
        old=self.config.state()['revision']
        self.config.rotate(self.actor,self.envelope(),['act_123'])
        new=self.config.state()['revision']
        self.assertEqual(self.previous().read_text(),'OLD_FAKE_TOKEN_1234567890')
        state=self.config.state()
        self.assertEqual(state['previous']['revision'],old)
        self.assertIsInstance(state['previous']['saved_at'],int)
        self.assertNotIn('TOKEN',json.dumps(state))
        import os,stat
        if os.name!='nt':self.assertEqual(stat.S_IMODE(self.previous().stat().st_mode),0o600)
        self.config.rotated={}
        result=self.config.restore(self.actor,['act_123'])
        self.assertNotIn('TOKEN',json.dumps(result))
        self.assertEqual((result['revision'],result['previous']['revision']),(old,new))
        self.assertEqual(self.path.read_text(),'OLD_FAKE_TOKEN_1234567890')
        self.assertEqual(self.previous().read_text(),'NEW_FAKE_TOKEN_1234567890')
        with self.assertRaises(MetaError):self.config.restore(self.actor,['act_123'])  # 60 s limit
        self.config.rotated={}
        self.config.dispatch('/configuration/restore',{'actor':self.actor,'accounts':['act_123']})
        self.assertEqual(self.path.read_text(),'NEW_FAKE_TOKEN_1234567890')
        self.assertEqual(list(Path(self.folder.name).glob('.rotation-*'))+list(Path(self.folder.name).glob('*.next')),[])

    def test_restore_refused_keeps_both_tokens(self):
        with self.assertRaises(MetaError) as missing:self.config.restore(self.actor,['act_123'])
        self.assertEqual(missing.exception.code,'not_configured')
        self.config.rotate(self.actor,self.envelope(),['act_123'])
        for case in ['token','permission','accounts']:
            with self.subTest(case=case):
                self.config.rotated={};Fake.error=None;Fake.accounts=['act_123']
                if case=='accounts':Fake.accounts=['act_999']  # cannot read the accounts in use
                else:Fake.error=case
                with self.assertRaises(MetaError):self.config.restore(self.actor,['act_123'])
                self.assertEqual(self.path.read_text(),'NEW_FAKE_TOKEN_1234567890')
                self.assertEqual(self.previous().read_text(),'OLD_FAKE_TOKEN_1234567890')

    def test_team_source_removal_drops_its_previous_token(self):
        team=Path(str(self.path)+'.team-0123456789ab');team.write_text('TEAM_FAKE_TOKEN_1234567890')
        Path(str(team)+'.previous').write_text('TEAM_OLD_FAKE_TOKEN_123456')
        self.assertTrue(self.config.state('team-0123456789ab')['previous']['configured'])
        self.config.remove(self.actor,'team-0123456789ab')
        self.assertFalse(team.exists());self.assertFalse(Path(str(team)+'.previous').exists())
        self.assertTrue(self.path.exists())

    def test_team_source_removal_is_not_refused_right_after_a_save(self):
        # ADR-0088: CRM removes the oldest Team token just after the same person saved a new one.
        team=Path(str(self.path)+'.team-0123456789ab');team.write_text('TEAM_FAKE_TOKEN_1234567890')
        self.config.rotate(self.actor,self.envelope(),['act_123'])
        self.config.remove(self.actor,'team-0123456789ab')
        self.assertFalse(team.exists())

    def test_pasting_the_current_token_again_keeps_the_real_previous(self):
        self.config.rotate(self.actor,self.envelope(),['act_123'])
        self.assertEqual(self.previous().read_text(),'OLD_FAKE_TOKEN_1234567890')
        self.config.rotated={}
        self.config.rotate(self.actor,self.envelope(),['act_123'])  # the same new token again
        self.assertEqual(self.path.read_text(),'NEW_FAKE_TOKEN_1234567890')
        self.assertEqual(self.previous().read_text(),'OLD_FAKE_TOKEN_1234567890')

    def test_token_check_does_not_queue_behind_cost_reads(self):
        # 18/11: a rotation during a CPQC slot timed out waiting for the shared request budget.
        import meta
        Fake.created=[]
        self.config.rotate(self.actor,self.envelope(),['act_123'])
        self.config.rotated={}
        self.config.restore(self.actor,['act_123'])
        pacers=[c.get('pacer') for c in Fake.created]
        self.assertEqual(len(pacers),2)
        self.assertTrue(all(isinstance(p,meta.RequestPacer) and p is not meta.PACER for p in pacers))
        self.assertIsNot(pacers[0],pacers[1])

if __name__=='__main__':unittest.main()
