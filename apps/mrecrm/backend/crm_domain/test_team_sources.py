"""ADR-0080 phase 2: a Team may own its CPQC source; Leader and CEO manage it."""
import json
from datetime import date
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase
from rest_framework.test import APIClient
from .tests import context
from .models import Audit, CampaignAccount, CampaignCollection, CampaignConnection, CampaignReset
from .reader_client import MetaClient, MetaError
from .source_accounts import add_listed_accounts, mirror

URL = '/api/v1/crm/facebook/configuration/'
ENVELOPE = {'nonce': 'abc', 'key': 'YWJj', 'iv': 'YWJj', 'ciphertext': 'YWJj'}
LISTING = [{'id': 'act_7', 'name': 'MR - SALE 7', 'currency': 'USD', 'timezone_name': 'Asia/Ho_Chi_Minh'},
           {'id': 'act_8', 'name': 'MR - SALE 8', 'currency': 'USD', 'timezone_name': 'Asia/Ho_Chi_Minh'}]


class FakeReader:
    """Records configuration calls; never receives or returns a token."""
    def __init__(self):
        self.calls = []

    def __call__(self, operation, body):
        self.calls.append((operation, json.loads(json.dumps(body))))
        source = body.get('source', 'legacy')
        if operation == 'challenge':
            return {'nonce': 'n', 'revision': 'c' * 64, 'public_key': 'pk', 'expires_in': 300}
        if operation == 'rotate':
            return {'configured': True, 'revision': 'd' * 64, 'source': source, 'accounts': LISTING}
        return {'configured': True, 'revision': 'd' * 64, 'source': source}


class TeamSourceTests(TestCase):
    def setUp(self):
        self.ctx = context('leader'); self.team = self.ctx['teams'][0]['uuid']; self.other = self.ctx['teams'][1]['uuid']
        patcher = patch('crm_domain.identity.fetch_context', side_effect=lambda r: self.ctx); patcher.start(); self.addCleanup(patcher.stop)
        self.client = APIClient()
        self.mine = CampaignConnection.objects.create(team_uuid=self.team, source_revision='a' * 64)
        self.shared = CampaignConnection.objects.create(team_uuid=self.other, source_revision='a' * 64)
        self.assigned = CampaignAccount.objects.create(connection=self.mine, account_id='act_1', name='EDU 1', currency='USD', timezone='Asia/Ho_Chi_Minh')
        CampaignAccount.objects.create(connection=self.shared, account_id='act_2', name='EDU 2', currency='USD', timezone='Asia/Ho_Chi_Minh')
        self.reader = FakeReader()
        p = patch('crm_domain.facebook_configuration.configuration_call', side_effect=self.reader); p.start(); self.addCleanup(p.stop)

    def post(self, **body):
        return self.client.post(URL, {'team': self.team, **body}, format='json')

    def create_source(self):
        challenge = self.post(action='challenge', mode='create')
        self.assertEqual(challenge.status_code, 200, challenge.content)
        return challenge.data['source'], self.post(action='rotate', envelope=ENVELOPE, source=challenge.data['source'])

    def test_leader_moves_team_to_its_own_source_without_touching_other_teams(self):
        source, response = self.create_source()
        self.assertRegex(source, r'^team-[a-f0-9]{12}$')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.reader.calls[0], ('challenge', {'actor': self.ctx['employee_uuid'], 'accounts': [], 'source': source}))
        self.assertEqual(self.reader.calls[1][1]['source'], source)
        self.mine.refresh_from_db(); self.shared.refresh_from_db()
        self.assertEqual((self.mine.source_id, self.mine.source_revision, self.mine.revision), (source, 'd' * 64, 2))
        self.assertEqual((self.shared.source_id, self.shared.source_revision, self.shared.revision), ('legacy', 'a' * 64, 1))
        accounts = dict(CampaignAccount.objects.filter(connection=self.mine).values_list('account_id', 'available'))
        self.assertEqual(accounts, {'act_1': False, 'act_7': True, 'act_8': True})
        self.assertEqual(response.data['accounts'], {'added': 2, 'removed': 1, 'kept': 0})
        self.assertTrue(Audit.objects.filter(action='facebook_source_created', object_uuid=self.mine.pk).exists())
        self.assertNotIn('envelope', json.dumps([a.after for a in Audit.objects.all()]))

    def test_team_without_connection_gets_one(self):
        CampaignAccount.objects.filter(connection=self.mine).delete(); self.mine.delete()
        source, response = self.create_source()
        self.assertEqual(response.status_code, 200, response.content)
        connection = CampaignConnection.objects.get(team_uuid=self.team)
        self.assertEqual(connection.source_id, source)
        self.assertEqual(connection.campaignaccount_set.filter(available=True).count(), 2)

    def test_leader_rotates_own_source_and_shared_token_stays(self):
        source, _ = self.create_source()
        self.reader.calls.clear()
        response = self.post(action='rotate', envelope=ENVELOPE)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.reader.calls[0][1]['source'], source)
        self.shared.refresh_from_db()
        self.assertEqual(self.shared.source_revision, 'a' * 64)

    def test_non_designated_leader_cannot_replace_shared_token(self):
        self.assertFalse(self.client.get(URL, {'team': self.team}).data['can_configure'])
        self.assertEqual(self.post(action='challenge').status_code, 403)
        self.assertEqual(self.post(action='rotate', envelope=ENVELOPE).status_code, 403)
        self.assertEqual(self.reader.calls, [])

    def test_other_roles_and_out_of_scope_teams_are_refused(self):
        for role in ['ads', 'accountant']:
            self.ctx['role'] = role
            with self.subTest(role=role):
                self.assertEqual(self.post(action='challenge', mode='create').status_code, 403)
        self.ctx['role'] = 'leader'
        foreign = str(uuid4())
        self.assertEqual(self.client.post(URL, {'team': foreign, 'action': 'challenge', 'mode': 'create'}, format='json').status_code, 403)
        # A Leader whose ERP scope is limited to read for this Team cannot write it.
        self.ctx['team_read_access'] = True; self.ctx['write_teams'] = [{'uuid': self.other}]
        self.assertEqual(self.post(action='challenge', mode='create').status_code, 403)
        self.assertEqual(self.reader.calls, [])

    def test_ceo_creates_source_for_any_team(self):
        self.ctx['role'] = 'ceo'
        _, response = self.create_source()
        self.assertEqual(response.status_code, 200, response.content)

    def test_cannot_take_over_a_source_used_by_another_team(self):
        source, _ = self.create_source()
        self.reader.calls.clear()
        response = self.client.post(URL, {'team': self.other, 'action': 'rotate', 'envelope': ENVELOPE, 'source': source}, format='json')
        self.assertEqual(response.status_code, 400)
        for bad in ['legacy2', '../legacy', 'team-XYZ', 7]:
            with self.subTest(bad=bad):
                self.assertEqual(self.client.post(URL, {'team': self.other, 'action': 'rotate', 'envelope': ENVELOPE, 'source': bad}, format='json').status_code, 400)
        self.assertEqual(self.reader.calls, [])

    def test_reader_refusal_keeps_shared_source(self):
        self.reader.calls.clear()
        with patch('crm_domain.facebook_configuration.configuration_call', side_effect=MetaError('permission')):
            response = self.post(action='rotate', envelope=ENVELOPE, source='team-0123456789ab')
        self.assertEqual(response.status_code, 409)
        self.mine.refresh_from_db()
        self.assertEqual((self.mine.source_id, self.mine.source_revision), ('legacy', 'a' * 64))
        self.assertTrue(CampaignAccount.objects.get(pk=self.assigned.pk).available)

    def test_rotation_cancels_only_this_teams_open_work(self):
        day = date.today()
        args = dict(revision=1, actor_uuid=self.ctx['employee_uuid'], date_from=day, date_to=day, currency='USD', timezone='Asia/Ho_Chi_Minh', source_revision='a' * 64)
        mine = CampaignReset.objects.create(account=self.assigned, status='ready', payload={'x': 1}, **args)
        theirs = CampaignReset.objects.create(account=CampaignAccount.objects.get(account_id='act_2'), status='ready', payload={'x': 1}, **args)
        self.create_source()
        mine.refresh_from_db(); theirs.refresh_from_db()
        self.assertEqual((mine.status, mine.payload), ('failed', {}))
        self.assertEqual(theirs.status, 'ready')

    def test_status_view_reports_shared_and_own(self):
        data = self.client.get(URL, {'team': self.team}).data
        self.assertEqual((data['source'], data['shared_teams'], data['can_create']), ('shared', 2, True))
        self.create_source()
        data = self.client.get(URL, {'team': self.team}).data
        self.assertEqual((data['source'], data['can_configure'], data['can_create']), ('own', True, False))


    def test_leader_removes_own_token_and_team_returns_to_shared(self):
        source, _ = self.create_source()
        self.reader.calls.clear()
        response = self.post(action='remove')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([c[0] for c in self.reader.calls], ['status', 'remove'])
        self.assertEqual(self.reader.calls[1][1], {'actor': self.ctx['employee_uuid'], 'source': source})
        self.mine.refresh_from_db()
        self.assertEqual((self.mine.source_id, self.mine.source_revision), ('legacy', 'd' * 64))
        self.assertTrue(Audit.objects.filter(action='facebook_source_removed', object_uuid=self.mine.pk).exists())

    def test_shared_token_cannot_be_removed_and_others_cannot_remove(self):
        self.ctx['role'] = 'ceo'
        self.assertEqual(self.post(action='remove').status_code, 403)
        self.ctx['role'] = 'leader'
        self.create_source()
        self.reader.calls.clear()
        self.ctx['role'] = 'ads'
        self.assertEqual(self.post(action='remove').status_code, 403)
        self.assertEqual(self.reader.calls, [])

    def test_remove_refused_when_shared_token_missing(self):
        self.create_source()
        with patch('crm_domain.facebook_configuration.configuration_call', return_value={'configured': False, 'revision': 'e' * 64}) as call:
            self.assertEqual(self.post(action='remove').status_code, 400)
        self.assertEqual([c.args[0] for c in call.call_args_list], ['status'])
        self.mine.refresh_from_db()
        self.assertNotEqual(self.mine.source_id, 'legacy')

    def test_source_view_sorts_accounts_by_number_and_reports_health(self):
        for name in ['MR - EDU 100', 'MR - EDU02', 'ANHNT - INVOICE- GD2', 'MR - EDU 10', 'ANHNT - INVOICE- GD1']:
            CampaignAccount.objects.create(connection=self.mine, account_id='act_9' + str(len(name)) + name[-1], name=name, currency='USD', timezone='Asia/Ho_Chi_Minh')
        data = self.client.get('/api/v1/crm/campaigns/source/', {'team': self.team}).json()
        self.assertEqual([a['name'] for a in data['accounts']],
                         ['ANHNT - INVOICE- GD1', 'ANHNT - INVOICE- GD2', 'EDU 1', 'MR - EDU02', 'MR - EDU 10', 'MR - EDU 100'])
        self.assertEqual(data['health']['status'], 'unknown')
        self.assertFalse(data['health']['schedule_enabled'])


class SourceAccountTests(TestCase):
    def setUp(self):
        self.connection = CampaignConnection.objects.create(team_uuid=uuid4(), source_id='team-0123456789ab', source_revision='d' * 64)
        self.old = CampaignAccount.objects.create(connection=self.connection, account_id='act_1', name='Old', currency='USD', timezone='Asia/Ho_Chi_Minh')
        self.actor = uuid4()

    def test_partial_or_old_reader_listing_never_retires_accounts(self):
        rows = [{'id': 'act_7', 'name': 'A', 'currency': 'USD'}]  # older reader: no timezone_name
        self.assertEqual(mirror(self.connection, rows, self.actor), {'added': 0, 'removed': 0, 'kept': 0})
        self.assertTrue(CampaignAccount.objects.get(pk=self.old.pk).available)
        mixed = LISTING + [{'id': 'bad'}]
        mirror(self.connection, mixed, self.actor)
        self.assertTrue(CampaignAccount.objects.get(pk=self.old.pk).available)

    def test_open_collection_defers_retirement(self):
        CampaignCollection.objects.create(connection=self.connection, actor_uuid=self.actor, revision=1, source_revision='d' * 64,
                                          date_from=date.today(), date_to=date.today(), status='collecting')
        self.assertEqual(mirror(self.connection, LISTING, self.actor)['removed'], 0)
        self.assertTrue(CampaignAccount.objects.get(pk=self.old.pk).available)

    def test_shared_source_is_never_mirrored(self):
        self.connection.source_id = 'legacy'; self.connection.save()
        self.assertEqual(mirror(self.connection, LISTING, self.actor), {'added': 0, 'removed': 0, 'kept': 0})
        self.assertEqual(add_listed_accounts(self.connection.pk, 'd' * 64, LISTING), 0)

    def test_run_listing_adds_new_accounts_only_for_current_revision(self):
        self.assertEqual(add_listed_accounts(self.connection.pk, 'e' * 64, LISTING), 0)
        self.assertEqual(add_listed_accounts(self.connection.pk, 'd' * 64, LISTING), 2)
        self.assertEqual(add_listed_accounts(self.connection.pk, 'd' * 64, LISTING), 0)
        self.assertTrue(CampaignAccount.objects.get(pk=self.old.pk).available)  # never removes

    def test_reader_client_addresses_its_source(self):
        self.assertEqual(MetaClient(source='team-0123456789ab').source, 'team-0123456789ab')
        for bad in ['team-01', '../legacy', 'Legacy', None]:
            with self.subTest(bad=bad), self.assertRaises(MetaError):
                MetaClient(source=bad)
        with patch('crm_domain.reader_client.ssl.create_default_context'), patch('crm_domain.reader_client.build_opener') as opener:
            opener.return_value.open.side_effect = OSError()
            with self.assertRaises(MetaError):
                MetaClient(source='team-0123456789ab').call('status')
            self.assertIn('/v1/team-0123456789ab/status', opener.return_value.open.call_args.args[0].full_url)
