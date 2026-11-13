"""Local-only pilot launcher. Does not target the existing mrerp project or its data."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
import urllib.request
import urllib.parse
import urllib.error
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
ENV = ROOT / '.env.identity-pilot'
COMPOSE = ['docker','compose','--env-file',str(ENV),'-p','mrerp-identity-pilot','-f',str(ROOT/'compose.identity-pilot.yaml')]


def run(*args, capture=False):
    return subprocess.run([*COMPOSE,*args],cwd=ROOT,check=True,text=True,encoding='utf-8',capture_output=capture)


def configure():
    if not ENV.exists():
        names=['POSTGRES_PASSWORD','CRM_DB_PASSWORD','KEYCLOAK_DB_PASSWORD','MRERP_SECRET_KEY','CRM_SECRET_KEY','MRERP_OIDC_CLIENT_SECRET','MRERP_OIDC_ADMIN_CLIENT_SECRET','KC_BOOTSTRAP_ADMIN_PASSWORD']
        ENV.write_text(''.join(f'{key}={secrets.token_urlsafe(40)}\n' for key in names),encoding='utf-8')
    return dict(line.split('=',1) for line in ENV.read_text(encoding='utf-8').splitlines() if '=' in line and not line.startswith('#'))


def http(path, *, data=None, token=None, method=None):
    headers={'Accept':'application/json'}
    if token: headers['Authorization']='Bearer '+token
    if data is not None:
        headers['Content-Type']='application/json' if token else 'application/x-www-form-urlencoded'
        data=(json.dumps(data) if token else urllib.parse.urlencode(data)).encode()
    with urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8083'+path,data=data,headers=headers,method=method),timeout=10) as response:
        raw=response.read()
        return json.loads(raw) if raw else None


def wait_url(url, seconds=180, acceptable=(200,)):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        try:
            with urllib.request.urlopen(url,timeout=3) as r:
                if r.status in acceptable: return
        except urllib.error.HTTPError as exc:
            if exc.code in acceptable: return
        except (OSError,urllib.error.URLError): pass
        time.sleep(2)
    raise RuntimeError('Pilot service did not become ready: '+url)


def bootstrap(env):
    token=http('/realms/master/protocol/openid-connect/token',data={'grant_type':'password','client_id':'admin-cli','username':'pilot-admin','password':env['KC_BOOTSTRAP_ADMIN_PASSWORD']})['access_token']
    realm='/admin/realms/mrerp-pilot'
    try: http(realm,token=token)
    except urllib.error.HTTPError as exc:
        if exc.code!=404: raise
        http('/admin/realms',token=token,method='POST',data={'realm':'mrerp-pilot','enabled':True,'displayName':'MRERP','registrationAllowed':False,'resetPasswordAllowed':False,'loginWithEmailAllowed':False,'sslRequired':'none','loginTheme':'mrerp','internationalizationEnabled':True,'supportedLocales':['vi','en'],'defaultLocale':'vi','passwordPolicy':'length(12)','bruteForceProtected':True,'failureFactor':5,'maxFailureWaitSeconds':900,'waitIncrementSeconds':60,'ssoSessionIdleTimeout':1800,'ssoSessionMaxLifespan':28800,'accessTokenLifespan':300})
    clients=http(realm+'/clients',token=token)
    profile=http(realm+'/users/profile',token=token)
    profile['unmanagedAttributePolicy']='ADMIN_EDIT'
    # HR profile belongs to ERP. Username is sufficient for this local company-issued login.
    for attribute in profile.get('attributes', []):
        if attribute['name'] in {'email', 'firstName', 'lastName'}:
            attribute.pop('required', None)
    http(realm+'/users/profile',token=token,method='PUT',data=profile)
    specs=[{'clientId':'mrerp-web','secret':env['MRERP_OIDC_CLIENT_SECRET'],'publicClient':False,'standardFlowEnabled':True,'directAccessGrantsEnabled':False,'redirectUris':['http://127.0.0.1:4193/api/v1/auth/oidc/callback/'],'webOrigins':['http://127.0.0.1:4193'],'attributes':{'pkce.code.challenge.method':'S256','backchannel.logout.url':'http://backend:8000/api/v1/auth/oidc/backchannel-logout/','backchannel.logout.session.required':'true'}}, {'clientId':'mrerp-provisioner','secret':env['MRERP_OIDC_ADMIN_CLIENT_SECRET'],'publicClient':False,'standardFlowEnabled':False,'directAccessGrantsEnabled':False,'serviceAccountsEnabled':True}]
    for spec in specs:
        if not any(c['clientId']==spec['clientId'] for c in clients):
            http(realm+'/clients',token=token,method='POST',data={**spec,'protocol':'openid-connect','enabled':True})
    clients=http(realm+'/clients',token=token)
    provisioner=next(c for c in clients if c['clientId']=='mrerp-provisioner')
    web=next(c for c in clients if c['clientId']=='mrerp-web')
    mappers=http(realm+'/clients/'+web['id']+'/protocol-mappers/models',token=token)
    if not any(m.get('name')=='mrerp-audience' for m in mappers):
        http(realm+'/clients/'+web['id']+'/protocol-mappers/models',token=token,method='POST',data={'name':'mrerp-audience','protocol':'openid-connect','protocolMapper':'oidc-audience-mapper','config':{'included.client.audience':'mrerp-web','access.token.claim':'true','id.token.claim':'false','introspection.token.claim':'true'}})
    manager=next(c for c in clients if c['clientId']=='realm-management')
    user=http(realm+'/clients/'+provisioner['id']+'/service-account-user',token=token)
    roles=http(realm+'/clients/'+manager['id']+'/roles',token=token)
    http(realm+'/users/'+user['id']+'/role-mappings/clients/'+manager['id'],token=token,method='POST',data=[r for r in roles if r['name'] in {'manage-users','view-users','query-users'}])
    http(realm+'/clients/'+provisioner['id']+'/scope-mappings/clients/'+manager['id'],token=token,method='POST',data=[r for r in roles if r['name'] in {'manage-users','view-users','query-users'}])
    for client in [web,provisioner]:
        http(realm+'/clients/'+client['id'],token=token,method='PUT',data={**client,'fullScopeAllowed':False})


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['start','stop','status','configure'])
    parser.add_argument('--no-browser',action='store_true')
    args=parser.parse_args()
    env=configure()
    if args.action=='configure': print('Pilot configuration ready; secrets remain local.'); return
    if args.action=='stop': run('stop'); return
    if args.action=='status': run('ps'); return
    run('up','-d','db','redis','crm-db','crm-redis','keycloak-db','keycloak')
    wait_url('http://127.0.0.1:8083/realms/master/.well-known/openid-configuration')
    bootstrap(env)
    run('build','backend','frontend','crm-backend')
    run('run','--rm','backend','python','manage.py','migrate','--noinput')
    run('run','--rm','crm-backend','python','manage.py','migrate','--noinput')
    run('up','-d','backend','frontend','crm-backend','worker','beat','crm-worker','crm-beat')
    run('exec','-T','backend','python','manage.py','seed_identity_pilot')
    delivery=ROOT/'tmp'/'identity-pilot'
    delivery.mkdir(parents=True,exist_ok=True)
    run('cp','backend:/run/pilot/credentials.json',str(delivery/'credentials.json'))
    wait_url('http://127.0.0.1:4193/api/v1/auth/session/')
    wait_url('http://127.0.0.1:4193/api/v1/crm/orders/',acceptable=(401,403))
    print('Pilot ready: http://127.0.0.1:4193/ . Initial credentials: tmp/identity-pilot/credentials.json (private local file).')
    if not args.no_browser: webbrowser.open('http://127.0.0.1:4193/')


if __name__=='__main__': main()
