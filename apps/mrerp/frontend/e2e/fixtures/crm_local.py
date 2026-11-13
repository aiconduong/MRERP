"""Synthetic CRM identities; never run against the local user/demo database."""
import os
from pathlib import Path
from django.conf import settings
from django.core.management import call_command
from people_domain.models import Employee, CRMAccessGrant

database = settings.DATABASES['default']['NAME']
if settings.APP_ENV != 'test' or not database.startswith('mrerp_qa_') or os.environ.get('MRERP_QA_DATABASE') != database:
    raise RuntimeError('CRM fixture requires an explicitly named isolated QA database')
call_command('seed_demo', password=os.environ['E2E_DEMO_PASSWORD'])
for username, role in [('ceo.demo', 'ceo'), ('leader.demo', 'leader'), ('staff.demo', 'ads'), ('hr.demo', 'accountant')]:
    CRMAccessGrant.objects.update_or_create(employee=Employee.objects.get(identity_user__username=username), defaults={'role': role})
print('QA CRM roles prepared; other.demo intentionally has no CRM grant.')
