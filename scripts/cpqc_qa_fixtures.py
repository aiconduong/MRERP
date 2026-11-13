"""One-day CPQC fixture in isolated QA only; no Meta call."""
import json
from pathlib import Path
from django.conf import settings
from django.utils import timezone
from crm_domain.models import CampaignConnection, CampaignAccount, CampaignReset, CampaignCoverage, CampaignDay
from crm_domain.sheet_metrics import preview_sheet, commit_sheet
if settings.APP_ENV != 'test' or settings.DATABASES['default']['NAME'] != 'mrecrm_qa':
    raise RuntimeError('Isolated QA only')
refs=json.loads(Path('/qa/references.json').read_text())
person=next(p for p in refs['employees'] if p['code']=='QA-ALPHA-01')
team=person['team_uuid'];day='2026-12-01'
ctx=dict(refs,role='ceo',employee_uuid=person['uuid'],team_uuid=team,performance_employees=refs['employees'])
connection,_=CampaignConnection.objects.get_or_create(team_uuid=team)
account,_=CampaignAccount.objects.get_or_create(connection=connection,account_id='act_900001',defaults={'name':'QA only','currency':'USD','timezone':'Asia/Shanghai'})
job=CampaignReset.objects.create(account=account,revision=connection.revision,actor_uuid=person['uuid'],date_from=day,date_to=day,currency='USD',timezone=account.timezone,status='complete',fetched_at=timezone.now())
CampaignDay.objects.create(reset=job,campaign_id='123456',name='QA-ALPHA-01 - VIT - Synthetic',source_status='ACTIVE',date=day,spend='82.32',employee_uuid=person['uuid'],team_uuid=team,employee_code=person['code'],basis='initial')
CampaignCoverage.objects.update_or_create(account=account,date=day,defaults={'reset':job})
p=preview_sheet({'kind':'sheet_metrics','team_uuid':team,'from':day,'to':day,'orders_tsv':'Ngày\tMã nhân sự\tDoanh số\n01/12/2026\tQA-ALPHA-01\t10.000.000','costs_tsv':'Ngày\tMã nhân sự\tCPQC\n01/12/2026\tQA-ALPHA-01\t999'},ctx)
commit_sheet(p['uuid'],{'version':p['version'],'complete':True,'reason':'Synthetic CPQC test'},ctx)
Path('/qa/cpqc-fixture.json').write_text(json.dumps({'team':team,'employee':person['uuid'],'account':account.account_id,'name':account.name}))
print('Synthetic CPQC QA fixture ready; no real source changed.')
