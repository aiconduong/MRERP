from copy import deepcopy
from uuid import uuid4
from unittest.mock import patch

from django.test import TestCase, TransactionTestCase

from .test_webcake_webhook import WebhookTests
from .webcake_dynamic import import_existing, key_digest
from .models import WebcakeEmployeeConnection, WebcakeWebhookInbox, WebcakeReportOrder, Order


class SharedAdsPilotTests(TestCase):
    send = WebhookTests.send
    process = WebhookTests.process

    def setUp(self):
        WebhookTests.setUp(self)
        self.local = patch.dict('os.environ', {'CRM_ENV': 'test'})
        self.local.start(); self.addCleanup(self.local.stop)
        import_existing(self.c)
        self.c['dynamic_webhook_connections'] = True
        self.first = WebcakeEmployeeConnection.objects.get()
        policy = deepcopy(self.first.policy)
        employee = str(uuid4())
        policy['report_binding'].update(employee_uuid=employee, employee_code='DIEPEDU')
        self.second = WebcakeEmployeeConnection.objects.create(key_digest=key_digest('second-'*10),
            employee_uuid=employee, team_uuid=self.first.team_uuid,
            organization_id=self.first.organization_id, policy=policy)
        self.ctx['employees'].append({'uuid':employee,'team_uuid':str(self.first.team_uuid)})
        self.pages = [str(uuid4()), str(uuid4())]
        self.c['token'] = 'shared-test-'*8
        self.pilot = dict(enabled=True, key_digest=key_digest(self.c['token']),
            anchor_connection=str(self.first.pk), organization_id=self.first.organization_id,
            team_uuid=str(self.first.team_uuid), test_page_ids=self.pages,
            members=[dict(ads_code=code, connection_id=str(row.pk), employee_uuid=str(row.employee_uuid))
                     for code,row in [('LINHTX',self.first),('DIEPEDU',self.second)]])
        self.c['shared_ads_pilots'] = [self.pilot]
        self.payload.update(location=f'https://www.webcake.me/preview/{self.pages[0]}/',
                            product='Synthetic book', currency='VND', fields={'radio':{'ads':'LINHTX'}})

    def test_one_key_two_people_and_replay_one_order_each(self):
        for _ in range(3):
            self.assertIn(self.send().status_code, (200,202)); self.process()
            self.assertIn(self.send(location=f'https://www.webcake.me/preview/{self.pages[1]}/',
                phone_number='0900000002', fields={'radio':{'ads':'DIEPEDU'}}).status_code,(200,202))
            self.process()
        self.assertEqual(Order.objects.count(),2)
        self.assertEqual(WebcakeReportOrder.objects.count(),2)
        self.assertEqual({str(v) for v in WebcakeWebhookInbox.objects.values_list('employee_uuid',flat=True)},
                         {str(self.first.employee_uuid),str(self.second.employee_uuid)})
        self.assertEqual(sum(WebcakeReportOrder.objects.values_list('amount',flat=True)),20000)
        from .models import Audit
        self.assertEqual(Audit.objects.filter(action='webcake_webhook.received',
            after__transport_mode='shared_ads_pilot').count(),6)

    def test_missing_unknown_and_contact_code_never_fall_back(self):
        for fields,reason in [({},'missing_ads_code'),({'name':'LINHTX'},'missing_ads_code'),
            ({'radio':{'ads':'OTHER'}},'unknown_or_ambiguous_ads_code')]:
            self.assertEqual(self.send(fields=fields).data['reason'],reason)
        self.assertEqual(WebcakeWebhookInbox.objects.count(),0)

    def test_page_conflict_and_page_outside_pilot(self):
        self.send(); self.process()
        self.assertEqual(self.send(fields={'radio':{'ads':'DIEPEDU'}}).data['reason'],'page_owner_conflict')
        self.assertEqual(self.send(location=f'https://www.webcake.me/preview/{uuid4()}/').data['reason'],
                         'ads_pilot_page_out_of_scope')
        self.assertEqual(Order.objects.count(),1)

    def test_disabled_outside_team_and_ambiguous_member(self):
        self.second.enabled=False; self.second.save()
        self.assertEqual(self.send(fields={'radio':{'ads':'DIEPEDU'}}).data['reason'],'ads_owner_unavailable')
        self.second.enabled=True; self.second.team_uuid=uuid4(); self.second.save()
        self.assertEqual(self.send(fields={'radio':{'ads':'DIEPEDU'}}).data['reason'],'ads_owner_unavailable')
        self.pilot['members'].append(deepcopy(self.pilot['members'][0]))
        self.assertEqual(self.send().data['reason'],'unknown_or_ambiguous_ads_code')

    def test_production_wrong_key_and_revoked_employee(self):
        with patch.dict('os.environ',{'CRM_ENV':'production'}):
            self.assertEqual(self.send().status_code,401)
        self.send(); self.ctx['employees']=[]; self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason,'permission_denied')
        self.assertEqual(Order.objects.count(),0)
        self.c['token']='wrong-'*12
        self.assertEqual(self.send().status_code,401)


class SharedTeamTests(TestCase):
    setUp = SharedAdsPilotTests.setUp
    send = WebhookTests.send
    process = WebhookTests.process

    def enable_team(self):
        self.pilot.update(scope='team', new_employee_report_from='2026-01-01')
        self.first.policy['report_binding']['employee_code'] = 'LINHTX'
        self.first.save()
        for employee in self.ctx['employees']:
            employee['webcake_eligible'] = True

    def test_many_people_many_new_pages_one_key(self):
        from .models import CampaignRecognition
        self.enable_team()
        for person_index in range(8):
            employee = str(uuid4())
            code = 'QAADS' + str(person_index)
            self.ctx['employees'].append(dict(uuid=employee, team_uuid=str(self.first.team_uuid), webcake_eligible=True))
            CampaignRecognition.objects.create(account_id='qa', campaign_id=code, history=[dict(
                employee_code=code, employee_uuid=employee, team_uuid=str(self.first.team_uuid))])
            for page_index in range(3):
                page = str(uuid4())
                for _ in range(2):
                    response = self.send(display_id=1, location=f'https://www.webcake.me/preview/{page}/',
                        phone_number=f'09000{person_index:02d}{page_index:03d}', fields={'radio':{'ads':code}})
                    self.assertIn(response.status_code, (200, 202))
                    self.process()
            self.assertEqual(Order.objects.filter(employee_uuid=employee).count(), 3)
        self.assertEqual(Order.objects.count(), 24)
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 24)
        self.assertEqual(sum(WebcakeReportOrder.objects.values_list('amount', flat=True)), 240000)

    def test_existing_identity_and_old_credential_preserved(self):
        self.enable_team()
        digest, policy = self.first.key_digest, deepcopy(self.first.policy)
        self.send(location=f'https://www.webcake.me/preview/{uuid4()}/'); self.process()
        self.first.refresh_from_db()
        self.assertEqual((self.first.key_digest, self.first.policy), (digest, policy))
        self.assertEqual(Order.objects.get().employee_uuid, self.first.employee_uuid)

    def test_conflicting_alias_and_outside_team_hold(self):
        from .models import CampaignRecognition
        self.enable_team()
        CampaignRecognition.objects.create(account_id='qa', campaign_id='conflict', history=[dict(
            employee_code='LINHTX', employee_uuid=str(uuid4()), team_uuid=str(self.first.team_uuid))])
        self.assertEqual(self.send().data['reason'], 'unknown_or_ambiguous_ads_code')
        CampaignRecognition.objects.create(account_id='qa', campaign_id='outside', history=[dict(
            employee_code='OUTSIDE', employee_uuid=str(uuid4()), team_uuid=str(uuid4()))])
        self.assertEqual(self.send(fields={'radio':{'ads':'OUTSIDE'}}).data['reason'], 'ads_owner_outside_team')
        self.assertFalse(Order.objects.exists())


class SharedTeamConcurrentTests(TransactionTestCase):
    setUp = SharedAdsPilotTests.setUp
    send = WebhookTests.send
    process = WebhookTests.process
    enable_team = SharedTeamTests.enable_team

    def test_concurrent_php_pages_replay_and_workers(self):
        import json
        from pathlib import Path
        from concurrent.futures import ThreadPoolExecutor
        from django.db import close_old_connections
        from .models import CampaignRecognition
        from .webcake_webhook import process_pending
        self.enable_team()
        root = Path(self.directory.name)/'teams'; root.mkdir()
        team = str(self.first.team_uuid)
        (root/'index.json').write_text(json.dumps({'teams':{team:'edu.json'}}))
        (root/'edu.json').write_text(json.dumps(dict(version=1, team_uuid=team,
            profile='books_php_v1', default_currency='PHP', product_aliases={})))
        jobs = []
        for employee_index in range(8):
            employee = str(uuid4()); code = f'QAADS{employee_index}'
            self.ctx['employees'].append(dict(uuid=employee, team_uuid=team, webcake_eligible=True))
            CampaignRecognition.objects.create(account_id='qa', campaign_id=code, history=[dict(
                employee_code=code, employee_uuid=employee, team_uuid=team)])
            for page_index, combo in enumerate(['Buy 1 Book "QA A" = 699 PHP + 80 PHP Shipping COD',
                    'Buy 1 Book "QA B" = 699 PHP + 80 PHP Shipping COD', 'Buy Combo 2 Books = 1199 PHP + Freeship']):
                job = dict(display_id=1, location=f'https://www.webcake.me/preview/{uuid4()}/',
                    inserted_at='2026-11-06T18:05:00Z', currency='PHP',
                    phone_number=f'09000{employee_index:02d}{page_index:03d}',
                    fields={'radio':{'ads':code, 'selection':combo}})
                jobs.extend([job, job])
        def deliver(job):
            close_old_connections()
            try:
                return self.send(**job).status_code
            finally:
                close_old_connections()
        def process(_):
            close_old_connections()
            try:
                return process_pending(self.c)
            finally:
                close_old_connections()
        with patch.dict('os.environ', {'WEBCAKE_TEAM_CONFIG_DIR':str(root)}), patch(
                'crm_domain.webcake_sync.authorize', return_value=self.ctx):
            with ThreadPoolExecutor(max_workers=8) as pool:
                codes = list(pool.map(deliver, jobs))
            self.assertTrue(all(code in (200,202) for code in codes), codes)
            with ThreadPoolExecutor(max_workers=4) as pool:
                list(pool.map(process, range(4)))
            process_pending(self.c)
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 24)
        self.assertEqual(WebcakeWebhookInbox.objects.filter(state='accepted', receive_count=2).count(), 24)
        self.assertEqual(Order.objects.count(), 24)
        self.assertEqual(sum(WebcakeReportOrder.objects.values_list('amount',flat=True)), 20776)
        self.assertEqual(set(WebcakeReportOrder.objects.values_list('currency',flat=True)), {'PHP'})
        self.assertEqual({str(d) for d in WebcakeReportOrder.objects.values_list('date',flat=True)}, {'2026-11-07'})

    def test_locked_account_cannot_publish(self):
        self.enable_team()
        self.ctx['employees'][0]['webcake_eligible'] = False
        self.send(); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'permission_denied')
        self.assertFalse(Order.objects.exists())
