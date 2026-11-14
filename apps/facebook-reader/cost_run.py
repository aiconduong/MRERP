"""ADR-0078: one ads_read check and one account-metadata listing per scheduled CPQC run.

The run lives only in this process memory. It is bound to the token revision,
expires quickly and never stores Insights rows, cursors or the token itself.
A restart, expiry or token change makes CRM begin a new run.
"""
import re
import secrets
import threading
import time
from meta import MetaError

ACCOUNT_FIELDS = 'id,name,currency,timezone_name'
TTL_SECONDS = 1800
MAX_RUNS = 8
MAX_ACCOUNTS = 5000
_RUNS = {}
_LOCK = threading.Lock()


def begin(client, token, revision):
    """Caller has just verified ads_read on this client."""
    accounts = {}
    for row in client.pages('me/adaccounts', {'fields': ACCOUNT_FIELDS}):
        fields = ACCOUNT_FIELDS.split(',')
        if (not isinstance(row, dict) or any(not isinstance(row.get(k), str) or token in row[k] for k in fields)
                or not re.fullmatch(r'act_\d{1,40}', row['id'])):
            raise MetaError('invalid_data')
        if row['id'] in accounts or len(accounts) >= MAX_ACCOUNTS:
            raise MetaError('invalid_data')
        accounts[row['id']] = {k: row[k] for k in fields}
    run_id = secrets.token_hex(16)
    now = time.monotonic()
    with _LOCK:
        for key in [k for k, v in _RUNS.items() if v['expires'] <= now]:
            del _RUNS[key]
        while len(_RUNS) >= MAX_RUNS:
            del _RUNS[min(_RUNS, key=lambda k: _RUNS[k]['expires'])]
        _RUNS[run_id] = {'revision': revision, 'accounts': accounts, 'expires': now + TTL_SECONDS}
    # ADR-0080: the same verified listing lets CRM add newly granted accounts of a
    # Team source without another request. Metadata only, never Insights.
    return {'revision': revision, 'run': run_id, 'accounts': len(accounts), 'listing': list(accounts.values()),
            'expires_in': TTL_SECONDS, 'timing': client.metrics}


def lookup(run_id, revision):
    with _LOCK:
        run = _RUNS.get(run_id)
        if run and run['expires'] <= time.monotonic():
            del _RUNS[run_id]
            run = None
    if not run or run['revision'] != revision:
        # CRM begins a new run; never fall back to an unverified read.
        raise MetaError('run')
    return run
