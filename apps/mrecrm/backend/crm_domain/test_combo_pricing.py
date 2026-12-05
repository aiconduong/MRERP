from decimal import Decimal
from importlib import import_module
from django.apps import apps
from .test_company_orders import CompanyOrderTests, source_row
from .combo_price_v1 import extract
from .models import CompanyOrderSource, Order, Audit


class ComboPricingTests(CompanyOrderTests):
    def test_daily_employee_sales_use_all_filtered_orders(self):
        from datetime import datetime
        from uuid import uuid4
        other=str(uuid4())
        self.ctx['employees'].append({'uuid':other,'code':'NV002','name':'Nhân sự hai','team_uuid':self.ctx['team_uuid']})
        a=source_row(phone='111');a[8]='Combo = 799 PHP + 80 PHP Shipping'
        b=source_row(2,phone='222');b[8]='Combo = 1299 PHP, Free shipping'
        c=source_row(3,phone='333');c[0]=datetime(2026,10,2,9);c[8]='Combo = 10 USD'
        d=source_row(4,phone='444',code='NV002');d[8]='Chưa biết giá'
        self.commit(self.preview([a,b,c,d]))
        result=self.client.get('/api/v1/crm/orders/',{'page_size':1}).json()
        daily=result['sales']['employee_day'];self.assertEqual(len(daily),3)
        first=next(g for g in daily if g['date']=='2026-10-01' and g['employee_uuid']==self.ctx['employee_uuid'])
        self.assertEqual(first['count'],2);self.assertEqual(first['currencies'],{'PHP':'1960.200'})
        unknown=next(g for g in daily if g['employee_uuid']==other)
        self.assertEqual(unknown['priced_count'],0)
        filtered=self.client.get('/api/v1/crm/orders/',{'from':'2026-10-02','employee':self.ctx['employee_uuid']}).json()['sales']['employee_day']
        self.assertEqual(len(filtered),1);self.assertEqual(filtered[0]['currencies'],{'USD':'9.000'})

    def test_order_table_context_and_daily_drill_preserve_scope(self):
        row=source_row(); self.commit(self.preview([row]))
        response=self.client.get('/api/v1/crm/orders/',{'from':'2026-10-01','to':'2026-10-01','employee':self.ctx['employee_uuid']}).json()
        self.assertEqual(response['count'],1)
        self.assertEqual(response['sales']['total'][0]['count'],1)
        self.assertEqual(response['results'][0]['order_context']['package'],row[8])
        self.assertTrue(response['results'][0]['order_context']['placed_at'])
        o=Order.objects.get();o.employee_uuid=None;o.save(update_fields=['employee_uuid'])
        unassigned=self.client.get('/api/v1/crm/orders/',{'employee':'unassigned'}).json()
        self.assertEqual(unassigned['count'],1)
        self.assertIsNone(unassigned['sales']['employee_day'][0]['employee_uuid'])
        o.employee_uuid=self.ctx['employee_uuid'];o.save(update_fields=['employee_uuid'])
        self.ctx['role']='ads'
        self.assertEqual(self.client.get('/api/v1/crm/orders/',{'employee':'unassigned'}).json()['count'],0)
        result=self.client.get('/api/v1/crm/orders/').json()['results'][0]
        for key in ('customer_name','customer_phone','customer_address'):
            self.assertNotIn(key,result)
        from uuid import uuid4
        outside=self.client.get('/api/v1/crm/orders/',{'employee':str(uuid4())}).json()
        self.assertEqual(outside['count'],0)
        self.assertEqual(outside['sales']['total'],[])

    def test_extract_cases(self):
        for text, expected in [('Buy 1 = 799 PHP + 80 PHP Shipping COD',('799.00','80.00')),
                               ('Buy COMBO 3 books = 1.299 PHP, Free shipping',('1299.00','0.00')),
                               ('Combo = 1,299 PHP + Free shipping COD',('1299.00','0.00')),
                               ('Combo = 12.50 USD',('12.50',None))]:
            p=extract(text);self.assertEqual((p['amount'],p['shipping']),expected)
        for text in ['799 PHP','Combo = 799','Combo = 799 PHP or 1299 PHP','Combo = 799 PHP + 80 USD Shipping', 'Combo = -100 PHP','Combo = 10 PHP = 20 PHP','Combo = 1,25 PHP']:
            self.assertIsNone(extract(text)['amount'])

    def test_preview_edit_commit_totals_and_order_edit(self):
        p=self.preview([source_row()])
        self.assertEqual(p['rows'][0]['pricing']['amount'],'1299.00')
        url=f"/api/v1/crm/imports/{p['uuid']}/rows/1/price/"
        body={'version':p['version'],'amount':'799','currency':'PHP','shipping':'80','reason':'Giá xác nhận'}
        result=self.client.post(url,body,format='json');self.assertEqual(result.status_code,200)
        self.assertEqual(self.client.post(url,body,format='json').status_code,409)
        p=result.json();self.commit(p)
        o=Order.objects.get();self.assertIsNone(o.value)
        data=self.client.get('/api/v1/crm/orders/').json()
        self.assertEqual(data['sales']['total'][0]['currencies'],{'PHP':'791.100'})
        price=data['results'][0]['pricing'];self.assertEqual(price['source'],'manual')
        edit=f'/api/v1/crm/orders/{o.pk}/price/'
        body.update(version=price['version'],amount='900.00',shipping=None)
        self.assertEqual(self.client.post(edit,body,format='json').status_code,200)
        self.assertEqual(self.client.post(edit,body,format='json').status_code,409)
        self.assertEqual(Audit.objects.filter(action='company_order.price').count(),1)
        self.assertEqual(self.client.post(url,{**body,'version':p['version']+1},format='json').status_code,400)

    def test_pending_missing_and_mixed_currency(self):
        a=source_row();a[8]='Combo = 799 PHP + 80 PHP Shipping COD'
        b=source_row(2);b[8]=a[8]
        c=source_row(3,phone='111');c[8]='Unknown'
        d=source_row(4,phone='222');d[8]='Combo = 10 USD'
        # Rows 1–2 imported before 18/11/2026, when duplicates waited for review.
        from unittest.mock import patch
        from .models import ImportBatch
        prev=self.preview([a,b,c,d]);batch=ImportBatch.objects.get(pk=prev['uuid'])
        batch.rows=[{**r,'state':'pending'} if r['row_number'] in (1,2) else r for r in batch.rows];batch.save()
        with patch('crm_domain.company_orders.classify',lambda rows,ctx:[dict(r) for r in rows]):self.commit(prev)
        data=self.client.get('/api/v1/crm/orders/').json()['sales']['total'][0]
        self.assertEqual(data['count'],2);self.assertEqual(data['priced_count'],0);self.assertEqual(data['currencies'],{'USD':'9.000'})
        s=CompanyOrderSource.objects.filter(state='pending').first()
        edit=self.client.post(f'/api/v1/crm/company-orders/{s.pk}/price/',{'version':s.version,'amount':'799','currency':'PHP','shipping':'80','reason':'Xác nhận hàng chờ'},format='json')
        self.assertEqual(edit.status_code,200)
        s.refresh_from_db()
        self.client.post(f'/api/v1/crm/company-orders/review/{s.pk}/',{'version':s.version,'action':'keep','reason':'Mua riêng'},format='json')
        data=self.client.get('/api/v1/crm/orders/').json()['sales']['total'][0]
        self.assertEqual(data['currencies'],{'PHP':'791.100','USD':'9.000'})
        self.assertEqual(data['count'],3);self.assertEqual(data['priced_count'],1)
        self.assertEqual(self.client.get('/api/v1/crm/orders/',{'from':'2026-10-02'}).json()['sales']['total'],[])

    def test_price_permissions_and_migration_preserves_manual(self):
        self.commit(self.preview([source_row()]))
        o=Order.objects.get();s=o.company_source
        body={'version':s.version,'amount':'50','currency':'PHP','shipping':None,'reason':'Sửa giá'}
        url=f'/api/v1/crm/orders/{o.pk}/price/'
        self.ctx['role']='ads';self.assertEqual(self.client.post(url,body,format='json').status_code,403)
        self.ctx['role']='leader';self.ctx['teams']=[];self.assertEqual(self.client.post(url,body,format='json').status_code,404)
        s.pricing={'source':'manual','amount':'50','currency':'PHP','shipping':None};s.save()
        import_module('crm_domain.migrations.0018_combo_pricing').backfill(apps,None)
        s.refresh_from_db();self.assertEqual(s.pricing['amount'],'50')
