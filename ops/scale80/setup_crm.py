"""Deterministic synthetic shared-account data; restored qa_crm only."""
import json
from pathlib import Path
from uuid import uuid5,NAMESPACE_URL
from decimal import Decimal
from datetime import timedelta
from zoneinfo import ZoneInfo
from django.conf import settings
from django.utils import timezone
from crm_domain.models import CampaignSchedule,CampaignCollection,CampaignReset,CampaignConnection,CampaignAccount,CampaignDay,CampaignCoverage,CpqcPolicy
assert settings.DATABASES['default']['NAME']=='qa_crm'
manifest=json.loads(Path('/qa/manifest.json').read_text());today=timezone.now().astimezone(ZoneInfo('Asia/Ho_Chi_Minh')).date();first=today.replace(day=1)
manifest.update(day=str(today),month=str(today)[:7],first=str(first),accounts=[])
CampaignSchedule.objects.update(enabled=False)
CampaignCollection.objects.exclude(status__in=['complete','cancelled','expired']).update(status='cancelled')
CampaignReset.objects.filter(status__in=['queued','running','ready','held']).update(status='failed',error_code='not_configured')
for t in manifest['teams']:
 conn=CampaignConnection.objects.create(team_uuid=t['uuid'],revision=1,source_revision='a'*64);t['connection']=str(conn.pk)
 people=[p for p in manifest['people'] if p['team']==t['uuid']];rules=[]
 for a in range(10):
  acc=CampaignAccount.objects.create(connection=conn,account_id=f'act_{880000+t["index"]*10+a}',name=f'QA T{t["index"]} Account {a}',currency='USD',timezone='Asia/Ho_Chi_Minh',available=True)
  participants=[p for p in people if (a-p['local'])%10<5]
  manifest['accounts'].append({'uuid':str(acc.pk),'id':acc.account_id,'team':t['uuid'],'people':[p['uuid'] for p in participants]})
  rules.append({'account_id':acc.account_id,'currency':'USD','rate':'26250'})
  job=CampaignReset.objects.create(account=acc,revision=1,source_revision='a'*64,actor_uuid=t['actor'],date_from=first,date_to=today,currency='USD',timezone=acc.timezone,status='complete',fetched_at=timezone.now()-timedelta(hours=1))
  rows=[]
  for offset in range((today-first).days+1):
   day=first+timedelta(days=offset)
   for n in range(200):
    person=participants[n%len(participants)]
    rows.append(CampaignDay(reset=job,campaign_id=str(n+1),name=f'{person["code"]} - VIT - QA product {n%20}',source_status='ACTIVE',date=day,spend=Decimal('1.00'),website_leads=1,employee_uuid=person['uuid'],employee_code=person['code'],team_uuid=t['uuid'],basis='initial'))
   CampaignCoverage.objects.create(account=acc,date=day,reset=job)
  CampaignDay.objects.bulk_create(rows,batch_size=1000)
 CpqcPolicy.objects.create(team_uuid=t['uuid'],actor_uuid=t['actor'],date_from=first,date_to=today,committed_at=timezone.now(),inventory_complete=True,rules={'mode':'all_recognized','campaigns':[],'accounts':rules})
 CampaignSchedule.objects.create(connection=conn,actor_uuid=t['actor'],enabled=False,mode='selective')
Path('/qa/manifest.json').write_text(json.dumps(manifest))
pages=[]
for p in manifest['people']:
 t=next(t for t in manifest['teams'] if t['uuid']==p['team']);page=str(uuid5(NAMESPACE_URL,'scale80-page/'+p['uuid']));p['page']=page
 pages.append({'enabled':True,'publish_enabled':True,'verified_form_submitted':True,'source_timezone':'Asia/Ho_Chi_Minh','product':'Synthetic QA product','organization_id':'scale80-qa','actor_uuid':t['actor'],'team_uuid':p['team'],'location':f'https://example.com/preview/{page}/','report_binding':{'employee_uuid':p['uuid'],'employee_code':p['code'],'page_id':page,'currency':'VND','price_mode':'source','verified_page_currency':'VND','date_from':str(first),'new_orders_from':str(first)+'T00:00:00Z'}})
Path('/qa/manifest.json').write_text(json.dumps(manifest));Path('/qa/webcake.json').write_text(json.dumps({'enabled':True,'token':'synthetic-scale80-only-'*4,'report_webhook':{**pages[0],'additional_pages':pages[1:]}}))
Path('/qa/source.json').write_text(json.dumps({'version':0,'spend':'1.00'}))
print('Seeded 80 staff, 80 accounts, 400 employee/account links; total campaign rows:',CampaignDay.objects.count(),flush=True)
