"""Restore isolated QA databases and compare every application table, no row output."""
import json
import subprocess
import time
from pathlib import Path

CONTAINER = 'mrerp-vps-qa-db-1'


def execute(*args):
    result = subprocess.run(['docker', 'exec', CONTAINER, *args], capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError('QA restore command failed; database output withheld.')
    return result.stdout.strip()


def sql(database, query):
    assert database in {'qa_erp', 'qa_crm', 'qa_restore_erp', 'qa_restore_crm'}
    return execute('psql', '-U', 'qa', '-d', database, '-XAt', '-v', 'ON_ERROR_STOP=1', '-c', query)


def fingerprint(database):
    tables = sql(database, "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename").splitlines()
    result = {}
    for table in tables:
        if not table.replace('_', '').isalnum():
            raise ValueError('Unexpected table name')
        # Hash on the server: credentials, customer records and payloads never leave it.
        value = sql(database, f'''SELECT count(*)::text || ':' || COALESCE(md5(string_agg(h, '' ORDER BY h)), '')
            FROM (SELECT md5(row_to_json(t)::text) AS h FROM "{table}" t) hashed_rows''')
        result[table] = value
    return result


def main():
    evidence = []
    for product in ('erp', 'crm'):
        source, target = 'qa_' + product, 'qa_restore_' + product
        # Refuse to replace an existing database, even in QA.
        if sql(source, f"SELECT 1 FROM pg_database WHERE datname='{target}'"):
            raise RuntimeError('QA restore target already exists; refusing overwrite')
        started = time.monotonic()
        before = fingerprint(source)
        dump = '/tmp/' + target + '.dump'
        execute('pg_dump', '-U', 'qa', '-d', source, '-Fc', '-f', dump)
        execute('createdb', '-U', 'qa', target)
        try:
            execute('pg_restore', '-U', 'qa', '-d', target, '--exit-on-error', dump)
            after = fingerprint(target)
            matched = before == after
            evidence.append({'product': product, 'tables': len(before), 'matched': matched,
                             'seconds': round(time.monotonic()-started, 2), 'fingerprints': before})
            if not matched:
                raise RuntimeError('QA restored table fingerprints differ')
        finally:
            execute('dropdb', '-U', 'qa', target)
            execute('rm', '--', dump)
    Path('tmp/vps-qa/restore.json').write_text(json.dumps(evidence, indent=2))
    print(json.dumps([{k: v for k, v in item.items() if k != 'fingerprints'} for item in evidence]))


if __name__ == '__main__':
    main()
