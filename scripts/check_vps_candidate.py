"""Validate candidate merge without starting containers or printing secrets."""
import json
import os
import subprocess


def config(candidate=False):
    command = ['docker', 'compose', '-p', 'mrerp-vps-prepare']
    for path in ['compose.yaml', 'compose.crm.yaml', 'compose.webcake-test.yaml']:
        command += ['-f', path]
    if candidate:
        command += ['-f', 'compose.vps-candidate.yaml']
    command += ['--profile', '*', 'config', '--format', 'json']
    env = dict(os.environ, ERP_VPS_IMAGE='mrerp-vps-candidate:prepare',
               CRM_VPS_IMAGE='mrecrm-vps-candidate:prepare')
    result = subprocess.run(command, env=env, capture_output=True, text=True)
    if result.returncode:
        raise SystemExit('Compose validation failed; inspect configuration locally (output withheld).')
    return json.loads(result.stdout)['services']


base, candidate = config(), config(True)
for service in base:
    assert base[service].get('volumes', []) == candidate[service].get('volumes', []), f'Mount changed: {service}'
for service in ['db', 'backend', 'crm-backend', 'frontend']:
    assert not candidate[service].get('ports'), f'Unexpected published port: {service}'
for service in ['worker', 'beat', 'crm-worker', 'crm-beat', 'webcake-webhook-worker']:
    assert 'cutover' in candidate[service]['profiles'], f'Unexpected automatic worker: {service}'
for backend, workers in [('backend', ['worker', 'beat']),
                         ('crm-backend', ['crm-worker', 'crm-beat', 'webcake-webhook-worker'])]:
    for service in [backend, *workers]:
        assert candidate[service]['image'] == candidate[backend]['image'], f'Release mismatch: {service}'
        assert not candidate[service].get('build'), f'Unexpected server-side build: {service}'
assert candidate['backend']['environment']['MRERP_MOCK_IDENTITY'] == 'false'
assert candidate['backend']['environment']['MRERP_ENV'] == 'production'
assert candidate['crm-backend']['environment']['CRM_ENV'] == 'production'
assert 'legacy-local-tunnel' in candidate['webcake-test-tunnel']['profiles']
assert candidate['facebook-reader']['networks'] == base['facebook-reader']['networks']
print('Candidate checks passed: mounts preserved, ports closed, workers gated, production guards retained.')
