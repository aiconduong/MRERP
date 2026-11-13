"""Passive synthetic queue samples; no task creation or publication."""
import os,sys,json,time
from pathlib import Path
sys.path.insert(0,'/app');os.environ.setdefault('DJANGO_SETTINGS_MODULE','crm_config.settings')
import django
django.setup()
from django.conf import settings
from django.db import close_old_connections
from django.db.models import Count,Min
from django.utils import timezone
from crm_domain.models import CampaignCollection,CampaignReset,WebcakeWebhookInbox
assert settings.DATABASES['default']['NAME']=='qa_crm'
m=json.loads(Path('/qa/manifest.json').read_text());teams=[t['uuid'] for t in m['teams']];started=time.monotonic()
while time.monotonic()-started<1800 and not Path('/qa/finish').exists() and not Path('/qa/stop').exists():
 close_old_connections();now=timezone.now()
 jobs=CampaignReset.objects.filter(account__connection__team_uuid__in=teams)
 ready_at=jobs.filter(status='ready').aggregate(at=Min('fetched_at'))['at']
 rows={'at':now.isoformat(),'collections':list(CampaignCollection.objects.filter(connection__team_uuid__in=teams).values('status','telemetry__kind').annotate(n=Count('pk'))),'jobs':list(jobs.values('status').annotate(n=Count('pk'))),'oldest_ready_seconds':round((now-ready_at).total_seconds(),1) if ready_at else None,'inbox':list(WebcakeWebhookInbox.objects.filter(team_uuid__in=teams).values('state','reason').annotate(n=Count('pk')))}
 with Path('/qa/queue.ndjson').open('a') as f:f.write(json.dumps(rows)+'\n')
 time.sleep(15)
