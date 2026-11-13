"""Reset synthetic job controls after a stopped preflight; retain all stored rows."""
import json
from pathlib import Path
from django.conf import settings
from crm_domain.models import CampaignSchedule,CampaignCollection,CampaignReset
assert settings.DATABASES['default']['NAME']=='qa_crm'
m=json.loads(Path('/qa/manifest.json').read_text());teams=[t['uuid'] for t in m['teams']]
CampaignSchedule.objects.filter(connection__team_uuid__in=teams).update(enabled=False,collection=None,deferred_collection=None,priority_from=None,priority_to=None,state='disabled',error_code='')
CampaignCollection.objects.filter(connection__team_uuid__in=teams).exclude(status__in=['complete','cancelled']).update(status='cancelled',lease_until=None,lease_id=None)
CampaignReset.objects.filter(account__connection__team_uuid__in=teams,status__in=['queued','running','ready','held']).update(status='failed',error_code='qa_preflight_stopped')
print('Synthetic job controls reset; history retained')
