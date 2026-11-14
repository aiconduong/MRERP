from datetime import datetime, timezone as tz
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase, SimpleTestCase
from rest_framework.test import APIClient
from rest_framework.exceptions import PermissionDenied
from .history_access import window, validate, visible
from .models import Order, WebcakeWebhookInbox
from .tests import context


class CalendarTests(SimpleTestCase):
    def test_calendar_rollover_leap_and_vietnam_boundary(self):
        cases = [('2026-11-14T00:00:00+00:00','2026-09-01','2026-11-30'),
                 ('2026-12-31T17:00:00+00:00','2026-11-01','2027-01-31'),
                 ('2028-02-01T00:00:00+00:00','2027-12-01','2028-02-29'),
                 ('2026-11-30T16:59:59+00:00','2026-09-01','2026-11-30')]
        for now, start, end in cases:
            with self.subTest(now=now), patch('crm_domain.history_access.timezone.now',return_value=datetime.fromisoformat(now)):
                self.assertEqual((window({'role':'leader'})['min'],window({'role':'leader'})['max']),(start,end))
                validate({'role':'ads'},{'from':start,'to':end})
                with self.assertRaises(PermissionDenied):validate({'role':'leader'},{'month':'2020-01'})
    def test_exemptions_do_not_require_team_name(self):
        for ctx in ({'role':'ceo'}, {'role':'accountant','company_scope':False}, {'role':'leader','company_scope':True}, {'role':'viewer','company_scope':True}):
            self.assertIsNone(window(ctx)['min'])
        self.assertIsNotNone(window({'role':'leader','display_name':'Backoffice'})['min'])


class HistoryApiTests(TestCase):
    def setUp(self):
        self.clock=patch('crm_domain.history_access.timezone.now',return_value=datetime(2026,11,14,tzinfo=tz.utc));self.clock.start();self.addCleanup(self.clock.stop)
        self.ctx=context('leader');self.ctx.update(scope_version=2,team_read_access=True,can_read_contacts=True)
        self.client=APIClient()
        p=patch('crm_domain.identity.fetch_context',side_effect=lambda r:self.ctx);p.start();self.addCleanup(p.stop)
        self.rows=[]
        for day in ('2026-08-31','2026-09-01','2026-11-30','2026-12-01'):
            self.rows.append(Order.objects.create(code=day,date=day,team_uuid=self.ctx['team_uuid'],employee_uuid=self.ctx['employee_uuid'],customer_name='Synthetic customer',customer_phone='0900000000',value='100'))
    def test_list_detail_export_and_badges_are_scoped_without_dates(self):
        for role in ('leader','ads','viewer'):
            self.ctx['role']=role
            response=self.client.get('/api/v1/crm/orders/')
            self.assertEqual(response.status_code,200,response.data)
            self.assertEqual(response.data['count'],2)
            self.assertEqual(self.client.get(f'/api/v1/crm/orders/{self.rows[0].pk}/').status_code,404)
            self.assertEqual(self.client.get(f'/api/v1/crm/orders/{self.rows[1].pk}/').status_code,200)
            for path in ('orders/','reports/','reports/products/','reports/products/sources/','reports/revenue-trace/','cpqc/trace/','campaigns/report/','campaigns/cost-details/','exports/orders/'):
                self.assertEqual(self.client.get('/api/v1/crm/'+path,{'from':'2026-08-01','to':'2026-08-31'}).status_code,403,path)
    def test_privileged_history_keeps_team_scope(self):
        outside=Order.objects.create(code='outside',date='2026-08-01',team_uuid=uuid4(),value='100')
        for role,company in [('ceo',True),('leader',True),('accountant',False),('viewer',True)]:
            self.ctx.update(role=role,company_scope=company)
            response=self.client.get('/api/v1/crm/orders/')
            self.assertEqual(response.data['count'],4)
            self.assertEqual(self.client.get(f'/api/v1/crm/orders/{outside.pk}/').status_code,404)
        self.ctx.update(role='leader',company_scope=False,teams=[])
        self.assertEqual(self.client.get('/api/v1/crm/orders/').data['count'],0)
    def test_context_and_reading_do_not_change_source(self):
        before=list(Order.objects.values())
        response=self.client.get('/api/v1/crm/context/')
        self.assertEqual(response.data['history_window']['min'],'2026-09-01')
        self.client.get('/api/v1/crm/orders/')
        self.assertEqual(before,list(Order.objects.values()))
    def test_review_business_date_sort_before_pagination(self):
        from .webcake_review_groups import group_key
        for i in range(22):
            row=WebcakeWebhookInbox.objects.create(organization_id='qa',page_id=uuid4(),display_id=str(i),payload_hash=str(i),
                config_hash='qa',last_received_at=datetime(2026,11,1,tzinfo=tz.utc),payload={'inserted_at':f'2026-11-{i+1:02}T08:00:00+07:00'},team_uuid=self.ctx['team_uuid'],
                employee_uuid=self.ctx['employee_uuid'],source_day=f'2026-11-{i+1:02}',state='pending',reason='ads_mismatch',
                attribution={'flags':['ads_mismatch']})
            self.assertTrue(group_key(row))
        first=self.client.get('/api/v1/crm/webcake/review/groups/')
        self.assertEqual(first.status_code,200,first.data)
        self.assertEqual([r['date'] for r in first.data['results']],[f'2026-11-{i:02}' for i in range(22,2,-1)])
        self.assertEqual(first.data['day_totals']['2026-11-22'],{'groups':1,'orders':1})
        second=self.client.get('/api/v1/crm/webcake/review/groups/',{'page':2})
        self.assertEqual([r['date'] for r in second.data['results']],['2026-11-02','2026-11-01'])

    def test_performance_uuid_cannot_bypass_month_window(self):
        from .models import PerformanceSummary
        row=PerformanceSummary.objects.create(code='historical-qa', date='2026-08-01', employee_code='QA', team_uuid=self.ctx['team_uuid'],employee_uuid=self.ctx['employee_uuid'])
        self.assertEqual(self.client.get(f'/api/v1/crm/performance/{row.pk}/').status_code,404)
