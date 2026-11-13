"""Restore only synthetic job titles before repeating the two-phase workload."""
import json
from pathlib import Path
from django.conf import settings
from people_domain.models import Employee
assert settings.DATABASES['default']['NAME'] == 'qa_erp'
m = json.loads(Path('/qa/manifest.json').read_text())
assert len(m['people']) == 80
for ads in (True, False):
    ids = [p['uuid'] for p in m['people'] if p['ads'] == ads]
    changed = Employee.objects.filter(pk__in=ids, employee_code__startswith='QAS').update(
        job_title='Nhân sự chạy Ads' if ads else 'Nhân sự Test')
    assert changed == len(ids)
print('QA only: restored 50 Ads staff')
