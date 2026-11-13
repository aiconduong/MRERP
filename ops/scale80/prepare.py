"""Create private isolated QA configuration, without live connector credentials."""
import json,secrets,copy
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization
root=Path(__file__).resolve().parents[2];target=root/'tmp/scale80';target.mkdir(parents=True,exist_ok=True)
base=json.loads((root/'tmp/vps-qa/compose.json').read_text())
c={'name':'mrerp-scale80-qa','services':{},'networks':{'isolated':{'internal':True,'ipam':{'config':[{'subnet':'10.254.235.0/24'}]}}},'volumes':{'db':{}}}
for n in ['server','client']:(target/n).mkdir(exist_ok=True)
k=Ed25519PrivateKey.generate()
(target/'client/key.pem').write_bytes(k.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
(target/'server/public.json').write_text(json.dumps({'public_keys':{'qa':k.public_key().public_bytes(serialization.Encoding.PEM,serialization.PublicFormat.SubjectPublicKeyInfo).decode()}}))
(target/'client/config.json').write_text(json.dumps({'key_id':'qa','private_key_path':'/run/crm-session/key.pem'}))
for name in ['db','redis','erp','crm','driver']:
 s=copy.deepcopy(base['services'][name]);s.pop('ports',None);s['restart']='no';s['networks']=['isolated']
 s['volumes']=[v.replace('tmp/vps-qa','tmp/scale80').replace('ops/load100','ops/scale80') for v in s.get('volumes',[])]
 s.pop('depends_on',None)
 if name in ['erp','crm']:
  product='mrerp' if name=='erp' else 'mrecrm'
  s['volumes'].append(f'{root.as_posix()}/apps/{product}/backend:/app:ro')
  s['environment']['MRERP_SECRET_KEY' if name=='erp' else 'CRM_SECRET_KEY']=secrets.token_urlsafe(64)
  s['environment']['GUNICORN_WORKERS']='2' if name=='erp' else '4'
 if name=='crm':
  s['environment']['DJANGO_SETTINGS_MODULE']='crm_config.settings';s['command']=['python','/load/runtime.py','web'];s['cpus']=3.4
  s['mem_limit']='2g';s['memswap_limit']='2g'
 if name=='driver':
  s['command']=['python','/load/driver.py'];s['mem_limit']='384m';s['memswap_limit']='384m'
  s.setdefault('environment',{})['MALLOC_ARENA_MAX']='2'
 if name=='redis':s['cpus']=.05
 c['services'][name]=s
for name,cpu,mem,mode in [('worker',.8,'384m','worker'),('beat',.05,'128m','beat'),('webcake',.2,'192m','webcake')]:
 s=copy.deepcopy(c['services']['crm']);s['cpus']=cpu;s['mem_limit']=mem;s['memswap_limit']=mem;s['command']=['python','/load/runtime.py',mode];c['services'][name]=s
for name,cpu in [('feed',.1),('controller',.2)]:
 s=copy.deepcopy(c['services']['crm']);s['cpus']=cpu;s['mem_limit']='192m';s['memswap_limit']='192m';s['command']=['python','/load/'+name+'.py'];c['services'][name]=s
 if name=='controller':s['mem_limit']='512m';s['memswap_limit']='512m'
for name,s in c['services'].items():
 env=s.setdefault('environment',{})
 if name=='db':env['POSTGRES_PASSWORD']=secrets.token_urlsafe(40)
 if name=='erp':env['MRERP_CRM_COMPANY_READ_TEAM_UUIDS']=''
 if name in ['crm','worker','beat','webcake','controller','feed']:
  env.update(CRM_REDIS_URL='redis://redis:6379/0',WEBCAKE_BLACKLIST_PATH='/qa/blacklist.json',FACEBOOK_COMBINED_READ='0')
# A fresh password is shared only within this isolated QA project.
password=c['services']['db']['environment']['POSTGRES_PASSWORD']
for name,s in c['services'].items():
 env=s.get('environment',{})
 if 'POSTGRES_PASSWORD' in env:env['POSTGRES_PASSWORD']=password
 if 'CRM_DB_PASSWORD' in env:env['CRM_DB_PASSWORD']=password
for name,s in c['services'].items():
 assert not s.get('ports')
 for v in s.get('volumes',[]):
  assert '.secrets' not in v and 'config-private' not in v and 'mrecrm_db' not in v
assert c['services']['crm']['environment']['CRM_DB_NAME']=='qa_crm'
assert c['services']['erp']['environment']['POSTGRES_DB']=='qa_erp'
(target/'compose.json').write_text(json.dumps(c,indent=2))
(target/'blacklist.json').write_text('{"version":1,"entries":[]}')
print('Prepared isolated scale80 QA; no service started.')
