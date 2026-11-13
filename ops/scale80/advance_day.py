"""Append today's synthetic fixture without altering earlier published money."""
import json
from pathlib import Path
from datetime import timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo
from django.conf import settings
from django.utils import timezone
from crm_domain.models import CampaignAccount, CampaignReset, CampaignCoverage, CampaignDay, CpqcPolicy, CampaignSchedule, CampaignCollection
assert settings.DATABASES['default']['NAME'] == 'qa_crm'
m=json.loads(Path('/qa/manifest.json').read_text())
today=timezone.now().astimezone(ZoneInfo('Asia/Ho_Chi_Minh')).date()
assert str(today)[:7] == m['month'], 'Use a fresh isolated seed after a month boundary'
people={p['uuid']:p for p in m['people']};teams=[t['uuid'] for t in m['teams']]
assert all(p['code'].startswith('QAS') for p in people.values())
CampaignSchedule.objects.filter(connection__team_uuid__in=teams).update(enabled=False,collection=None,deferred_collection=None,priority_from=None,priority_to=None,state='disabled')
CampaignCollection.objects.filter(connection__team_uuid__in=teams).exclude(status__in=['complete','cancelled','expired']).update(status='cancelled')
CampaignReset.objects.filter(account__connection__team_uuid__in=teams,status__in=['queued','running','ready','held']).update(status='failed',error_code='not_configured')
for a in m['accounts']:
 account=CampaignAccount.objects.get(pk=a['uuid'])
 assert account.account_id == a['id'] and account.account_id.startswith('act_88')
 if CampaignCoverage.objects.filter(account=account,date=today).exists():continue
 t=next(t for t in m['teams'] if t['uuid']==a['team'])
 job=CampaignReset.objects.create(account=account,revision=1,source_revision='a'*64,actor_uuid=t['actor'],date_from=today,date_to=today,currency='USD',timezone=account.timezone,status='complete',fetched_at=timezone.now()-timedelta(hours=1))
 rows=[]
 for n in range(200):
  p=people[a['people'][n%len(a['people'])]]
  rows.append(CampaignDay(reset=job,campaign_id=str(n+1),name=f'{p["code"]} - VIT - QA product {n%20}',source_status='ACTIVE',date=today,spend=Decimal('1.00'),website_leads=1,employee_uuid=p['uuid'],employee_code=p['code'],team_uuid=t['uuid'],basis='initial'))
 CampaignDay.objects.bulk_create(rows)
 CampaignCoverage.objects.create(account=account,date=today,reset=job)
for t in m['teams']:
 if CpqcPolicy.objects.filter(team_uuid=t['uuid'],date_from__lte=today,date_to__gte=today,committed_at__isnull=False).exists():continue
 previous=CpqcPolicy.objects.filter(team_uuid=t['uuid'],committed_at__isnull=False).latest('committed_at')
 CpqcPolicy.objects.create(team_uuid=t['uuid'],actor_uuid=t['actor'],date_from=today,date_to=today,committed_at=timezone.now(),inventory_complete=True,rules=previous.rules)
m['day']=str(today)
Path('/qa/manifest.json').write_text(json.dumps(m))
print('Synthetic fixture ready for',today,'; prior rows preserved')
