"""Immediate consumption of a complete, freshly verified reader group."""
import os
import threading
import time
from .reader_client import MetaClient, MetaError


class VerifiedCostClient(MetaClient):
    def __init__(self, job, result, reader, error=None, record_metrics=False):
        super().__init__(deadline=reader.deadline, source=reader.source, expected_revision=job.source_revision)
        self.job_id = job.pk
        self.account_id = job.account.account_id
        self.query = {'account': self.account_id, 'from': str(job.date_from), 'to': str(job.date_to)}
        self.result = result
        self.error = error
        if record_metrics:
            self.request_count = reader.request_count
            self.operation_seconds = reader.operation_seconds
            self.source_metrics = reader.source_metrics

    def validate_job(self, job):
        if self.error:
            raise self.error
        if (job.pk != self.job_id or not job.insights_only or job.source_revision != self.revision
                or job.account.account_id != self.account_id
                or (str(job.date_from), str(job.date_to)) != (self.query['from'], self.query['to'])):
            raise MetaError('invalid_data')
        if time.monotonic() >= self.deadline:
            raise MetaError('timeout')

    def prepare_account_insights(self, account, start, end, *, cost_only=False):
        if not cost_only or {'account': account, 'from': str(start), 'to': str(end)} != self.query:
            raise MetaError('invalid_data')
        self.prepared = (self.query, {**self.result, 'cursor': None})

    def get(self, path, params):
        if path != self.account_id or params != {'fields': 'id,name,currency,timezone_name'}:
            raise MetaError('invalid_data')
        return self.result['account']

    def pages(self, path, params):
        if self.prepared is None:
            self.prepare_account_insights(self.account_id, self.query['from'], self.query['to'], cost_only=True)
        yield from super().pages(path, params)
        self.page_count = self.result['pages']

    def call(self, operation, params=None):
        # A prepared response cannot be used to fetch or authorize another query.
        raise MetaError('invalid_data')

    def verify_read_only(self):
        if self.error:
            raise self.error
        if time.monotonic() >= self.deadline:
            raise MetaError('timeout')
        return {'revision': self.revision}


_RUNS = {}
_RUN_LOCK = threading.Lock()
RUN_MARGIN_SECONDS = 120


def run_read_enabled():
    """ADR-0078: verify ads_read and list account metadata once per run."""
    return os.getenv('FACEBOOK_CPQC_RUN_READ', '0') == '1'


MAX_RUNS = 8


def _run_id(reader, key, fresh=False, on_listing=None):
    # One run per collection (ADR-0078 "per run"), never shared across
    # collections. Process memory only; the reader enforces expiry/revision and
    # CRM still verifies the source before and after every publication.
    with _RUN_LOCK:
        cached = _RUNS.get(key)
        if cached and not fresh and cached[1] - RUN_MARGIN_SECONDS > time.monotonic():
            return cached[0]
    started = time.monotonic()
    result = reader.call('cost-run', {})
    run, ttl = result.get('run'), result.get('expires_in')
    if (not isinstance(run, str) or len(run) != 32 or any(c not in '0123456789abcdef' for c in run)
            or type(ttl) is not int or ttl <= RUN_MARGIN_SECONDS):
        raise MetaError('invalid_data')
    with _RUN_LOCK:
        # ADR-0080: several sources may collect at once; keep one run per
        # (revision, collection) instead of discarding another source's run.
        now = time.monotonic()
        for stale in [k for k, v in _RUNS.items() if v[1] <= now or k[1] == key[1]]:
            del _RUNS[stale]
        while len(_RUNS) >= MAX_RUNS:
            del _RUNS[min(_RUNS, key=lambda k: _RUNS[k][1])]
        _RUNS[key] = (run, started + ttl)
    if on_listing is not None and isinstance(result.get('listing'), list):
        on_listing(result['listing'])
    return run


class _LegacySingle(Exception):
    """A lone account cannot use cost-group without a run; use the original path."""


def _read_group(reader, jobs, query, collection_id):
    if not run_read_enabled():
        return reader.call('cost-group', query)
    key = (jobs[0].source_revision, str(collection_id))
    connection = jobs[0].account.connection

    def listed(rows):
        # ADR-0080: newly granted accounts of a Team source join the next slot.
        from .source_accounts import add_listed_accounts
        try:
            add_listed_accounts(connection.pk, jobs[0].source_revision, rows)
        except Exception:
            pass  # never let account discovery break the cost read
    try:
        run = _run_id(reader, key, on_listing=listed)
    except MetaError as exc:
        # An older reader without cost-run (or an unusable listing): keep the
        # ADR-0077 group read, which verifies ads_read itself at both ends.
        if exc.code != 'invalid_data':
            raise
        if len(jobs) < 2:
            raise _LegacySingle() from None
        return reader.call('cost-group', query)
    try:
        return reader.call('cost-group', {**query, 'run': run})
    except MetaError as exc:
        if exc.code != 'run':
            raise
    # Reader restarted or the run expired: begin exactly one new verified run.
    return reader.call('cost-group', {**query, 'run': _run_id(reader, key, fresh=True, on_listing=listed)})


def collect_cost_group(jobs, collection_id=None):
    from .campaigns import _collect_campaigns
    first = jobs[0]
    from .facebook_tokens import account_source
    # ADR-0124: a group is read with the token of its accounts (every job carries that token's revision).
    reader = MetaClient(deadline=time.monotonic() + 540, source=account_source(first.account)[0], expected_revision=first.source_revision or 'invalid')
    reader.fetch_period = (first.date_from, first.date_to)
    error, accounts = None, {}
    try:
        if (not (1 if run_read_enabled() else 2) <= len(jobs) <= 3 or len({j.account.account_id for j in jobs}) != len(jobs)
                or any(not j.insights_only or (j.date_from, j.date_to, j.source_revision, j.revision, j.account.connection_id, j.actor_uuid)
                       != (first.date_from, first.date_to, first.source_revision, first.revision, first.account.connection_id, first.actor_uuid) for j in jobs)):
            raise MetaError('invalid_data')
        result = _read_group(reader, jobs, {'accounts': ','.join(j.account.account_id for j in jobs),
            'from': str(first.date_from), 'to': str(first.date_to)}, collection_id)
        accounts = result.get('accounts')
        if (result.get('complete') is not True or result.get('revision') != first.source_revision
                or (result.get('from'), result.get('to')) != (str(first.date_from), str(first.date_to))
                or not isinstance(accounts, dict) or set(accounts) != {j.account.account_id for j in jobs}):
            raise MetaError('invalid_data')
        for entry in accounts.values():
            if not isinstance(entry, dict) or (entry not in ({'error': 'invalid_data'}, {'error': 'permission'}) and (
                    not isinstance(entry.get('account'), dict) or not isinstance(entry.get('data'), list)
                    or type(entry.get('pages')) is not int or not 1 <= entry['pages'] <= 10000)):
                raise MetaError('invalid_data')
        if all(entry == {'error': 'permission'} for entry in accounts.values()):
            # Every account refused: either each grant was removed, or the token lost
            # ads_read. One status check tells them apart; a token-wide loss stays fatal.
            reader.call('status')
    except _LegacySingle:
        from .campaigns import collect_campaigns
        return collect_campaigns(str(first.pk))
    except Exception as exc:
        error = exc if isinstance(exc, MetaError) else MetaError('internal')
    for index, job in enumerate(jobs):
        entry = accounts.get(job.account.account_id, {}) if error is None else {}
        # ADR-0080: a 403 on one account fails that account only (isolated in scheduled runs).
        failure = error or ((MetaError('account_permission') if entry['error'] == 'permission' else MetaError(entry['error']))
                            if entry.get('error') else None)
        _collect_campaigns(str(job.pk), VerifiedCostClient(job, entry, reader, failure, record_metrics=index == 0))
