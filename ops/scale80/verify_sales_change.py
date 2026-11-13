"""Verify conflicting source price is held, with one order and no silent revaluation."""
import os,sys,json,time,urllib.request
from pathlib import Path
from datetime import datetime,timezone as tz
sys.path.insert(0,'/app');os.environ.setdefault('DJANGO_SETTINGS_MODULE','crm_config.settings')
import django
django.setup()
from django.conf import settings
from crm_domain.models import WebcakeWebhookInbox,WebcakeReportOrder
assert settings.DATABASES['default']['NAME']=='qa_crm'
m=json.loads(Path('/qa/manifest.json').read_text());p=m['people'][0];c=json.loads(Path('/qa/webcake.json').read_text())
body={'display_id':str(int(time.time())*100000), 'inserted_at':datetime.now(tz.utc).isoformat(),'location':f'https://example.com/preview/{p["page"]}/','full_name':'Synthetic correction QA','phone_number':'09'+str(int(time.time()))[-8:],'status':0,'total_price':10000,'shipping_fee':0}
results=[]
for amount in [10000,25000,25000]:
 body['total_price']=amount;started=time.monotonic();status=None
 try:
  req=urllib.request.Request('http://crm:8000/api/v1/crm/webcake-test/receive/',data=json.dumps(body).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+c['token']})
  with urllib.request.urlopen(req,timeout=60) as r:status=r.status
 except Exception as e:status=type(e).__name__
 report=None
 while status in (200,202,'TimeoutError') and time.monotonic()-started<90:
  row=WebcakeWebhookInbox.objects.filter(page_id=p['page'],display_id=body['display_id']).first()
  report=WebcakeReportOrder.objects.filter(binding__page_id=p['page'],source__display_id=body['display_id']).first()
  if row and row.reason=='content_conflict':break
  if report and report.amount==amount and row.state=='accepted':break
  time.sleep(1)
 results.append({'status':status,'requested_amount':amount,'reason':row.reason if row else None,'amount':str(report.amount) if report else None,'revision':report.revision if report else None,'order_id':str(report.order_id) if report else None,'seconds':round(time.monotonic()-started,3),'inbox_count':WebcakeWebhookInbox.objects.filter(page_id=p['page'],display_id=body['display_id']).count()})
 Path('/qa/sales-correction.json').write_text(json.dumps(results))
print(json.dumps(results),flush=True)
