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
    def __init__(self, **kwargs): pass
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

if __name__=='__main__':unittest.main()
