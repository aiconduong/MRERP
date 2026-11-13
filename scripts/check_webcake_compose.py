"""Regression check: ordinary CRM deploys must retain private webhook mounts.

Uses Compose's resolved model; never prints its environment or secrets.
"""
import json
import subprocess


def check(files):
    command = ['docker', 'compose']
    for filename in files:
        command += ['-f', filename]
    result = subprocess.run(command + ['config', '--format', 'json'], capture_output=True, text=True)
    if result.returncode:
        raise SystemExit('Compose config failed; check local environment (secrets not printed).')
    services = json.loads(result.stdout)['services']
    consumers = ['crm-backend', 'crm-worker']
    if 'webcake-webhook-worker' in services:
        consumers.append('webcake-webhook-worker')
    for name in consumers:
        service = services[name]
        mounts = {v['target']: v for v in service['volumes']}
        for target in ('/run/webcake-test', '/run/webcake-teams', '/run/webcake-blacklist'):
            assert target in mounts, f'{name}: missing {target}'
            expected_read_only = not (name == 'crm-backend' and target == '/run/webcake-blacklist')
            assert bool(mounts[target].get('read_only', False)) == expected_read_only, f'{name}: wrong access {target}'
        assert service['environment']['WEBCAKE_TEAM_CONFIG_DIR'] == '/run/webcake-teams'
    print('PASS: ' + ', '.join(files))


if __name__ == '__main__':
    check(['compose.yaml', 'compose.crm.yaml'])
    check(['compose.yaml', 'compose.crm.yaml', 'compose.webcake-test.yaml'])
