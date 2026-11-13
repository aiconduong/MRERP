"""Prepare/test the isolated CRM QA stack. Never resets the user's local/demo data."""
import argparse
import os
from pathlib import Path
import secrets
import subprocess

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'tmp/crm-qa'


def run(args, **kwargs):
    return subprocess.run(args, cwd=ROOT, check=True, **kwargs)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['prepare', 'backend', 'browser', 'stop'])
    action = parser.parse_args().action
    OUT.mkdir(parents=True, exist_ok=True)
    envfile = OUT / '.env'
    if not envfile.exists():
        envfile.write_text('\n'.join(f'{k}={secrets.token_urlsafe(32)}' for k in ['QA_DB_PASSWORD', 'QA_CRM_DB_PASSWORD', 'QA_SECRET_KEY', 'QA_CRM_SECRET_KEY', 'QA_DEMO_PASSWORD']) + '\n', encoding='utf-8')
    command = ['docker', 'compose', '-f', 'compose.crm-qa.yaml', '--env-file', str(envfile)]
    if action == 'prepare':
        run([*command, 'up', '-d', '--build'])
        for service in ['backend', 'crm-backend']:
            run([*command, 'exec', '-T', service, 'python', 'manage.py', 'migrate', '--noinput'])
            run([*command, 'exec', '-T', service, 'python', 'manage.py', 'shell', '-c', "exec(open('/qa-scripts/crm_qa_fixtures.py', encoding='utf-8').read())"])
    elif action == 'backend':
        run([*command, 'exec', '-T', 'crm-backend', 'python', 'manage.py', 'test', 'crm_domain', '--noinput'])
        run([*command, 'exec', '-T', 'backend', 'python', 'manage.py', 'test', 'people_domain.test_crm_bridge', '--noinput'])
    elif action == 'browser':
        values = dict(line.split('=', 1) for line in envfile.read_text().splitlines() if '=' in line)
        env = {**os.environ, 'E2E_DEMO_PASSWORD': values['QA_DEMO_PASSWORD'], 'CRM_QA_URL': 'http://127.0.0.1:4197', 'CRM_QA_FIXTURES': str(OUT)}
        subprocess.run(['node', 'node_modules/@playwright/test/cli.js', 'test', '-c', 'crm-e2e.config.ts', '--output', str(OUT / 'e2e')], cwd=ROOT / 'apps/mrerp/frontend', env=env, check=True)
    else:
        run([*command, 'stop'])


if __name__ == '__main__':
    main()
