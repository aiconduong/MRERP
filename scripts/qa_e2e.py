"""Run each browser spec against freshly seeded, explicitly isolated QA PostgreSQL.

Never point E2E_BASE_URL at a live application: this runner resets only the
database named by MRERP_QA_DATABASE and requires a loopback QA browser URL.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / 'apps/mrerp/frontend'
FIXTURES = FRONTEND / 'e2e/fixtures'


def run(args, log=None, cwd=ROOT):
    result = subprocess.run(args, cwd=cwd, stdout=log, stderr=subprocess.STDOUT if log else None)
    if result.returncode:
        raise RuntimeError(f'QA command failed: {Path(str(args[0])).name} (exit {result.returncode})')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', default='tmp/qa-e2e')
    parser.add_argument('specs', nargs='*')
    args = parser.parse_args()
    sys.path.insert(0, str(ROOT / 'apps/mrerp/backend'))
    sys.path.insert(0, str(FIXTURES))
    import django
    django.setup()
    from django.conf import settings
    from django.core.management import call_command
    from scratch_database import require_scratch_database
    require_scratch_database(settings.DATABASES['default'], ROOT / 'tmp')
    url = urlsplit(os.environ.get('E2E_BASE_URL', ''))
    if url.hostname not in {'127.0.0.1', 'localhost'} or url.port in {None, 4173, 4180}:
        raise SystemExit('E2E_BASE_URL must be an isolated loopback QA port, not local/demo.')
    if not os.environ.get('E2E_DEMO_PASSWORD'):
        raise SystemExit('Set E2E_DEMO_PASSWORD for disposable QA accounts.')
    output = (ROOT / args.output).resolve()
    if not output.is_relative_to(ROOT / 'tmp'):
        raise SystemExit('Evidence must be saved under ignored tmp/.')
    output.mkdir(parents=True, exist_ok=True)
    from source_workbook import generate
    workbook = output / 'synthetic-source-60.xlsx'
    generate(workbook)
    os.environ['E2E_ATTENDANCE_FILE'] = str(workbook)
    os.environ['E2E_PYTHON'] = sys.executable
    specs = args.specs or [p.name for p in sorted((FRONTEND / 'e2e').glob('*.spec.ts'))]
    results = []
    for spec in specs:
        if Path(spec).name != spec or not (FRONTEND / 'e2e' / spec).is_file():
            raise SystemExit('Only existing E2E spec filenames are accepted.')
        call_command('flush', interactive=False, verbosity=0)
        call_command('seed_demo', password=os.environ['E2E_DEMO_PASSWORD'], verbosity=0)
        run([sys.executable, str(FIXTURES / 'hr_demo.py')])
        command = ['node', str(FRONTEND / 'node_modules/@playwright/test/cli.js'), 'test', '-c', 'playwright.config.ts', spec,
                   '--reporter=json', '--output', str(output / spec / 'artifacts')]
        report = output / spec / 'report.json'
        report.parent.mkdir(parents=True, exist_ok=True)
        with report.open('w', encoding='utf-8') as stream:
            result = subprocess.run(command, cwd=FRONTEND, stdout=stream, stderr=subprocess.PIPE)
        (report.parent / 'stderr.log').write_bytes(result.stderr)
        results.append({'spec':spec, 'exit_code': result.returncode})
        (output / 'summary.json').write_text(json.dumps(results, indent=2), encoding='utf-8')
        print(f'{spec}: {"PASS" if result.returncode == 0 else "FAIL"}', flush=True)
    return int(any(r['exit_code'] for r in results))


if __name__ == '__main__':
    raise SystemExit(main())
