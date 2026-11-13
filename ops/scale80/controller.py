"""Drive scheduled publication then 80 simultaneous employee Reload requests."""
import sys,os,json,time,concurrent.futures,urllib.request,urllib.error
from pathlib import Path
sys.argv=['runtime','control'];exec(Path('/load/runtime.py').read_text(encoding='utf-8-sig'))
from datetime import timedelta, datetime
from decimal import Decimal
from django.utils import timezone
from crm_domain.models import CampaignSchedule,CampaignCollection,CampaignReset,WebcakeReportOrder,WebcakeWebhookInbox
from crm_domain.campaign_schedule import run_schedules
sessions=json.loads(Path('/qa/sessions.json').read_text());leaders={s['team']:s for s in sessions if s['leader']}
def report(team):
 # Reconcile through the actual report calculation without occupying the HTTP
 # request queue. Native HTTP values are checked separately after the load drains.
 from crm_domain.cpqc import report_cpqc
 from django.http import QueryDict
 s=leaders[team];ctx=context(s['employee'],team)
 return report_cpqc(QueryDict(f'team={team}&from={manifest["day"]}&to={manifest["day"]}'),ctx)
def snapshot():
 totals={}
 for team in manifest['teams']:
  result=report(team['uuid'])
  for row in result['groups']['employee_uuid']:totals[row['employee_uuid']]={k:row.get(k) for k in ['ad_cost','value','count']}
 return totals
def wait_phase(label):
 while not Path('/qa/stop').exists():
  if Path('/qa/load-phase').exists() and Path('/qa/load-phase').read_text()==label:return True
  time.sleep(1)
 return False
results=[]
for count,label in [(50,'50ads'),(80,'80reload')]:
 if not wait_phase(label):break
 checkpoint=Path('/qa/phase-'+label+'.json');resuming=checkpoint.exists()
 started_wall=datetime.fromisoformat(json.loads(checkpoint.read_text())['started']) if resuming else timezone.now()
 started=time.monotonic()-(timezone.now()-started_wall).total_seconds();spend='1.10' if count==50 else '1.20'
 if not resuming:
  checkpoint.write_text(json.dumps({'started':started_wall.isoformat()}))
  Path('/qa/source.next').write_text(json.dumps({'version':count,'active_count':count,'spend':spend}));Path('/qa/source.next').replace('/qa/source.json')
  redis.delete('qa:account_fetches','qa:overlapping_fetches')
 expected=8 if count==50 else 80
 if count==50 and not resuming:
  CampaignSchedule.objects.filter(connection__team_uuid__in=[t['uuid'] for t in manifest['teams']]).update(enabled=True,next_run_at=timezone.now(),state='waiting')
  run_schedules.delay()
  expected=8
 elif count==80 and not resuming:
  CampaignSchedule.objects.filter(connection__team_uuid__in=[t['uuid'] for t in manifest['teams']]).update(enabled=False)
  # HR position changes for the stress scenario are applied by the ERP QA helper.
  Path('/qa/need-80-ads').write_text('ready')
  while not Path('/qa/80-ads-ready').exists() and not Path('/qa/stop').exists():time.sleep(1)
  def reload(p):
   s=leaders[p['team']];body={'team':p['team'],'employee':p['uuid'],'date':manifest['day'],'mode':'known'};at=time.monotonic()
   req=urllib.request.Request('http://crm:8000/api/v1/crm/cpqc/refresh/',data=json.dumps(body).encode(),headers={'Content-Type':'application/json','Cookie':s['cookie'],'X-CSRFToken':s['csrf'],'Origin':'https://qa.invalid'})
   try:
    with urllib.request.urlopen(req,timeout=60) as r:data=json.load(r);return {'status':r.status,'seconds':time.monotonic()-at,'uuid':data.get('uuid'),'expected':data.get('expected')}
   except urllib.error.HTTPError as e:return {'status':e.code,'seconds':time.monotonic()-at}
   except Exception:return {'status':0,'seconds':time.monotonic()-at}
  with concurrent.futures.ThreadPoolExecutor(max_workers=80) as pool:submitted=list(pool.map(reload,manifest['people']))
  Path('/qa/reload-submissions.json').write_text(json.dumps(submitted));expected=80
 last=None;complete=total=failed=0
 while not Path('/qa/stop').exists() and time.monotonic()-started<(840 if count==50 else 1500):
  batches=CampaignCollection.objects.filter(connection__team_uuid__in=[t['uuid'] for t in manifest['teams']],created_at__gte=started_wall)
  if count==80:batches=batches.filter(telemetry__known_only=True)
  complete=batches.filter(status='complete').count();total=batches.count();failed=batches.filter(status='blocked').count()
  state=(complete,total,failed)
  if state!=last:print(json.dumps({'phase':label,'complete':complete,'collections':total,'blocked':failed,'elapsed':round(time.monotonic()-started,1)}),flush=True);last=state
  Path('/qa/sync-progress.json').write_text(json.dumps({'phase':label,'complete':complete,'collections':total,'blocked':failed,'elapsed':round(time.monotonic()-started,1)}))
  if complete>=expected or failed:break
  time.sleep(2)
 CampaignSchedule.objects.filter(connection__team_uuid__in=[t['uuid'] for t in manifest['teams']]).update(enabled=False)
 actual=snapshot();expected_money=str(Decimal(spend)*200*26250)
 valid=[p for p in manifest['people'] if count==80 or p['ads']]
 mismatches=[p['code'] for p in valid if Decimal(str(actual.get(p['uuid'],{}).get('ad_cost') or 0))!=Decimal(expected_money)]
 result={'phase':label,'expected_people':count,'published_collections':complete,'collections':total,'blocked':failed,'elapsed_seconds':round(time.monotonic()-started,2),'expected_person_cpqc':expected_money,'money_mismatches':mismatches,'source_fetches':{k.decode():int(v) for k,v in redis.hgetall('qa:account_fetches').items()},'source_overlaps':int(redis.get('qa:overlapping_fetches') or 0),'people':actual}
 results.append(result);Path('/qa/sync-results.json').write_text(json.dumps(results,default=str,indent=2));print(json.dumps({k:v for k,v in result.items() if k not in ['source_fetches','people']}),flush=True)
print('Controller finished',flush=True)
