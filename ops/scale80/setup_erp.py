"""Synthetic staff and native HTTP sessions, isolated restored ERP only."""
import json,secrets
from pathlib import Path
from uuid import uuid5,NAMESPACE_URL
from urllib.request import Request,urlopen
from django.conf import settings
from django.contrib.auth import get_user_model
from people_domain.models import Employee,Team,TeamLeadership,CRMAccessGrant,EmployeeAccountState
assert settings.DATABASES['default']['NAME']=='qa_erp' and settings.IDENTITY_MODE=='native'
uid=lambda s:uuid5(NAMESPACE_URL,'scale80-qa/'+s)
teams=[];people=[];sessions=[]
for t in range(8):
 team,_=Team.objects.get_or_create(uuid=uid(f'team/{t}'),defaults={'code':f'QAS{t}','name':f'QA scale Team {t}'})
 teams.append({'uuid':str(team.pk),'index':t,'code':team.code,'name':team.name})
for i in range(100):
 t=i//10 if i<80 else (i-80)%8;team=Team.objects.get(pk=teams[t]['uuid']);leader=80<=i<88
 ads=i<80 and (i%10<6 or (t<2 and i%10==6))
 username=f'isolated.scale80.{i}';user,_=get_user_model().objects.get_or_create(username=username)
 password=secrets.token_urlsafe(28);user.set_password(password);user.is_active=True;user.save()
 e,_=Employee.objects.update_or_create(uuid=uid(f'person/{i}'),defaults={'identity_user':user,'employee_code':f'QAS{i:03}','display_name':f'QA person {i}','team':team,'employment_status':'official','rank':'leader' if leader else 'staff','job_title':'Nhân sự chạy Ads' if ads else 'Nhân sự Test'})
 EmployeeAccountState.objects.update_or_create(employee=e,defaults={'must_change_password':False})
 CRMAccessGrant.objects.update_or_create(employee=e,defaults={'role':'leader' if leader else ''})
 if leader:
  TeamLeadership.objects.get_or_create(team=team,leader=e);teams[t]['actor']=str(e.pk)
 jar={}
 def call(path,payload=None):
  headers={'Cookie':'; '.join(f'{k}={v}' for k,v in jar.items()),'Origin':'https://qa.invalid'}
  if payload is not None:headers.update({'Content-Type':'application/json','X-CSRFToken':jar.get('csrftoken','')})
  with urlopen(Request('http://127.0.0.1:8000'+path,data=json.dumps(payload).encode() if payload is not None else None,headers=headers),timeout=15) as r:
   for cookie in r.headers.get_all('Set-Cookie') or []:
    k,v=cookie.split(';',1)[0].split('=',1);jar[k]=v
   return json.load(r)
 call('/api/v1/auth/session/');result=call('/api/v1/auth/login/',{'username':username,'password':password})
 assert result['authenticated'] and result['auth_method']=='native'
 session={'employee':str(e.pk),'team':str(team.pk),'cookie':'; '.join(f'{k}={v}' for k,v in jar.items()),'csrf':jar.get('csrftoken',''),'leader':leader}
 sessions.append(session)
 if i<80:people.append({'uuid':str(e.pk),'team':str(team.pk),'index':i,'local':i%10,'code':e.employee_code,'name':e.display_name,'ads':ads})
Path('/qa/manifest.json').write_text(json.dumps({'teams':teams,'people':people}))
Path('/qa/sessions.json').write_text(json.dumps(sessions))
print('Native logins:',len(sessions),'staff:',len(people),'Ads:',sum(p['ads'] for p in people),flush=True)
