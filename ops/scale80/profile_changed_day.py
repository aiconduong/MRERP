"""Rollback-only synthetic publication experiment on qa_crm."""
import sys,time,json
from pathlib import Path
from types import SimpleNamespace
from decimal import Decimal
from datetime import date
sys.argv=['runtime','control'];exec(Path('/load/runtime.py').read_text())
from django.db import transaction
from django.test import override_settings
from django.http import QueryDict
from django.utils import timezone
from crm_domain.models import CampaignReset,CampaignDay,CampaignCoverage,EmployeeCampaignCoverage
from crm_domain.campaign_costs import CostDetailsView
t=manifest['teams'][0];ctx=context(t['actor'],t['uuid'])
request=SimpleNamespace(auth=ctx,query_params=QueryDict(f'team={t["uuid"]}&from={manifest["first"]}&to={manifest["day"]}'))
def read():
 at=time.monotonic();value=CostDetailsView().read(request)
 return value,round(time.monotonic()-at,3)
before,cold=read();_,warm=read()
with transaction.atomic():
 a=next(a for a in manifest['accounts'] if a['team']==t['uuid'])
 old=CampaignCoverage.objects.get(account_id=a['uuid'],date=manifest['day']).reset
 eid=a['people'][0]
 new=CampaignReset.objects.create(account_id=a['uuid'],revision=old.revision,source_revision=old.source_revision,actor_uuid=t['actor'],date_from=manifest['day'],date_to=manifest['day'],currency=old.currency,timezone=old.timezone,status='complete',fetched_at=timezone.now())
 copies=[]
 for row in CampaignDay.objects.filter(reset=old,date=manifest['day']).values():
  row.pop('id');row['reset_id']=new.pk;row['spend']=Decimal('1.10');copies.append(CampaignDay(**row))
 CampaignDay.objects.bulk_create(copies)
 EmployeeCampaignCoverage.objects.update_or_create(account_id=a['uuid'],date=manifest['day'],employee_uuid=eid,defaults={'reset':new})
 after,changed=read()
 with override_settings(CRM_REPORT_CACHE_ENABLED=False):expected,uncached=read()
 assert after==expected,'Cached ledger changed semantics'
 assert Decimal(after['totals']['cpqc'])-Decimal(before['totals']['cpqc'])==Decimal('105000')
 transaction.set_rollback(True)
restored,_=read();assert restored==before
result={'cold_seconds':cold,'warm_seconds':warm,'one_day_changed_seconds':changed,'uncached_seconds':uncached,'exact_match':True,'rollback_restored':True}
Path('/qa/changed-day-profile.json').write_text(json.dumps(result));print(json.dumps(result))
