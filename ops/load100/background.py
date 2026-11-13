import json,time
from uuid import uuid4
from pathlib import Path
from unittest.mock import patch
from django.conf import settings
from django.db import close_old_connections
assert settings.DATABASES['default']['NAME']=='qa_crm'
from crm_domain.test_campaigns import CampaignTests
from crm_domain.test_webcake_webhook import WebhookTests
from crm_domain.campaigns import collect_campaigns
from crm_domain.models import WebcakeReportOrder

fb=CampaignTests(); fb.setUp()
web=WebhookTests(); web.setUp()
stats={'facebook_jobs':0,'campaign_rows':0,'webcake_sent':0,'webcake_processed':0,'errors':[]}
phone_base=uuid4().int % 90000000
Path('/tmp/qa-blacklist.json').write_text('{"version":1,"entries":[]}')
while not Path('/qa/stop').exists():
    close_old_connections()
    try:
        job=fb.job()
        def pages(path,params):
            time.sleep(.1)
            if path.endswith('/campaigns'):
                return iter([{'id':str(n+1),'name':f'NV001 - VIT - QA {n}','status':'ACTIVE'} for n in range(200)])
            return iter([{'account_id':'123','campaign_id':str(n+1),'campaign_name':f'NV001 - VIT - QA {n}',
                'date_start':str(job.date_from),'date_stop':str(job.date_to),'spend':'12.34','website_leads':'2','account_currency':'USD'} for n in range(200)])
        with patch('crm_domain.campaigns.MetaClient') as client:
            client.return_value.get.return_value={'id':'act_123','name':'QA','currency':'USD','timezone_name':'Asia/Shanghai'}
            client.return_value.pages.side_effect=pages
            collect_campaigns(str(job.pk))
        job.refresh_from_db()
        if job.status!='ready': raise RuntimeError('facebook_'+job.status+'_'+job.error_code)
        response=fb.publish(job)
        if response.status_code!=200: raise RuntimeError('facebook_publish_'+str(response.status_code))
        stats['facebook_jobs']+=1;stats['campaign_rows']+=200
        for _ in range(3):
            n=stats['webcake_sent']+1
            response=web.send(display_id=900000+n,phone_number=f'09{(phone_base+n)%100000000:08d}')
            if response.status_code not in (200,202): raise RuntimeError('webcake_'+str(response.status_code))
            stats['webcake_sent']+=1
        web.process()
        stats['webcake_processed']=WebcakeReportOrder.objects.filter(binding__page_id=web.c['report_webhook']['report_binding']['page_id']).count()
    except Exception as error:
        stats['errors'].append(type(error).__name__+':'+str(error)[:120])
    Path('/qa/background.json').write_text(json.dumps(stats))
    time.sleep(3)
