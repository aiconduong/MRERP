"""Validate merged production topology without printing interpolated secrets."""
import json
import os
import subprocess

command = ['docker','compose','-p','mrerp-production-check']
for filename in ['compose.yaml','compose.crm.yaml','compose.webcake-test.yaml','compose.vps-candidate.yaml','compose.vps-production.yaml']:
    command += ['-f',filename]
command += ['--profile','*','config','--format','json']
environment = dict(os.environ, ERP_VPS_IMAGE='mrerp:qa-release',CRM_VPS_IMAGE='mrecrm:qa-release',
                   FRONTEND_VPS_IMAGE='mrerp-frontend:qa-release', PUBLIC_DOMAIN='qa.invalid',
                   CRM_COMPANY_READ_TEAM_UUIDS='00000000-0000-0000-0000-000000000001')
result = subprocess.run(command,env=environment,capture_output=True,text=True)
if result.returncode:
    raise SystemExit('Production Compose validation failed; output withheld to protect secrets.')
services = json.loads(result.stdout)['services']
for name,service in services.items():
    if name != 'edge':
        assert not service.get('ports'), f'Public port outside edge: {name}'
for name in ['backend','worker','beat']:
    env=services[name]['environment']
    assert env['MRERP_IDENTITY_MODE']=='native' and env['MRERP_MOCK_IDENTITY']=='false'
    assert any(m['target']=='/run/crm-session' and m.get('read_only') for m in services[name]['volumes'])
for name in ['crm-backend','crm-worker','crm-beat','webcake-webhook-worker']:
    assert services[name]['environment']['CRM_ENV']=='production'
    assert any(m['target']=='/run/crm-session' and m.get('read_only') for m in services[name]['volumes'])
for name in ['worker','beat','crm-worker','crm-beat','webcake-webhook-worker']:
    assert 'cutover' in services[name]['profiles']
assert services['frontend']['command']==['node','production-server.mjs']
assert not services['frontend'].get('build')
assert {p['target'] for p in services['edge']['ports']}=={80,443}
assert 'legacy-local-tunnel' in services['webcake-test-tunnel']['profiles']
print('Production topology valid: edge-only ports, native Identity, signed bridge mounts, explicit cutover workers.')
