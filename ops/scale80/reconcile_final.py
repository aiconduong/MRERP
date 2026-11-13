"""Read-only reconciliation of synthetic publications, HTTP totals and source inbox."""
import sys,json,time,urllib.request
from pathlib import Path
from decimal import Decimal
sys.argv=['runtime','control'];exec(Path('/load/runtime.py').read_text())
from django.db.models import Count,Sum
from crm_domain.models import CampaignDay,CampaignCollection,CampaignCollectionItem,WebcakeWebhookInbox,WebcakeReportOrder
teams=[t['uuid'] for t in manifest['teams']];people={p['uuid']:p for p in manifest['people']}
sessions=json.loads(Path('/qa/sessions.json').read_text());leaders={s['team']:s for s in sessions if s['leader']}
batches=CampaignCollection.objects.filter(connection__team_uuid__in=teams,telemetry__known_only=True)
finished={b.telemetry['employee'] for b in batches.filter(status='complete')}
expected_sales={str(r['binding__employee_uuid']):r for r in WebcakeReportOrder.objects.filter(binding__team_uuid__in=teams,state='accepted',date=manifest['day']).values('binding__employee_uuid').annotate(value=Sum('amount'),count=Count('pk'))}
observed={};http=[];ledgers=[]
for t in teams:
 s=leaders[t];at=time.monotonic()
 url=f'http://crm:8000/api/v1/crm/reports/?report_source=facebook_sheet&team={t}&from={manifest["day"]}&to={manifest["day"]}'
 try:
  with urllib.request.urlopen(urllib.request.Request(url,headers={'Cookie':s['cookie']}),timeout=60) as r:data=json.load(r);status=r.status
  observed.update({p['employee_uuid']:{k:p.get(k) for k in ['ad_cost','value','count']} for p in data['groups']['employee_uuid']})
 except Exception as exc:status=type(exc).__name__
 http.append({'status':status,'seconds':round(time.monotonic()-at,3)})
 ledger_url=f'http://crm:8000/api/v1/crm/campaigns/cost-details/?team={t}&from={manifest["day"]}&to={manifest["day"]}'
 try:
  with urllib.request.urlopen(urllib.request.Request(ledger_url,headers={'Cookie':s['cookie']}),timeout=60) as r:ledger=json.load(r)
  ledgers.append({'team':t,'totals':ledger.get('totals'),'coverage':ledger.get('coverage')})
 except Exception as exc:ledgers.append({'team':t,'error':type(exc).__name__})
cost_mismatch=[];sales_mismatch=[]
for eid,p in people.items():
 actual=observed.get(eid,{});sale=expected_sales.get(eid,{'value':0,'count':0})
 if eid in finished and Decimal(str(actual.get('ad_cost') or 0))!=Decimal('6300000'):cost_mismatch.append(p['code'])
 if Decimal(str(actual.get('value') or 0))!=Decimal(sale['value'] or 0) or int(actual.get('count') or 0)!=sale['count']:sales_mismatch.append(p['code'])
inbox=WebcakeWebhookInbox.objects.filter(team_uuid__in=teams)
initial=CampaignDay.objects.filter(team_uuid__in=teams,basis='initial')
result={'completed_people':len(finished),'pending_people':len(people)-len(finished),'cost_mismatch_completed':cost_mismatch,'sales_mismatch':sales_mismatch,'http':http,'reported_cpqc':str(sum((Decimal(str(p.get('ad_cost') or 0)) for p in observed.values()),Decimal(0))),'reported_sales':str(sum((Decimal(str(p.get('value') or 0)) for p in observed.values()),Decimal(0))),'inbox':list(inbox.values('state','reason').annotate(count=Count('pk'),deliveries=Sum('receive_count'))),'ledger':list(WebcakeReportOrder.objects.filter(binding__team_uuid__in=teams).values('state','currency').annotate(count=Count('pk'),value=Sum('amount'))),'unchanged_initial_rows':initial.count(),'initial_changed_spend':initial.exclude(spend=Decimal('1.00')).count(),'reconciliation_mismatches':CampaignCollectionItem.objects.filter(collection__in=batches,evidence__has_key='difference').exclude(evidence__difference='0').count(),'source_fetches':sum(int(v) for v in redis.hgetall('qa:account_fetches').values()),'distinct_sources':redis.hlen('qa:account_fetches'),'source_overlaps':int(redis.get('qa:overlapping_fetches') or 0)}
result['cost_ledgers']=ledgers
result['cost_ledger_mismatches'] = [row['team'] for row in ledgers
    if Decimal(str((row.get('totals') or {}).get('cpqc') or 0)) != Decimal('63000000')]
sent=json.loads(Path('/qa/webcake-sent.json').read_text());base=sent['base'];offset=base*10000
received={int(v)-offset for v in inbox.filter(display_id__startswith=str(base)).values_list('display_id',flat=True) if int(v)//10000==base}
failed=set()
if Path('/qa/feed-errors.ndjson').exists():
 for line in Path('/qa/feed-errors.ndjson').read_text().splitlines():
  v=json.loads(line)['id']
  if int(v)//10000==base:failed.add(int(v)-offset)
last=max(received|failed,default=0)
result['main_feed']={'attempted_through':last,'durable_unique':len(received),'missing_ids':sorted(set(range(1,last+1))-received),'acknowledged':sent['accepted'],'duplicate_acks':sent['duplicates_sent'],'transport_errors':sent['errors']}
Path('/qa/final-reconciliation.json').write_text(json.dumps(result,default=str,indent=2));print(json.dumps(result,default=str),flush=True)
