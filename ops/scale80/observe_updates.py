"""Observe one synthetic employee's committed sales becoming visible over native HTTP."""
import os,sys,json,time,urllib.request
from pathlib import Path
sys.path.insert(0,'/app');os.environ.setdefault('DJANGO_SETTINGS_MODULE','crm_config.settings')
import django
django.setup()
from django.conf import settings
from django.db.models import Sum,Max,Count
from django.db import close_old_connections
from django.utils import timezone
from crm_domain.models import WebcakeReportOrder
assert settings.DATABASES['default']['NAME']=='qa_crm'
m=json.loads(Path('/qa/manifest.json').read_text());s=json.loads(Path('/qa/sessions.json').read_text())[0]
scope=f'team={s["team"]}&employee={s["employee"]}&from={m["day"]}&to={m["day"]}'
rows=[];last=None;started=time.monotonic()
def get(path):
 with urllib.request.urlopen(urllib.request.Request('http://crm:8000/api/v1/crm/'+path,headers={'Cookie':s['cookie']}),timeout=25) as r:return json.load(r)
while time.monotonic()-started<240 and not Path('/qa/stop').exists():
 close_old_connections()
 committed=WebcakeReportOrder.objects.filter(binding__employee_uuid=s['employee'],state='accepted',date=m['day']).aggregate(value=Sum('amount'),count=Count('pk'),at=Max('updated_at'))
 try:
  at=time.monotonic();version=get('reports/webcake-version/?'+scope)['version'];poll_ms=round((time.monotonic()-at)*1000)
  if version!=last:
   last=version;at=time.monotonic();data=get('reports/?report_source=facebook_sheet&'+scope)
   person=next((p for p in data['groups']['employee_uuid'] if p['employee_uuid']==s['employee']),{})
   rows.append({'committed_count':committed['count'],'committed_value':str(committed['value']), 'visible_count':person.get('count'),'visible_value':person.get('value'),'poll_ms':poll_ms,'report_ms':round((time.monotonic()-at)*1000),'committed_to_read_seconds':round((timezone.now()-committed['at']).total_seconds(),3) if committed['at'] else None})
 except Exception as exc:rows.append({'error':type(exc).__name__})
 Path('/qa/update-observations.json').write_text(json.dumps(rows));time.sleep(2)
print(json.dumps(rows),flush=True)
