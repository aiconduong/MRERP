"""Synthetic campaign UI fixture. Run only inside isolated CRM QA container."""
import json
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch
from django.conf import settings
from django.utils import timezone
from rest_framework.test import APIClient
from crm_domain.models import CampaignConnection, CampaignAccount, CampaignReset

if settings.APP_ENV != 'test' or settings.DATABASES['default']['NAME'] != 'mrecrm_qa':
    raise RuntimeError('Only isolated CRM QA database accepted')
refs = json.loads(Path('/qa/references.json').read_text())
team = next(t for t in refs['teams'] if t['code'] == 'ALPHA')
people = [p for p in refs['employees'] if p['team_uuid'] == team['uuid']]
actor = next(p for p in people if p['code'] == 'STF01')
ctx = dict(refs, role='ceo', employee_uuid=actor['uuid'], performance_employees=refs['employees'])
connection, _ = CampaignConnection.objects.get_or_create(team_uuid=team['uuid'])
account, _ = CampaignAccount.objects.get_or_create(connection=connection, account_id='act_900000000001', defaults={'name': 'QA only · Team Ánh Dương', 'currency': 'USD', 'timezone': 'Asia/Shanghai'})
end = timezone.now().date() - timedelta(days=1)
start = end - timedelta(days=6)
CampaignReset.objects.filter(account=account, status__in=['queued', 'running', 'ready']).update(status='failed', error_code='timeout')
names = [f'{actor["code"]} - VIT - Sách học tiếng Anh', f'{actor["code"]} - TEST - Sách nấu ăn', *[f'{p["code"]} - VIT - Bộ sách kỹ năng' for p in people if p != actor][:5], 'UNKNOWN - CEO only']
catalog = [{'id': str(9001+i), 'name': name, 'status': 'ACTIVE'} for i, name in enumerate(names)]
spend = {f'{c["id"]}:{start+timedelta(days=n)}': str((i+1)*7+n/4) for i, c in enumerate(catalog) for n in range(7) if i != 1}
job = CampaignReset.objects.create(account=account, revision=connection.revision, actor_uuid=actor['uuid'], date_from=start, date_to=end, currency=account.currency, timezone=account.timezone, status='ready', fetched_at=timezone.now(), payload={'catalog': catalog, 'spend': spend})
with patch('crm_domain.identity.fetch_context', return_value=ctx):
    response = APIClient().post(f'/api/v1/crm/campaigns/resets/{job.pk}/publish/', {}, format='json')
    assert response.status_code == 200, response.status_code
Path('/qa/campaign-fixture.json').write_text(json.dumps({'team': team['uuid'], 'from': str(start), 'to': str(end), 'employee': actor['uuid']}))
print('Synthetic campaign fixture published in isolated QA. No Meta calls or local data changes.')
