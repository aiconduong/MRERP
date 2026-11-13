import json
from pathlib import Path
from django.conf import settings
from people_domain.models import Employee
assert settings.DATABASES['default']['NAME']=='qa_erp'
m=json.loads(Path('/qa/manifest.json').read_text());ids=[p['uuid'] for p in m['people']]
assert len(ids)==80
n=Employee.objects.filter(pk__in=ids,employee_code__startswith='QAS').update(job_title='Nhân sự chạy Ads')
assert n==80
Path('/qa/80-ads-ready').write_text('ready');print('QA only: 80 Ads staff ready')
