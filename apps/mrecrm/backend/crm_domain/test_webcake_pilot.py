from copy import deepcopy
from decimal import Decimal
from uuid import uuid4
from unittest.mock import patch
from django.test import TestCase
from django.utils import timezone
from .test_webcake_sync import WebcakePullTests
from .models import WebcakeTestReceipt, Order, SheetDay, WriteLock, WebcakeSourceOrder
from .webcake_test import normalize


class PullSalesTests(TestCase):
    run_rows = WebcakePullTests.run_rows
    def setUp(self):
        WebcakePullTests.setUp(self)
        self.row.update(display_id=3, page_id=str(uuid4()), status=0, is_draft=False)
        self.c['test_source_ids'] = [self.row['id']]
        self.binding = dict(source_uuid=self.row['id'], display_id='3', page_id=self.row['page_id'],
            location='https://www.webcake.me/preview/' + self.row['page_id'] + '/',
            employee_uuid=str(uuid4()), employee_code='LINHTX', amount='350000', currency='VND')
        self.c['sales_pilot'] = self.binding
        import json
        self.path.write_text(json.dumps(self.c))
        self.auth_mock.return_value = {'role':'ceo', 'teams':[{'uuid':self.c['team_uuid']}],
            'employees':[{'uuid':self.binding['employee_uuid'], 'team_uuid':self.c['team_uuid']}]}
        WriteLock.objects.get_or_create(pk=2)

    # Dedicated tests: parent helper/setup only; parent cases use different scope fixtures.
    def test_pull_sales_retry_and_price_are_isolated(self):
        for _ in range(3):
            self.assertEqual(self.run_rows([([self.row],1)])['state'],'ready')
        row=WebcakeTestReceipt.objects.get()
        self.assertEqual(row.state,'accepted')
        self.assertEqual(row.amount,Decimal('350000'))
        self.assertEqual(row.evidence['pull_count'],3)
        self.assertEqual(WebcakeSourceOrder.objects.get().amount,Decimal('10000'))
        self.assertEqual(Order.objects.count(),0)
        self.assertEqual(SheetDay.objects.count(),0)

    def test_unknown_draft_and_permission_fail_closed(self):
        for status, draft, expected in [(0,True,'excluded'),(999,False,'pending'),(0,None,'pending'),(0,False,'accepted')]:
            source={**self.row,'status':status,'is_draft':draft}
            self.assertEqual(self.run_rows([([source],1)])['state'],'ready')
            self.assertEqual(WebcakeTestReceipt.objects.get().state,expected)
        self.auth_mock.return_value['employees']=[]
        self.assertEqual(self.run_rows([([self.row],1)])['state'],'retry_wait')
        self.assertEqual(WebcakeTestReceipt.objects.count(),1)

    def test_conflict_cannot_create_or_change_accepted_money(self):
        self.run_rows([([self.row],1)])
        self.run_rows([([{**self.row,'full_name':'Different customer'}],1)])
        row=WebcakeTestReceipt.objects.get()
        self.assertEqual(row.reason,'content_conflict')
        self.assertEqual(row.state,'accepted')
        self.assertEqual(row.amount,Decimal('350000'))
        self.assertEqual(WebcakeTestReceipt.objects.count(),1)

    def test_legacy_recovery_requires_pinned_evidence(self):
        from .webcake_sync import normalize as source_normalize
        sid, source=source_normalize(self.row,self.c)
        payload={'display_id':3,'inserted_at':source['source_created_at'].isoformat(),
            'location':self.binding['location'],'status':'0','full_name':self.row['full_name'],
            'phone_number':self.row['phone_number']}
        _,_,day,number,business,fingerprint=normalize(payload,self.binding,check_window=False)
        row=WebcakeTestReceipt.objects.create(page_id=self.binding['page_id'],source_id='3',
            payload_hash='old-evidence',phone_hash='old-phone',employee_uuid=self.binding['employee_uuid'],
            team_uuid=self.c['team_uuid'],date=day,state='pending',amount=350000)
        self.binding['legacy_recovery']={'receipt_uuid':str(row.pk),'payload_hash':row.payload_hash,'business_hash':business}
        import json
        self.path.write_text(json.dumps(self.c))
        self.run_rows([([self.row],1)])
        row.refresh_from_db()
        self.assertEqual(row.state,'accepted')
        self.assertEqual(WebcakeTestReceipt.objects.count(),1)
        self.assertEqual(row.business_hash,business)

    def test_failed_scan_and_wrong_page_do_not_credit(self):
        from .webcake_sync import SyncError
        self.run_rows([([self.row],2),SyncError('upstream_unavailable')])
        self.assertEqual(WebcakeTestReceipt.objects.count(),0)
        self.run_rows([([{**self.row,'page_id':str(uuid4())}],1)])
        self.assertEqual(WebcakeTestReceipt.objects.count(),0)

    def test_wrong_legacy_binding_cannot_credit(self):
        from .webcake_sync import normalize as source_normalize
        from zoneinfo import ZoneInfo
        _, source=source_normalize(self.row,self.c)
        WebcakeTestReceipt.objects.create(page_id=self.binding['page_id'],source_id='3',
            payload_hash='old-evidence',phone_hash='old-phone',employee_uuid=self.binding['employee_uuid'],
            team_uuid=self.c['team_uuid'],date=source['source_created_at'].astimezone(ZoneInfo('Asia/Ho_Chi_Minh')).date(),
            state='pending',amount=350000)
        self.run_rows([([self.row],1)])
        row=WebcakeTestReceipt.objects.get()
        self.assertEqual(row.state,'pending')
        self.assertEqual(row.reason,'content_conflict')

    def test_identical_webhook_after_pull_preserves_source_link_and_sales(self):
        from rest_framework.test import APIClient
        from types import SimpleNamespace
        from .webcake_sync import normalize as source_normalize
        self.run_rows([([self.row],1)])
        original=WebcakeTestReceipt.objects.get()
        _,source=source_normalize(self.row,self.c)
        payload={'display_id':3,'inserted_at':source['source_created_at'].isoformat(),
            'location':self.binding['location'],'status':'0','full_name':self.row['full_name'],
            'phone_number':self.row['phone_number']}
        client=APIClient()
        client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token={**self.binding,'actor_uuid':self.c['actor_uuid'],'team_uuid':self.c['team_uuid']})
        with patch('crm_domain.webcake_test.timezone.now',return_value=source['source_created_at']):
            response=client.post('/api/v1/crm/webcake-test/receive/',payload,format='json')
        self.assertEqual(response.status_code,200,response.data)
        self.assertTrue(response.data['duplicate'])
        original.refresh_from_db()
        self.assertEqual(original.state,'accepted')
        self.assertEqual(original.evidence['pull_source']['source_uuid'],self.row['id'])
        self.assertEqual(WebcakeTestReceipt.objects.count(),1)
