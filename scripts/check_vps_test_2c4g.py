"""Read-only merged Compose check. No up/build/migrations or local secrets."""
import json
import os
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = ['compose.yaml', 'compose.crm.yaml', 'compose.webcake-test.yaml',
         'compose.vps-candidate.yaml', 'compose.vps-production.yaml',
         'compose.vps-test-2c4g.yaml']
environment = dict(os.environ, ERP_VPS_IMAGE='mrerp:qa', CRM_VPS_IMAGE='mrecrm:qa',
                   FRONTEND_VPS_IMAGE='mrerp-frontend:qa', PUBLIC_DOMAIN='qa.invalid',
                   CRM_COMPANY_READ_TEAM_UUIDS='00000000-0000-0000-0000-000000000001',
                   POSTGRES_DB='qa_erp', POSTGRES_USER='qa_erp', POSTGRES_PASSWORD='qa-only',
                   CRM_DB_PASSWORD='qa-only', MRERP_SECRET_KEY='x'*60, CRM_SECRET_KEY='y'*60,
                   COMPOSE_PROFILES='', COMPOSE_PROJECT_NAME='mrerp-vps-test-check')
with tempfile.TemporaryDirectory() as tmp:
    empty_env = Path(tmp) / 'empty.env'
    empty_env.write_text('')
    command = ['docker', 'compose', '--env-file', str(empty_env), '-p', 'mrerp-vps-test-check']
    for filename in FILES:
        command += ['-f', str(ROOT / filename)]
    result = subprocess.run(command + ['--profile', '*', 'config', '--format', 'json'],
                            cwd=ROOT, env=environment, capture_output=True, text=True)
    if result.returncode:
        raise SystemExit('Compose validation failed; raw output withheld to avoid leaking configuration.')
services = json.loads(result.stdout)['services']
disabled = ['worker', 'beat', 'crm-worker', 'crm-beat', 'facebook-reader', 'webcake-test-tunnel']
for name in disabled:
    assert services[name]['profiles'] == ['disabled-vps-test'], name
assert services['webcake-webhook-worker']['profiles'] == ['webhook-test']
assert services['webcake-webhook-worker']['user'] == '1001:1001'
for name in ['crm-backend', 'webcake-webhook-worker']:
    assert services[name]['environment']['WEBCAKE_PAGE_ACCESS_FILE'] == '/run/webcake-test/page-access.json'
active = {k: v for k, v in services.items() if not v.get('profiles') or v['profiles'] == ['webhook-test']}
assert sum(int(s['mem_limit']) for s in active.values()) <= 3200 * 1024**2
for name, service in services.items():
    if name != 'edge':
        assert not service.get('ports'), name
    assert not service.get('container_name'), name
for name in ['backend', 'crm-backend']:
    assert services[name]['environment']['GUNICORN_WORKERS'] == '1'
assert services['backend']['environment']['MRERP_IDENTITY_MODE'] == 'native'
assert services['backend']['environment']['MRERP_MOCK_IDENTITY'] == 'false'
assert not services['webcake-test-gateway'].get('profiles')
assert services['frontend']['command'] == ['node', 'production-server.mjs']
assert any(v['source'].endswith('Caddyfile.test') and v['target'] == '/etc/caddy/Caddyfile'
           for v in services['edge']['volumes'])
assert {p['target'] for p in services['edge']['ports']} == {80, 443}
print('PASS: isolated test topology; native login; edge-only ports; schedules/reader/tunnel off.')
print('Container RAM ceilings including webhook worker: '
      f'{sum(int(s["mem_limit"]) for s in active.values()) // 1024**2} MiB. Not a measured RAM usage.')
