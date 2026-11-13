"""Verify CRM proxy survives a base-only frontend recreation. Never print secrets."""
import json
import subprocess


def check(files):
    command = ['docker', 'compose']
    for path in files:
        command += ['-f', path]
    result = subprocess.run(command + ['config', '--format', 'json'], capture_output=True, text=True)
    if result.returncode:
        raise SystemExit('Compose configuration could not be checked; no environment values printed.')
    config = json.loads(result.stdout)
    frontend = config['services']['frontend']
    assert frontend['environment']['VITE_CRM_PROXY_TARGET'] == 'http://crm-backend:8000'
    assert 'crm-bridge' in frontend['networks']
    assert 'default' in frontend['networks']
    if 'crm-backend' in config['services']:
        assert 'crm-bridge' in config['services']['crm-backend']['networks']
        assert config['services']['backend']['environment']['MRERP_CRM_TEAM_READ_ACCESS'] == 'true'
    print('PASS: CRM proxy and network: ' + ', '.join(files))


if __name__ == '__main__':
    check(['compose.yaml'])
    check(['compose.yaml', 'compose.crm.yaml'])
    check(['compose.yaml', 'compose.crm.yaml', 'compose.webcake-test.yaml'])
