"""Read-only synthetic scope diagnostics; never prints customer/session data."""
import json
from pathlib import Path
from django.conf import settings
from django.db.models import Count,Sum
from crm_domain.models import CampaignSchedule,CampaignCollection,CampaignCollectionItem,CampaignReset,WebcakeWebhookInbox,WebcakeReportOrder
assert settings.DATABASES['default']['NAME']=='qa_crm'
m=json.loads(Path('/qa/manifest.json').read_text());teams=[t['uuid'] for t in m['teams']]
b=CampaignCollection.objects.filter(connection__team_uuid__in=teams)
jobs=CampaignReset.objects.filter(account__connection__team_uuid__in=teams)
inbox=WebcakeWebhookInbox.objects.filter(team_uuid__in=teams)
print(json.dumps({'schedules':list(CampaignSchedule.objects.filter(connection__team_uuid__in=teams).values('state','error_code').annotate(n=Count('pk'))),'batches':list(b.values('status','error_code').annotate(n=Count('pk'))),
 'items':list(CampaignCollectionItem.objects.filter(collection__in=b).values('job__status','job__error_code').annotate(n=Count('pk'))),
 'jobs':list(jobs.values('status','error_code').annotate(n=Count('pk'))),
 'inbox':list(inbox.values('state','reason').annotate(n=Count('pk'))),
 'sales':list(WebcakeReportOrder.objects.filter(binding__team_uuid__in=teams).values('state','reason').annotate(n=Count('pk'),amount=Sum('amount')))},default=str))
