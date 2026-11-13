"""Separate lighter fixture; deletes only synthetic QA rows after heavy evidence is saved."""
import json
from pathlib import Path
from django.conf import settings
from django.utils import timezone
from crm_domain.models import CampaignDay,CampaignCollection,CampaignReset,CampaignSchedule,EmployeeCampaignCoverage
assert settings.DATABASES['default']['NAME']=='qa_crm'
assert Path('/qa/load-done').exists() and Path('/qa/final-reconciliation.json').exists()
m=json.loads(Path('/qa/manifest.json').read_text());teams=[t['uuid'] for t in m['teams']];accounts=[a['uuid'] for a in m['accounts']]
assert len(teams)==8 and len(accounts)==80
CampaignSchedule.objects.filter(connection__team_uuid__in=teams).update(enabled=False,collection=None,deferred_collection=None,state='disabled')
CampaignCollection.objects.filter(connection__team_uuid__in=teams).exclude(status__in=['complete','cancelled']).update(status='cancelled',lease_id=None,lease_until=None)
CampaignReset.objects.filter(account_id__in=accounts,status__in=['queued','running','ready','held']).update(status='failed',error_code='qa_comparison_reset')
# Freeze the exact synthetic scope on both account and Team. Restored business
# rows do not match either synthetic UUID set and are never touched.
rows=CampaignDay.objects.filter(team_uuid__in=teams,reset__account_id__in=accounts)
removed=rows.exclude(campaign_id__in=[str(n) for n in range(1,21)]).delete()[0]
EmployeeCampaignCoverage.objects.filter(account_id__in=accounts).delete()
Path('/qa/source.json').write_text(json.dumps({'version':120,'active_count':80,'spend':'1.30','campaign_count':20}))
print(json.dumps({'synthetic_rows_removed':removed,'synthetic_rows_retained':rows.count()}))
