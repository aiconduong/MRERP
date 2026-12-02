import json
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from . import test_webcake_setup as fixtures
from .models import (Audit, WebcakeConnectedPage, WebcakeEmployeeConnection,
                     WebcakeWebhookInbox, WebcakeReportOrder, WebcakeReportBinding,
                     WebcakeSourceOrder, Order, SheetDay)
from .webcake_dynamic import key_digest


class ManageTests(TestCase):
    post = fixtures.SetupTests.post
    def setUp(self):
        fixtures.SetupTests.setUp(self)
        self.post()
        self.link = WebcakeEmployeeConnection.objects.get()
        self.page = WebcakeConnectedPage.objects.create(page_id=uuid4(), connection=self.link, name='A book', location='https://page.example/books/', config={})
        self.base = '/api/v1/crm/webcake/manage/'

    def listing(self):
        return self.client.get(self.base)

    def check(self, location=None, employee=None):
        return self.client.get(self.base + 'check/', {'employee': employee or self.owner['uuid'], 'location': location or self.page.location})

    def test_group_real_pages_no_secret_or_fake_last_order(self):
        r = self.listing()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['people'][0]['pages'], 1)
        self.assertIsNone(r.data['people'][0]['last_order_at'])
        self.assertNotIn('Authorization', str(r.data))
        self.assertNotIn(self.link.key_digest, str(r.data))
        self.assertEqual(r['Cache-Control'], 'no-store, private')
        self.assertEqual(self.check().data['state'], 'unverified')

    def test_check_never_fetches_or_mutates(self):
        before = {m.__name__: list(m.objects.values()) for m in [WebcakeConnectedPage, WebcakeEmployeeConnection, WebcakeWebhookInbox, WebcakeReportOrder, Order, SheetDay]}
        with patch('urllib.request.urlopen', side_effect=AssertionError('No network')):
            self.assertEqual(self.check('https://127.0.0.1/private').data['state'], 'unverified')
            self.assertEqual(self.check('https://page.example/books/?phone=private#fragment').status_code, 200)
            self.assertEqual(self.check('http://unsafe.example').status_code, 400)
            self.assertEqual(self.check('https://user:secret@example.com').status_code, 400)
        after = {m.__name__: list(m.objects.values()) for m in [WebcakeConnectedPage, WebcakeEmployeeConnection, WebcakeWebhookInbox, WebcakeReportOrder, Order, SheetDay]}
        self.assertEqual(before, after)

    def test_pagination_search_over_100_pages(self):
        WebcakeConnectedPage.objects.bulk_create([WebcakeConnectedPage(page_id=uuid4(), connection=self.link, name=f'Book {i:03}', location=f'https://example.com/{i}', config={}) for i in range(105)])
        first = self.client.get(self.base + 'pages/', {'employee': self.owner['uuid']})
        self.assertEqual(first.data['count'], 106)
        self.assertEqual(len(first.data['results']), 20)
        last = self.client.get(self.base + 'pages/', {'employee': self.owner['uuid'], 'page': 6})
        self.assertEqual(len(last.data['results']), 6)
        found = self.client.get(self.base + 'pages/', {'employee': self.owner['uuid'], 'search': '/104'})
        self.assertEqual(found.data['count'], 1)
        self.assertEqual(self.client.get(self.base + 'pages/', {'employee': self.owner['uuid'], 'page': 0}).status_code, 400)

    def test_received_is_not_an_accepted_order(self):
        WebcakeWebhookInbox.objects.create(organization_id=self.link.organization_id, page_id=self.page.pk, display_id='x', payload={}, state='pending', reason='missing_price', last_received_at=timezone.now())
        r = self.check()
        self.assertEqual(r.data['state'], 'attention')
        self.assertIsNotNone(r.data['page']['last_received_at'])
        self.assertIsNone(r.data['page']['last_order_at'])
        self.assertEqual(self.listing().data['people'][0]['attention'], 1)

    def test_read_scope_is_not_secret_scope(self):
        self.ctx.update(role='viewer', team_read_access=True, write_teams=[])
        self.assertEqual(self.listing().status_code, 200)
        self.assertFalse(self.listing().data['configurations'])
        self.assertEqual(self.check().status_code, 200)
        r = self.client.post(self.base + 'configuration/', {'employee_uuid': self.owner['uuid'], 'configuration_id': 'personal:' + str(self.link.pk)}, format='json')
        self.assertEqual(r.status_code, 403)

    def test_last_order_uses_accepted_non_test_ledger(self):
        now = timezone.now()
        binding = WebcakeReportBinding.objects.create(organization_id=self.link.organization_id, page_id=self.page.pk,
            employee_uuid=self.owner['uuid'], team_uuid=self.team, employee_code='QA_A', date_from=now.date(),
            new_orders_from=now, price_mode='source', currency='VND')
        source = WebcakeSourceOrder.objects.create(organization_id=self.link.organization_id, source_id=uuid4(),
            source_created_at=now, source_updated_at=now, last_seen_at=now, amount=1000, currency='VND')
        WebcakeReportOrder.objects.create(source=source, binding=binding, date=now.date(), state='accepted',
            reason='received', amount=1000, currency='VND', business_hash='synthetic')
        self.assertEqual(self.check().data['state'], 'active')
        self.assertEqual(self.listing().data['people'][0]['last_order_at'], now)
        source.known_test = True; source.save()
        self.assertIsNone(self.listing().data['people'][0]['last_order_at'])

    def test_team_key_page_lists_the_people_of_its_orders(self):
        """28/11 (user: "bỏ nút phân bổ đi -> tự động sắp xếp tên nhân sự luôn"): a Team-key page shows everyone whose
        form Ads code took orders on it, with their counts; an Ads account without Team read access never sees it."""
        other = {**self.owner, 'uuid': str(uuid4()), 'code': 'QA_B', 'name': 'QA B'}
        self.ctx['employees'].append(other)
        self.link.employee_uuid = None; self.link.save()
        self.ctx.update(role='ceo', teams=[{'uuid': self.team, 'name': 'QA'}], webcake_teams=[{'uuid': self.team, 'name': 'QA'}])
        now = timezone.now()
        for person, count in ((self.owner, 2), (other, 1)):
            binding = WebcakeReportBinding.objects.create(organization_id=self.link.organization_id, page_id=self.page.pk,
                employee_uuid=person['uuid'], team_uuid=self.team, employee_code=person['code'], date_from=now.date(), attribution_key='employee:' + person['uuid'],
                new_orders_from=now, price_mode='source', currency='VND')
            for _ in range(count):
                source = WebcakeSourceOrder.objects.create(organization_id=self.link.organization_id, source_id=uuid4(),
                    source_created_at=now, source_updated_at=now, last_seen_at=now, amount=1000, currency='VND')
                WebcakeReportOrder.objects.create(source=source, binding=binding, date=now.date(), state='accepted',
                    reason='received', amount=1000, currency='VND', business_hash=str(uuid4()))
        from .webcake_manage import page_rows, runtime
        page = next(p for p in page_rows(self.ctx, runtime()[0]) if p['page_id'] == str(self.page.pk))
        self.assertIsNone(page['employee_uuid'])
        self.assertEqual([(x['name'], x['orders']) for x in page['order_people']], [('QA A', 2), ('QA B', 1)])
        self.assertEqual(page['state'], 'active')
        self.ctx.update(role='ads', employee_uuid=self.owner['uuid'], team_uuid=self.team, team_read_access=False)
        # An Ads account without Team read access never gets the Team-key page, so other people's counts never leak.
        self.assertFalse([p for p in page_rows(self.ctx, runtime()[0]) if p['page_id'] == str(self.page.pk)])

    def test_guessing_owner_outside_scope_fails(self):
        self.assertEqual(self.check(employee=str(uuid4())).status_code, 403)
        self.ctx['teams'] = []
        self.assertEqual(self.listing().data['people'], [])
        self.assertEqual(self.check().status_code, 403)

    def test_wrong_team_registry_hidden(self):
        self.link.team_uuid = uuid4(); self.link.save()
        self.assertEqual(self.listing().data['people'][0]['pages'], 0)
        self.assertEqual(self.check().data['state'], 'unverified')

    def test_backoffice_leader_read_scope_does_not_grant_secret(self):
        self.ctx.update(team_read_access=True, write_teams=[])
        self.assertEqual(self.listing().data['people'][0]['pages'], 1)
        self.assertFalse(self.listing().data['configurations'])
        self.assertEqual(self.post('configuration').status_code, 403)

    def test_shared_config_uses_verified_existing_secret_and_guards(self):
        secret = 'synthetic-team-' * 5
        self.c['shared_ads_pilots'] = [{'enabled': True, 'scope': 'team', 'anchor_connection': str(self.link.pk),
            'team_uuid': self.team, 'organization_id': self.link.organization_id, 'key_digest': key_digest(secret)}]
        path = Path(self.directory.name)
        (path / 'shared-ads-pilot-header.json').write_text(json.dumps({'Authorization': 'Bearer ' + secret}))
        body = {'employee_uuid': self.owner['uuid'], 'configuration_id': 'team:' + str(self.link.pk)}
        with override_settings(WEBCAKE_TEST_CONFIG=str(path / 'config.json')):
            self.assertEqual(len(self.listing().data['configurations']), 2)
            r = self.client.post(self.base + 'configuration/', body, format='json')
            self.assertEqual(r.status_code, 200, r.data)
            self.assertEqual(r.data['header']['Authorization'], 'Bearer ' + secret)
            self.assertEqual(r['Cache-Control'], 'no-store, private')
            self.assertNotIn(secret, str(list(Audit.objects.values())))
            unknown = {**self.owner, 'uuid': str(uuid4()), 'code': 'NEW_EMPLOYEE'}
            self.ctx['employees'].append(unknown)
            option = next(c for c in self.listing().data['configurations'] if c['scope'] == 'team')
            self.assertNotIn(unknown['uuid'], option['employees'])
            self.assertEqual(self.client.post(self.base + 'configuration/', {**body, 'employee_uuid': unknown['uuid']}, format='json').status_code, 403)
            (path / 'shared-ads-pilot-header.json').write_text('{}')
            self.assertEqual(self.client.post(self.base + 'configuration/', body, format='json').status_code, 400)
            self.ctx.update(role='ads', employee_uuid=self.owner['uuid'])
            self.assertEqual(self.client.post(self.base + 'configuration/', body, format='json').status_code, 403)

    def test_page_other_owner_never_reassigned(self):
        other = {**self.owner, 'uuid': str(uuid4()), 'code': 'OTHER'}
        self.ctx['employees'].append(other)
        before = self.page.connection_id
        self.assertEqual(self.check(employee=other['uuid']).data['state'], 'conflict')
        self.page.refresh_from_db()
        self.assertEqual(self.page.connection_id, before)

    def test_anonymous_denied(self):
        self.client = APIClient()
        self.assertIn(self.listing().status_code, [401, 403])

    def edit(self, scope='personal', deleting=False, **extra):
        method = self.client.delete if deleting else self.client.patch
        body = {'configuration_id': scope + ':' + str(self.link.pk), 'version': 0,
                **({'confirm': True} if deleting else {'name': 'API sách EDU'}), **extra}
        return method(self.base + 'configuration/', body, format='json')

    def add_shared(self):
        secret = 'synthetic-team-' * 5
        self.c['shared_ads_pilots'] = [{'enabled': True, 'scope': 'team', 'anchor_connection': str(self.link.pk),
            'team_uuid': self.team, 'organization_id': self.link.organization_id, 'key_digest': key_digest(secret)}]
        return 'Bearer ' + secret

    def test_rename_persists_version_audit_and_does_not_change_secret(self):
        before = self.post('configuration').data['header']
        self.assertEqual(self.edit().status_code, 200)
        option = self.listing().data['configurations'][0]
        self.assertEqual((option['name'], option['version'], option['can_manage']), ('API sách EDU', 1, True))
        self.assertEqual(self.edit(name='stale').status_code, 409)
        self.assertEqual(self.post('configuration').data['header'], before)
        self.assertNotIn(before['Authorization'], str(list(Audit.objects.values())))
        self.assertEqual(self.edit(version=1, name='  ').status_code, 400)
        self.assertEqual(self.edit(version=1, name='x'*121).status_code, 400)
        self.assertEqual(self.edit(version=1, name='  Đã sửa  ').data['name'], 'Đã sửa')

    def test_delete_personal_preserves_shared_and_existing_data(self):
        from .webcake_dynamic import authenticate
        from rest_framework.exceptions import AuthenticationFailed
        header = self.post('configuration').data['header']['Authorization']
        shared = self.add_shared()
        before = {m.__name__: list(m.objects.values()) for m in [WebcakeConnectedPage, WebcakeWebhookInbox, WebcakeReportOrder, Order, SheetDay]}
        self.assertEqual(self.edit(deleting=True, confirm=False).status_code, 400)
        self.assertEqual(self.edit(deleting=True).status_code, 200)
        self.assertEqual(self.edit(deleting=True).status_code, 409)
        self.assertEqual([c['scope'] for c in self.listing().data['configurations']], ['team'])
        with self.assertRaises(AuthenticationFailed): authenticate(self.c, header)
        with patch.dict('os.environ', {'CRM_ENV':'test'}):
            self.assertIn('_shared_ads_pilot', authenticate(self.c, shared))
        self.assertEqual(self.post('configuration').status_code, 400)
        self.assertEqual(self.post('create').status_code, 400)
        self.link.refresh_from_db(); self.assertTrue(self.link.enabled)
        after = {m.__name__: list(m.objects.values()) for m in [WebcakeConnectedPage, WebcakeWebhookInbox, WebcakeReportOrder, Order, SheetDay]}
        self.assertEqual(before, after)
        self.assertNotIn(header, str(list(Audit.objects.values())))

    def test_delete_shared_preserves_personal_and_blocks_stale_authenticated_request(self):
        from .webcake_dynamic import authenticate, resolve
        from rest_framework.exceptions import AuthenticationFailed
        header = self.post('configuration').data['header']['Authorization']
        shared = self.add_shared()
        with patch.dict('os.environ', {'CRM_ENV':'test'}):
            stale = authenticate(self.c, shared)
            self.assertEqual(self.edit('team', deleting=True).status_code, 200)
            with self.assertRaises(AuthenticationFailed): authenticate(self.c, shared)
            with self.assertRaises(AuthenticationFailed): resolve(stale, self.payload)
        self.assertEqual(authenticate(self.c, header)['_connection_id'], str(self.link.pk))
        self.assertEqual([c['scope'] for c in self.listing().data['configurations']], ['personal'])
        body = {'configuration_id': 'team:'+str(self.link.pk), 'employee_uuid': self.owner['uuid']}
        self.assertEqual(self.client.post(self.base+'configuration/', body, format='json').status_code,403)

    def test_stale_personal_authentication_cannot_deliver_after_delete(self):
        from .webcake_dynamic import authenticate, resolve
        from rest_framework.exceptions import AuthenticationFailed
        header = self.post('configuration').data['header']['Authorization']
        stale = authenticate(self.c, header)
        self.assertEqual(self.edit(deleting=True).status_code, 200)
        with self.assertRaises(AuthenticationFailed): resolve(stale, self.payload)
        self.assertFalse(WebcakeWebhookInbox.objects.exists())

    def test_management_denied_to_readers_staff_and_outside_scope(self):
        for role in ['viewer','accountant','ads']:
            self.ctx['role'] = role
            self.assertEqual(self.edit().status_code,403)
            self.assertEqual(self.edit(deleting=True).status_code,403)
        self.ctx.update(role='leader', team_read_access=True, write_teams=[])
        self.assertEqual(self.edit().status_code,403)
        self.ctx['write_teams'] = self.ctx['teams']
        self.assertEqual(self.edit(configuration_id='personal:'+str(uuid4())).status_code,403)
        self.owner['webcake_eligible'] = False
        self.assertEqual(self.edit().status_code,403)
        self.owner['webcake_eligible'] = True
        self.owner['team_uuid'] = str(uuid4())
        self.assertEqual(self.edit().status_code,403)

    def test_shared_rename_independent_of_personal_and_owner_enrollment(self):
        from .webcake_shared_ads import team_owner
        from .models import CampaignRecognition
        self.add_shared()
        self.assertEqual(self.edit('team', name='API chung').status_code,200)
        options = self.listing().data['configurations']
        self.assertEqual(next(c['name'] for c in options if c['scope']=='team'), 'API chung')
        self.assertNotEqual(next(c['name'] for c in options if c['scope']=='personal'), 'API chung')
        self.link.refresh_from_db()
        employee = str(uuid4())
        with patch.object(CampaignRecognition.objects, 'values_list') as values:
            values.return_value.iterator.return_value = iter([[{'employee_code':'NEWQA','employee_uuid':employee,'team_uuid':self.team}]])
            row, reason = team_owner(self.link, 'NEWQA', {'new_employee_report_from': self.day})
        self.assertIsNone(reason)
        self.assertNotIn('api_configurations', row.policy)

    def test_session_bridge_rejects_csrf_and_disabled_actor_for_edit_methods(self):
        from io import BytesIO
        from urllib.error import HTTPError
        before = list(Audit.objects.values())
        self.client = APIClient()
        self.client.cookies['sessionid'] = 'synthetic-session'
        for deleting in [False, True]:
            for denial in [{'detail':'CSRF Failed: token missing'}, {'code':'permission_denied'}]:
                error = HTTPError('http://erp.example/context/',403,'Denied',{},BytesIO(json.dumps(denial).encode()))
                with patch('crm_domain.identity.build_opener') as opener:
                    opener.return_value.open.side_effect = error
                    self.assertEqual(self.edit(deleting=deleting).status_code,403)
                    req = opener.return_value.open.call_args.args[0]
                    self.assertEqual(req.method,'POST')
        self.assertEqual(before,list(Audit.objects.values()))
        self.link.refresh_from_db()
        self.assertNotIn('api_configurations',self.link.policy)
