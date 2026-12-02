import hashlib
import json
import tempfile
import time
from pathlib import Path
import jwt
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization
from django.test import TestCase, override_settings
from rest_framework.test import APIClient
from .test_crm_bridge import CRMBridgeTests
from .models import CRMAccessGrant, Team
from .crm_automation import PATH


class AutomationTests(TestCase):
    setUpTestData = classmethod(CRMBridgeTests.setUpTestData.__func__)

    def setUp(self):
        CRMBridgeTests.setUp(self)
        CRMAccessGrant.objects.create(employee=self.leader, role='leader')
        self.key = Ed25519PrivateKey.generate()
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        target = Path(self.temp.name)/'public.json'
        target.write_text(json.dumps({'public_keys': {'test': self.key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()}}))
        self.config = override_settings(CRM_AUTOMATION_KEYS=str(target)); self.config.enable(); self.addCleanup(self.config.disable)
        self.body = {'employee_uuid': str(self.leader.pk), 'team_uuid': str(self.leader.team_id)}

    def send(self, claims=None, body=None):
        raw = json.dumps(body or self.body, separators=(',', ':')).encode()
        now = int(time.time())-1
        payload = {'iss':'mrecrm-automation','aud':'mrerp-automation-context','iat':now,'exp':now+30,
                   'scope':'crm:automation-context','method':'POST','target':PATH,'body_sha256':hashlib.sha256(raw).hexdigest(), **(claims or {})}
        token = jwt.encode(payload, self.key, algorithm='EdDSA', headers={'kid':'test'})
        return self.client.post(PATH, raw, content_type='application/json', HTTP_AUTHORIZATION='Bearer '+token)

    def test_valid_context_and_redaction(self):
        response = self.send(); self.assertEqual(response.status_code,200)
        self.assertEqual({t['uuid'] for t in response.data['teams']}, {self.body['team_uuid']})
        for employee in response.data['employees']:
            self.assertEqual(set(employee), {'uuid','code','ads_code','name','team_uuid','webcake_eligible','job_title','market','rank'})
            self.assertIsInstance(employee['webcake_eligible'], bool)

    def test_bad_signature_claims_and_missing_auth(self):
        self.assertEqual(self.client.post(PATH, self.body).status_code, 401)
        for claims in [{'scope':'ranking:read'}, {'target':'/wrong/'}, {'method':'GET'}, {'body_sha256':'bad'}, {'exp':int(time.time())-60}, {'exp':int(time.time())+300}]:
            self.assertEqual(self.send(claims).status_code,401)

    def test_revoked_locked_terminated_and_wrong_team(self):
        other = Team.objects.exclude(pk=self.leader.team_id).first()
        self.assertEqual(self.send(body={**self.body,'team_uuid':str(other.pk)}).status_code,403)
        self.leader.identity_user.is_active=False; self.leader.identity_user.save()
        self.assertEqual(self.send().status_code,403)
        self.leader.identity_user.is_active=True; self.leader.identity_user.save()
        self.leader.employment_status='terminated'; self.leader.save()
        self.assertEqual(self.send().status_code,403)
        self.leader.employment_status='official'; self.leader.save()
        CRMAccessGrant.objects.filter(employee=self.leader).update(role='')
        self.assertEqual(self.send().status_code,403)
