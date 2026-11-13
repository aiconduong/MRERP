from copy import deepcopy
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from people_domain.models import Employee, Team
from .kanban_ranking import aggregate


class KanbanRankingTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-only-1234!')

    def setUp(self):
        self.client=APIClient()
        self.employee=Employee.objects.get(employee_code='STF01')
        self.other=Employee.objects.get(employee_code='OTH01')
        teams=list(Team.objects.all())
        self.workspace=str(uuid4()); self.workspace2=str(uuid4())
        self.config={'authors':{'1':str(self.employee.pk),'2':str(self.other.pk)},
                     'workspaces':{self.workspace:str(teams[0].pk),self.workspace2:str(teams[1].pk)}}
        self.data={'version':1,'month':'2026-10','configured':True,'generated_at':'2026-10-23T00:00:00Z','cards':[]}
        self.url='/api/v1/rewards/test-leaderboard/?month=2026-10'

    def card(self,author='1',workspace=None,status='ready'):
        return {'card_id':str(uuid4()),'board_id':str(uuid4()),'workspace_id':workspace or self.workspace,'author_id':author,'status':status}

    def get(self):
        with patch('rewards_domain.kanban_ranking.load_config',return_value=self.config), patch('rewards_domain.kanban_ranking.fetch_projection',return_value=self.data):
            return self.client.get(self.url)

    def test_aggregate_uuid_across_teams_dedupe_and_ties(self):
        first=self.card()
        self.data['cards']=[first,deepcopy(first),self.card(workspace=self.workspace2),self.card('2'),self.card('2')]
        result=aggregate(self.data,self.config,'2026-10')
        self.assertEqual(result['total_wins'],4)
        self.assertEqual([r['rank'] for r in result['results']],[1,1])
        self.assertEqual(len(result['results']),2)
        mine=next(r for r in result['results'] if r['employee_uuid']==str(self.employee.pk))
        self.assertEqual(len(mine['teams']),2)

    def test_pending_not_counted_and_source_team_not_current_team(self):
        self.data['cards']=[self.card(),self.card(status='multiple_authors'),self.card('unknown'),self.card(workspace=str(uuid4()))]
        result=aggregate(self.data,self.config,'2026-10')
        self.assertEqual(result['total_wins'],1)
        self.assertEqual(result['pending_count'],3)
        self.assertEqual(result['results'][0]['teams'][0]['team_uuid'],self.config['workspaces'][self.workspace])

    def test_read_allowed_without_crm_or_kanban_grant_and_redacted(self):
        self.client.force_authenticate(self.employee.identity_user)
        self.data['cards']=[self.card()]
        response=self.get()
        self.assertEqual(response.status_code,200)
        self.assertNotIn('author_id',str(response.data))
        self.assertNotIn('card_id',str(response.data))
        self.assertNotIn('workspace_id',str(response.data))
        self.assertEqual(self.client.post(self.url).status_code,405)

    def test_actor_gates_and_own_scope_cannot_be_overridden(self):
        user=self.employee.identity_user
        for mode in ['inactive','terminated','no_capability']:
            user.is_active=mode!='inactive'; user.save()
            self.employee.employment_status='terminated' if mode=='terminated' else 'official'; self.employee.save()
            if mode=='no_capability': user.groups.clear()
            self.client.force_authenticate(get_user_model().objects.get(pk=user.pk))
            self.assertEqual(self.get().status_code,403,mode)

    def test_source_failure_and_invalid_projection_never_become_zero(self):
        self.client.force_authenticate(self.employee.identity_user)
        with patch('rewards_domain.kanban_ranking.load_config',side_effect=OSError):
            self.assertEqual(self.client.get(self.url).status_code,503)
        self.data['month']='2026-09'
        self.assertEqual(self.get().status_code,503)
        self.assertEqual(self.client.get(self.url.replace('2026-10','invalid')).status_code,400)


    def test_signed_request_accepts_small_clock_skew_without_extending_lifetime(self):
        import json
        import tempfile
        from datetime import datetime, timezone
        from pathlib import Path
        import jwt
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
        from cryptography.hazmat.primitives.serialization import Encoding, PrivateFormat, NoEncryption
        from .kanban_ranking import fetch_projection
        key = Ed25519PrivateKey.generate()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'key.pem'
            path.write_bytes(key.private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption()))
            config = {'origin': 'https://fixture.invalid', 'key_id': 'fixture', 'private_key_path': str(path)}
            with patch('rewards_domain.kanban_ranking.time.time', return_value=1000), patch('rewards_domain.kanban_ranking.build_opener') as opener:
                opener.return_value.open.return_value.__enter__.return_value.read.return_value = b'{}'
                fetch_projection(config, '2026-10')
                request = opener.return_value.open.call_args.args[0]
            token = request.get_header('Authorization').removeprefix('Bearer ')
            with patch('jwt.api_jwt.datetime') as clock:
                clock.now.return_value = datetime.fromtimestamp(999, timezone.utc)
                claims = jwt.decode(token, key.public_key(), algorithms=['EdDSA'], audience='mrekanban-test-ranking', issuer='mrerp-test-ranking')
            self.assertLessEqual(claims['exp'], 1030)
            self.assertLessEqual(claims['exp'] - claims['iat'], 30)
            self.assertEqual(claims['target'], '/mrekanban/api/test-ranking/?month=2026-10')
