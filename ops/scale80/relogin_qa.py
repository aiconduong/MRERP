"""Renew synthetic sessions after an interrupted local benchmark; QA identities only."""
import json,secrets
from pathlib import Path
from urllib.request import Request,urlopen
from django.conf import settings
from django.contrib.auth import get_user_model
from people_domain.models import Employee,EmployeeAccountState
assert settings.DATABASES['default']['NAME']=='qa_erp' and settings.IDENTITY_MODE=='native'
sessions=json.loads(Path('/qa/sessions.json').read_text());renewed=[]
for s in sessions:
 e=Employee.objects.select_related('identity_user').get(pk=s['employee'])
 assert e.employee_code.startswith('QAS') and e.identity_user.username.startswith('isolated.scale80.')
 user=e.identity_user;password=secrets.token_urlsafe(28);user.set_password(password);user.save(update_fields=['password'])
 EmployeeAccountState.objects.filter(employee=e).update(must_change_password=False)
 jar={}
 def call(path,payload=None):
  headers={'Cookie':'; '.join(f'{k}={v}' for k,v in jar.items()),'Origin':'https://qa.invalid'}
  if payload is not None:headers.update({'Content-Type':'application/json','X-CSRFToken':jar.get('csrftoken','')})
  with urlopen(Request('http://127.0.0.1:8000'+path,data=json.dumps(payload).encode() if payload is not None else None,headers=headers),timeout=15) as r:
   for cookie in r.headers.get_all('Set-Cookie') or []:
    k,v=cookie.split(';',1)[0].split('=',1);jar[k]=v
   return json.load(r)
 call('/api/v1/auth/session/');result=call('/api/v1/auth/login/',{'username':user.username,'password':password});assert result['authenticated']
 renewed.append({**s,'cookie':'; '.join(f'{k}={v}' for k,v in jar.items()),'csrf':jar.get('csrftoken','')})
Path('/qa/sessions.json').write_text(json.dumps(renewed));print('Renewed 100 synthetic native sessions')
