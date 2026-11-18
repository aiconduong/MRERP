import copy
import tempfile
from datetime import datetime
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase, override_settings
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import Workbook
from rest_framework.test import APIClient
from rest_framework.exceptions import ValidationError, PermissionDenied
from .company_orders import preview_company, commit_company
from .models import Order, CompanyOrderSource, WriteLock, CampaignRecognition
from .services import Conflict
from .tests import context


def source_row(time=1, phone='63900000001', product='Sách QA', code='NV001', draft=False):
    return [datetime(2026,10,1,0,time), 'Khách giả',phone,'Địa chỉ giả','Tỉnh','Quận','Phường',63,
            'Combo 2 sách = 1299 PHP',product,code,phone,'https://example.test/book?utm_medium=paid','127.0.0.1',
            'campaign','123','paid','ad','456',' Draft FORM ' if draft else None]


def upload(rows):
    w=Workbook();s=w.active
    for row in rows:s.append(row)
    b=BytesIO();w.save(b)
    return SimpleUploadedFile('qa-company.xlsx',b.getvalue())


class CompanyOrderTests(TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.setting=override_settings(MEDIA_ROOT=Path(self.tmp.name));self.setting.enable()
        self.addCleanup(self.tmp.cleanup);self.addCleanup(self.setting.disable)
        self.ctx=context();WriteLock.objects.get_or_create(pk=1)
        self.client=APIClient()
        self.mock=patch('crm_domain.identity.fetch_context',side_effect=lambda r:self.ctx);self.mock.start();self.addCleanup(self.mock.stop)

    def preview(self,rows,**kw):
        return preview_company(upload(rows),kw.get('zone','Asia/Ho_Chi_Minh'),kw.get('mapping',{}),self.ctx)

    def commit(self,p):return commit_company(p['uuid'],p['version'],self.ctx)

    def waiting(self,rows):
        """Rows imported before 18/11/2026, when every duplicate waited for review."""
        from .models import ImportBatch
        p=self.preview(rows);b=ImportBatch.objects.get(pk=p['uuid'])
        b.rows=[{**r,'state':'pending'} for r in b.rows];b.save()
        with patch('crm_domain.company_orders.classify',lambda rows,ctx:[dict(r) for r in rows]):self.commit(p)

    def test_headerless_draft_unknown_money_and_retry(self):
        p=self.preview([source_row(),source_row(2,draft=True)])
        self.assertEqual(p['counts'],{'ready':1,'excluded':1})
        r=self.commit(p);self.assertEqual(r['result']['created'],1)
        self.commit(p);self.assertEqual(Order.objects.count(),1)
        o=Order.objects.get();self.assertIsNone(o.value);self.assertIsNone(o.lines.get().quantity)
        self.assertEqual(o.delivery,'Chưa có dữ liệu giao hàng')
        self.assertIsNone(o.lines.get().unit_price);self.assertEqual(o.payment,'Chưa xác định')
        q=self.preview([source_row(),source_row(2,draft=True)])
        self.assertEqual(q['counts'],{'existing':1,'excluded':1});self.commit(q)
        self.assertEqual(Order.objects.count(),1)

    def test_duplicate_group_keeps_only_the_first_order(self):
        # Same phone + product + day: the earliest order is recorded, the later one is dropped at import.
        p=self.preview([source_row(2),source_row(1)])
        self.assertEqual(p['counts'],{'ready':1,'excluded':1})
        later=next(r for r in p['rows'] if r['state']=='excluded')
        self.assertEqual(later['row_number'],1)
        self.assertIn('chỉ nhận đơn đầu tiên',later['excluded_reason'])
        self.assertEqual(self.commit(p)['result']['created'],1)
        self.assertEqual(Order.objects.count(),1)
        self.assertEqual(CompanyOrderSource.objects.get().row_number,2)
        self.assertEqual(self.client.get('/api/v1/crm/company-orders/review/').json()['count'],0)
        # A later file with the same customer and product that day is dropped too.
        q=self.preview([source_row(5)])
        self.assertEqual(q['counts'],{'excluded':1});self.commit(q)
        self.assertEqual(Order.objects.count(),1)

    def test_rows_already_waiting_are_resolved_once_by_command(self):
        from io import StringIO
        from django.core.management import call_command
        self.waiting([source_row(3),source_row(1),source_row(2,product='Sách khác')])
        self.assertEqual(CompanyOrderSource.objects.filter(state='pending').count(),3)
        out=StringIO();call_command('auto_resolve_company_orders','--dry-run',stdout=out)
        self.assertIn('accepted=2 excluded=1',out.getvalue())
        self.assertEqual(CompanyOrderSource.objects.filter(state='pending').count(),3)
        call_command('auto_resolve_company_orders',stdout=StringIO())
        first=CompanyOrderSource.objects.get(row_number=2)
        self.assertEqual((first.state,CompanyOrderSource.objects.get(row_number=1).state),('accepted','excluded'))
        self.assertEqual(CompanyOrderSource.objects.get(row_number=3).state,'accepted')
        self.assertEqual(Order.objects.count(),2)
        out=StringIO();call_command('auto_resolve_company_orders',stdout=out)
        self.assertIn('groups=0',out.getvalue())

    def test_manual_review_still_works_for_waiting_rows(self):
        self.waiting([source_row(),source_row(2)])
        result=self.client.get('/api/v1/crm/company-orders/review/').json()
        self.assertEqual(result['count'],2)
        a,b=result['results']
        url=f"/api/v1/crm/company-orders/review/{a['uuid']}/"
        self.assertEqual(self.client.post(url,{'version':1,'action':'keep','reason':'Khách mua riêng'},format='json').status_code,200)
        self.assertEqual(self.client.post(url,{'version':1,'action':'keep','reason':'Lặp'},format='json').status_code,409)
        self.assertEqual(self.client.post(f"/api/v1/crm/company-orders/review/{b['uuid']}/",{'version':1,'action':'exclude','reason':'Trùng'},format='json').status_code,200)
        self.assertEqual(Order.objects.count(),1)
        self.assertEqual(self.client.get('/api/v1/crm/orders/').json()['count'],1)

    def test_overlap_and_stale_preview(self):
        p=self.preview([source_row()]);q=self.preview([source_row(2)])
        self.commit(p)
        with self.assertRaises(Conflict):self.commit(q)
        q=self.preview([source_row(),source_row(2)])
        self.assertEqual(q['counts'],{'existing':1,'excluded':1});self.commit(q)
        self.assertEqual(Order.objects.count(),1)

    def test_different_day_or_product_is_not_duplicate(self):
        a=source_row(2);a[0]=datetime(2026,10,2,0,2)
        p=self.preview([source_row(),a,source_row(3,product='Sách khác')])
        self.assertEqual(p['counts'],{'ready':3})

    def test_mapping_source_alias_and_explicit_mapping(self):
        e=self.ctx['employees'][0]
        CampaignRecognition.objects.create(account_id='a',campaign_id='b',history=[{'employee_code':'LINHTX','employee_uuid':e['uuid'],'team_uuid':e['team_uuid']}])
        p=self.preview([source_row(code='LINHTX')]);self.assertFalse(p['errors'])
        q=self.preview([source_row(code='UNKNOWN')]);self.assertTrue(q['errors'])
        with self.assertRaises(ValidationError):self.commit(q)
        q=self.preview([source_row(code='UNKNOWN')],mapping={'UNKNOWN':e['uuid']});self.assertFalse(q['errors'])

    def test_scope_and_identity_revalidation(self):
        p=self.preview([source_row()]);self.ctx['employees'][0]['team_uuid']=self.ctx['teams'][1]['uuid']
        with self.assertRaises(Conflict):self.commit(p)

    def test_invalid_rows_prevent_partial_write(self):
        p=self.preview([source_row(),source_row(2,phone='')]);self.assertTrue(p['errors'])
        with self.assertRaises(ValidationError):self.commit(p)
        self.assertEqual(Order.objects.count(),0)

    def test_formulas_size_and_zone(self):
        r=source_row();r[20:]=['=1+1']
        with self.assertRaises(ValidationError):self.preview([r])
        with self.assertRaises(ValidationError):self.preview([source_row()],zone='Invalid/Zone')
        p=self.preview([source_row()],zone='Asia/Manila');self.assertTrue(p['rows'][0]['placed_at'].endswith('+08:00'))

    def test_api_upload_and_redaction(self):
        r=self.client.post('/api/v1/crm/imports/',{'kind':'company_orders','file':upload([source_row()]),'mapping':'{}'},format='multipart')
        self.assertEqual(r.status_code,201,r.data);p=r.json();self.commit(p)
        self.ctx['role']='ads'
        o=self.client.get('/api/v1/crm/orders/').json()['results'][0]
        self.assertNotIn('customer_phone',o);self.assertNotIn('raw',o);self.assertNotIn('company_source',o)
        self.assertIsNone(o['lines'][0]['unit_price'])
        self.assertEqual(self.client.get('/api/v1/crm/company-orders/review/').status_code,403)
        self.assertEqual(self.client.get(f"/api/v1/crm/imports/{p['uuid']}/").status_code,403)

    def test_leader_outside_team(self):
        p=self.preview([source_row(),source_row(2)]);self.commit(p)
        self.ctx['role']='leader';self.ctx['teams']=self.ctx['teams'][1:];self.ctx['employees']=[]
        self.assertEqual(self.client.get('/api/v1/crm/company-orders/review/').json()['count'],0)
        x=CompanyOrderSource.objects.first()
        self.assertEqual(self.client.post(f'/api/v1/crm/company-orders/review/{x.pk}/',{'action':'keep','version':1,'reason':'x'},format='json').status_code,404)

    def test_totals_filters_and_null_report(self):
        self.commit(self.preview([source_row(),source_row(2,phone='63900000002')]))
        r=self.client.get('/api/v1/crm/orders/?page_size=1').json()
        self.assertEqual(r['count'],2);self.assertEqual(len(r['results']),1);self.assertEqual(r['groups']['employee'][0]['count'],2)
        self.assertEqual(self.client.get('/api/v1/crm/orders/?product=No').json()['count'],0)
        r=self.client.get('/api/v1/crm/reports/').json()
        self.assertEqual(r['metrics']['count'],2);self.assertIsNone(r['metrics']['value'])
        self.assertIsNone(r['groups']['employee_uuid'][0]['value'])
        self.assertIsNone(r['groups']['employee_date'][0]['value'])

    def test_correct_delivery_default_preserves_edited_orders(self):
        from importlib import import_module
        from django.apps import apps
        from .models import Audit
        self.commit(self.preview([source_row(), source_row(3, phone='63900000002')]))
        untouched, edited = list(Order.objects.order_by('code'))
        Order.objects.filter(pk=untouched.pk).update(delivery='Chưa giao')
        Order.objects.filter(pk=edited.pk).update(delivery='Đang giao',version=2)
        correct = import_module('crm_domain.migrations.0017_company_order_unknown_delivery').correct_default
        correct(apps,None)
        correct(apps,None)
        untouched.refresh_from_db(); edited.refresh_from_db()
        self.assertEqual(untouched.delivery,'Chưa có dữ liệu giao hàng')
        self.assertEqual(untouched.version,2)
        self.assertEqual(edited.delivery,'Đang giao')
        self.assertEqual(Audit.objects.filter(action='company_order.correct_default').count(),1)

    def test_customer_search_respects_role_and_team(self):
        self.commit(self.preview([source_row()]))
        for role in ('ceo','accountant','leader'):
            self.ctx['role']=role
            for term in ('Khách giả','63900000001'):
                response=self.client.get('/api/v1/crm/orders/',{'search':term})
                self.assertEqual(response.status_code,200)
                self.assertEqual(response.json()['count'],1)
        self.ctx['role']='ads'
        self.assertEqual(self.client.get('/api/v1/crm/orders/',{'search':'63900000001'}).json()['count'],0)
        self.assertNotIn('customer_phone',self.client.get('/api/v1/crm/orders/').json()['results'][0])
        self.ctx['role']='leader';self.ctx['teams']=[]
        self.assertEqual(self.client.get('/api/v1/crm/orders/',{'search':'Khách giả'}).json()['count'],0)

    def test_review_group_ids_only_cover_visible_sources(self):
        self.waiting([source_row(),source_row(2)])
        rows=self.client.get('/api/v1/crm/company-orders/review/').json()['results']
        self.assertEqual(rows[0]['duplicate_group'],rows[1]['duplicate_group'])
        self.assertEqual(rows[0]['matches'][0]['uuid'],rows[1]['uuid'])
        self.ctx['role']='ads'
        self.assertEqual(self.client.get('/api/v1/crm/company-orders/review/').status_code,403)

    def test_marketing_summary_links_and_redaction(self):
        from .order_marketing import marketing_summary
        r=source_row();r[12]='https://example.test/book?utm_campaign=Campaign+QA&phone=123&fbclid=tracking'
        self.commit(self.preview([r]))
        self.ctx['role']='ads'
        result=self.client.get('/api/v1/crm/orders/').json()['results'][0]
        self.assertEqual(result['marketing'],{'campaign_name':'Campaign QA','landing_url':'https://example.test/book'})
        self.assertNotIn('customer_name',result)
        self.assertNotIn('company_import',result)
        self.assertNotIn('raw',result)
        for url in ('javascript:alert(1)','https://user:pass@example.test/book','not a link'):
            self.assertEqual(marketing_summary({'landing_url':url}),{'campaign_name':None,'landing_url':None})
        self.assertIsNone(marketing_summary({'landing_url':'https://example.test/?utm_campaign=A&utm_campaign=B'})['campaign_name'])
        self.assertIsNone(marketing_summary({'landing_url':'https://example.test/book'})['campaign_name'])
