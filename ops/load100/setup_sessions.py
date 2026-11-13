import json
from pathlib import Path
from django.conf import settings
from django.contrib.sessions.backends.db import SessionStore
from people_domain.models import CRMAccessGrant
from people_domain.crm_bridge import crm_context

assert settings.DATABASES['default']['NAME'] == 'qa_erp'
actors=[]
for grant in CRMAccessGrant.objects.select_related('employee__identity_user'):
    user=grant.employee.identity_user
    if not user or not user.is_active: continue
    try: context=crm_context(user)
    except Exception: continue
    if context['role'] not in {'ceo','leader','ads'} or not context['teams']: continue
    actors.append((user,context))
assert actors, 'No authorized actors in clone'
sessions=[]
for i in range(100):
    user,ctx=actors[i%len(actors)]
    session=SessionStore()
    session['_auth_user_id']=str(user.pk)
    session['_auth_user_backend']='django.contrib.auth.backends.ModelBackend'
    session['_auth_user_hash']=user.get_session_auth_hash()
    session.save()
    sessions.append({'cookie':'sessionid='+session.session_key,'team':ctx['team_uuid'] or ctx['teams'][0]['uuid'],'role':ctx['role']})
Path('/qa/sessions.json').write_text(json.dumps(sessions))
print(json.dumps({'sessions':100,'distinct_accounts':len(actors)}))
