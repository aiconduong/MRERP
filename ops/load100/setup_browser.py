"""Synthetic account for production-browser verification, QA clone only."""
import json
import secrets
from pathlib import Path
from django.conf import settings
from django.contrib.auth import get_user_model
from people_domain.models import Employee, EmployeeAccountState

assert settings.DATABASES['default']['NAME'] == 'qa_erp'
assert settings.IDENTITY_MODE == 'native'
user, _ = get_user_model().objects.get_or_create(username='isolated.browser')
password = secrets.token_urlsafe(24)
user.set_password(password)
user.is_active = True
user.save()
employee, _ = Employee.objects.get_or_create(identity_user=user, defaults={
    'employee_code':'QA-BROWSER', 'display_name':'QA Browser',
    'team_id':Path('/qa/team.txt').read_text().strip(), 'employment_status':'official', 'rank':'staff',
})
EmployeeAccountState.objects.update_or_create(employee=employee, defaults={'must_change_password':True})
Path('/qa/browser-credentials.json').write_text(json.dumps({'username':user.username, 'password':password,
    'newPassword':secrets.token_urlsafe(24)}))
print('Synthetic browser account ready; credentials withheld.')
