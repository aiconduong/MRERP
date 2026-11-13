"""Schedule the smaller synthetic fixture while the short comparison is active."""
import sys,json,time
from pathlib import Path
sys.argv=['runtime','control'];exec(Path('/load/runtime.py').read_text())
from django.utils import timezone
from django.db.models import Count
from crm_domain.models import CampaignSchedule,CampaignCollection
from crm_domain.campaign_schedule import run_schedules
assert source().get('campaign_count')==20
while not Path('/qa/light-start').exists():time.sleep(.5)
start=timezone.now();teams=[t['uuid'] for t in manifest['teams']]
redis.delete('qa:account_fetches','qa:overlapping_fetches')
CampaignSchedule.objects.filter(connection__team_uuid__in=teams).update(enabled=True,next_run_at=start)
run_schedules.delay()
while not Path('/qa/light-done').exists() and not Path('/qa/stop').exists():time.sleep(1)
CampaignSchedule.objects.filter(connection__team_uuid__in=teams).update(enabled=False)
result={'elapsed_seconds':(timezone.now()-start).total_seconds(),'collections':list(CampaignCollection.objects.filter(connection__team_uuid__in=teams,created_at__gte=start).values('status').annotate(n=Count('pk'))),'source_fetches':sum(int(v) for v in redis.hgetall('qa:account_fetches').values()),'source_overlaps':int(redis.get('qa:overlapping_fetches') or 0)}
Path('/qa/light-sync.json').write_text(json.dumps(result));print(json.dumps(result),flush=True)
