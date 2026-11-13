"""Aggregate anonymous row counts from restored history, never live DB or names."""
import json,statistics
from pathlib import Path
from datetime import date,timedelta
from django.conf import settings
from django.db.models import F,Count
from crm_domain.models import CampaignDay
assert settings.DATABASES['default']['NAME']=='qa_crm'
m=json.loads(Path('/qa/manifest.json').read_text());teams=[t['uuid'] for t in m['teams']];day=date.fromisoformat(m['day'])-timedelta(days=1)
counts=list(CampaignDay.objects.filter(date=day,employee_uuid__isnull=False,reset__status='complete',reset__campaigncoverage__date=F('date'),reset__campaigncoverage__account=F('reset__account_id')).exclude(team_uuid__in=teams).exclude(spend=0).values('employee_uuid').annotate(n=Count('pk')).values_list('n',flat=True))
r={'date':str(day),'employees_with_spend':len(counts),'median_spending_rows':statistics.median(counts) if counts else None,'max_spending_rows':max(counts) if counts else None,'synthetic_rows_per_employee_day':200,'note':'Published common coverage only; partial days and employee overlays may differ.'}
Path('/qa/calibration.json').write_text(json.dumps(r));print(json.dumps(r))
