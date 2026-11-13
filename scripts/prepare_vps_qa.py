"""Prepare isolated QA files only. Never start/restore containers or read live secrets."""
import json
import secrets
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

root = Path(__file__).resolve().parents[1]
source = root/'tmp/load100/compose.json'
target = root/'tmp/vps-qa'
target.mkdir(parents=True, exist_ok=True)
config = json.loads(source.read_text())
config['name'] = 'mrerp-vps-qa'
for name in ['server','client']:
    (target/name).mkdir(exist_ok=True)
private = Ed25519PrivateKey.generate()
(target/'client/key.pem').write_bytes(private.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
public = private.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
(target/'server/public.json').write_text(json.dumps({'public_keys':{'qa':public}}))
(target/'client/config.json').write_text(json.dumps({'key_id':'qa','private_key_path':'/run/crm-session/key.pem'}))
for name, service in config['services'].items():
    service.pop('container_name', None)
    service.pop('ports', None)
    service['volumes'] = [v.replace('/tmp/load100:', '/tmp/vps-qa:') for v in service.get('volumes', [])]
    if name in {'erp','crm','background'}:
        product = 'mrerp' if name=='erp' else 'mrecrm'
        service['volumes'].append(f'{(root/"apps"/product/"backend").as_posix()}:/app:ro')
        service['volumes'].append(f'{(target/("server" if name=="erp" else "client")).as_posix()}:/run/crm-session:ro')
        env = service.setdefault('environment', {})
        if name=='erp':
            env.update(MRERP_ENV='production', MRERP_IDENTITY_MODE='native', MRERP_MOCK_IDENTITY='false',
                       MRERP_SECRET_KEY=secrets.token_urlsafe(64), MRERP_CRM_TEAM_READ_ACCESS='true',
                       MRERP_ALLOWED_HOSTS='erp,backend,localhost,127.0.0.1,testserver',
                       MRERP_CSRF_TRUSTED_ORIGINS='https://qa.invalid', MRERP_REDIS_URL='redis://redis:6379/1')
        else:
            env.update(CRM_ENV='production', CRM_SECRET_KEY=secrets.token_urlsafe(64),
                       MRERP_CONTEXT_URL='http://erp:8000/api/v1/integrations/crm/context/')
    if name=='driver':
        service.setdefault('environment', {})['LOAD_PHASES']='[[1,10],[25,30],[100,1800]]'
assert all(n.get('internal') for n in config['networks'].values())
assert config['services']['erp']['environment']['POSTGRES_DB']=='qa_erp'
assert config['services']['crm']['environment']['CRM_DB_NAME']=='qa_crm'
config['networks']['isolated']['ipam'] = {'config':[{'subnet':'10.254.232.0/24'}]}
(target/'compose.json').write_text(json.dumps(config,indent=2))
print('Prepared private isolated QA config; no containers started.')
