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


def failures(report):
    """Short failure lines from a Playwright JSON report, for CI logs."""
    try:
        data = json.loads(report.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return ['report.json unreadable']
    lines = []
    def visit(suite, prefix):
        title = ' > '.join(t for t in (prefix, suite.get('title', '')) if t)
        for spec in suite.get('specs', []):
            for test in spec.get('tests', []):
                for result in test.get('results', []):
                    error = (result.get('error') or {}).get('message') or ''
                    if result.get('status') not in {'passed', 'skipped'} and error:
                        first = ' '.join(error.replace('\x1b', '').split())[:300]
                        lines.append(f"{spec.get('title', '')}: {first}")
        for child in suite.get('suites', []):
            visit(child, title)
    for suite in data.get('suites', []):
        visit(suite, '')
    for error in data.get('errors', []):
        lines.append(' '.join(str(error.get('message', '')).split())[:300])
    return lines[:5]


def shard(specs, value):
    if not value:
        return specs
    index, total = (int(part) for part in value.split('/'))
    if not 1 <= index <= total:
        raise SystemExit('--shard must be k/n with 1 <= k <= n.')
    return specs[index - 1::total]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', default='tmp/qa-e2e')
    parser.add_argument('--shard', help='Run every n-th spec, e.g. 2/6, for parallel CI jobs.')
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
    specs = shard(args.specs or [p.name for p in sorted((FRONTEND / 'e2e').glob('*.spec.ts'))], args.shard)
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
        if result.returncode:
            for line in failures(report) or [result.stderr.decode('utf-8', 'replace').strip()[-300:]]:
                print(f'  - {line}', flush=True)
    return int(any(r['exit_code'] for r in results))


if __name__ == '__main__':
    raise SystemExit(main())
