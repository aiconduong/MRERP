"""Operator-only page routing file editor; never prints credentials or order data."""
import argparse
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--file', required=True)
    p.add_argument('--page-id', required=True, type=UUID)
    p.add_argument('--ads-code', required=True)
    p.add_argument('--enabled', choices=['true', 'false'], required=True)
    p.add_argument('--version', type=int, required=True)
    p.add_argument('--reason', required=True)
    a = p.parse_args()
    path = Path(a.file).resolve()
    code = a.ads_code.strip().upper()
    if not re.fullmatch(r'[A-Z0-9_-]{1,64}', code) or not a.reason.strip():
        p.error('Invalid Ads code or empty reason')
    lock = path.with_suffix('.lock')
    fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    temporary = path.with_suffix('.next')
    try:
        original = path.read_bytes()
        data = json.loads(original.decode('utf-8-sig'))
        if data['version'] != a.version:
            p.error('Version changed; read the current file before retrying')
        previous = data['pages'].get(str(a.page_id))
        data['pages'][str(a.page_id)] = {'enabled': a.enabled == 'true', 'ads_code': code}
        data['version'] += 1
        data['last_change'] = {'at': datetime.now(timezone.utc).isoformat(),
                               'reason': a.reason, 'page_id': str(a.page_id), 'before': previous}
        # Each version is retained; no credentials in this file.
        backup = path.with_name(path.name + '.v' + str(a.version))
        with backup.open('xb') as out:
            out.write(original)
        with temporary.open('w', encoding='utf-8') as out:
            json.dump(data, out, ensure_ascii=False, indent=2)
            out.flush()
            os.fsync(out.fileno())
        os.replace(temporary, path)
        print('Saved version', data['version'])
    finally:
        os.close(fd)
        lock.unlink()
        temporary.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
