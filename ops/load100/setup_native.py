"""Only in restored qa_erp: synthetic users + actual HTTP login, not forged sessions."""
import json
import secrets
from pathlib import Path
from urllib.request import Request, urlopen
from django.conf import settings
from django.contrib.auth import get_user_model
from people_domain.models import Employee, EmployeeAccountState
from people_domain.crm_bridge import crm_context

assert settings.DATABASES['default']['NAME'] == 'qa_erp'
assert settings.IDENTITY_MODE == 'native' and settings.APP_ENV == 'production'
sample = Employee.objects.filter(team_id=Path('/qa/team.txt').read_text().strip(), team__is_active=True, employment_status='official').first()
assert sample
sessions = []
for i in range(100):
    username = f'isolated.load.{i}'
    user, _ = get_user_model().objects.get_or_create(username=username)
    password = secrets.token_urlsafe(24)
    user.set_password(password); user.is_active = True; user.save()
    employee, _ = Employee.objects.get_or_create(identity_user=user, defaults={'employee_code':f'QA-LOAD-{i}', 'display_name':f'QA load {i}', 'team':sample.team, 'employment_status':'official', 'rank':'staff'})
    EmployeeAccountState.objects.update_or_create(employee=employee, defaults={'must_change_password':False})
    with urlopen('http://127.0.0.1:8000/api/v1/auth/session/') as r:
        bootstrap = json.load(r)
        csrf = bootstrap['csrf_token']
        csrf_cookie = next(c.split(';',1)[0] for c in r.headers.get_all('Set-Cookie') if c.startswith('csrftoken='))
    request = Request('http://127.0.0.1:8000/api/v1/auth/login/', data=json.dumps({'username':username,'password':password}).encode(),
        headers={'Content-Type':'application/json', 'Cookie':csrf_cookie, 'X-CSRFToken':csrf, 'Origin':'https://qa.invalid'})
    with urlopen(request) as r:
        body = json.load(r)
        assert body['authenticated'] and body['auth_method']=='native'
        cookie = next(c.split(';',1)[0] for c in r.headers.get_all('Set-Cookie') if c.startswith('sessionid='))
    ctx = crm_context(user)
    sessions.append({'cookie':cookie,'team':str(sample.team_id),'role':ctx['role']})
Path('/qa/sessions.json').write_text(json.dumps(sessions))
print('Created 100 isolated synthetic accounts; 100 native HTTP logins succeeded.')
