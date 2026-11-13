"""Immediate consumption of a complete, freshly verified reader group."""
import time
from .reader_client import MetaClient, MetaError


class VerifiedCostClient(MetaClient):
    def __init__(self, job, result, reader, error=None, record_metrics=False):
        super().__init__(deadline=reader.deadline, expected_revision=job.source_revision)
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


def collect_cost_group(jobs):
    from .campaigns import _collect_campaigns
    first = jobs[0]
    reader = MetaClient(deadline=time.monotonic() + 540, expected_revision=first.source_revision or 'invalid')
    reader.fetch_period = (first.date_from, first.date_to)
    error, accounts = None, {}
    try:
        if (not 2 <= len(jobs) <= 3 or len({j.account.account_id for j in jobs}) != len(jobs)
                or any(not j.insights_only or (j.date_from, j.date_to, j.source_revision, j.revision, j.account.connection_id, j.actor_uuid)
                       != (first.date_from, first.date_to, first.source_revision, first.revision, first.account.connection_id, first.actor_uuid) for j in jobs)):
            raise MetaError('invalid_data')
        result = reader.call('cost-group', {'accounts': ','.join(j.account.account_id for j in jobs),
            'from': str(first.date_from), 'to': str(first.date_to)})
        accounts = result.get('accounts')
        if (result.get('complete') is not True or result.get('revision') != first.source_revision
                or (result.get('from'), result.get('to')) != (str(first.date_from), str(first.date_to))
                or not isinstance(accounts, dict) or set(accounts) != {j.account.account_id for j in jobs}):
            raise MetaError('invalid_data')
        for entry in accounts.values():
            if not isinstance(entry, dict) or (entry != {'error': 'invalid_data'} and (
                    not isinstance(entry.get('account'), dict) or not isinstance(entry.get('data'), list)
                    or type(entry.get('pages')) is not int or not 1 <= entry['pages'] <= 10000)):
                raise MetaError('invalid_data')
    except Exception as exc:
        error = exc if isinstance(exc, MetaError) else MetaError('internal')
    for index, job in enumerate(jobs):
        entry = accounts.get(job.account.account_id, {}) if error is None else {}
        failure = error or (MetaError('invalid_data') if entry.get('error') else None)
        _collect_campaigns(str(job.pk), VerifiedCostClient(job, entry, reader, failure, record_metrics=index == 0))
