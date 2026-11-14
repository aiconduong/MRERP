"""One bounded CPQC read. Without a run: fresh authorization at both ends.
With an ADR-0078 run: authorization at run start and again by CRM before publication."""
import json
import re
from meta import MetaError, check_period

ACCOUNT_FIELDS = 'id,name,currency,timezone_name'
INSIGHT_FIELDS = 'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency'
MAX_RESULT_BYTES = 7 * 1024 * 1024


def read_cost_group(client, query, params, token, revision, revision_of, token_value, run=None):
    result = {}
    deadline = client.deadline
    # Reserve time for the mandatory final permission request, including pacing.
    client.deadline = deadline - 70
    size = 0

    def current():
        if revision_of(token_value()) != revision:
            raise MetaError('revision')

    def clean(row, fields):
        if not isinstance(row, dict) or any(not isinstance(row.get(k), str) or token in row[k] for k in fields.split(',')):
            raise MetaError('invalid_data')
        return {key: row[key] for key in fields.split(',')}

    for account_id in query['accounts'].split(','):
        try:
            current()
            # Do not carry the previous account's timezone to the metadata GET.
            client.account_timezone = None
            listed = run['accounts'].get(account_id) if run else None
            # A run reuses its verified me/adaccounts listing; an account absent
            # from that listing keeps the original per-account metadata GET.
            account = clean(listed or client.get(account_id, {'fields': ACCOUNT_FIELDS}), ACCOUNT_FIELDS)
            if account['id'].removeprefix('act_') != account_id.removeprefix('act_'):
                raise MetaError('invalid_data')
            client.account_timezone = account['timezone_name']
            check_period(params, client.account_timezone)
            rows, cursors, pages = [], set(), 0
            page_params = dict(params)
            while True:
                current()
                raw = client.get(account_id + '/insights', page_params)
                if not isinstance(raw, dict) or not isinstance(raw.get('data'), list):
                    raise MetaError('invalid_data')
                page = [clean(row, INSIGHT_FIELDS) for row in raw['data']]
                if any(row['account_id'] != account_id.removeprefix('act_') or row['account_currency'] != account['currency'] for row in page):
                    raise MetaError('invalid_data')
                size += len(json.dumps(page).encode())
                rows.extend(page)
                pages += 1
                if len(rows) > 100000 or size > MAX_RESULT_BYTES or pages > 10000:
                    # A group budget is not evidence of malformed source data.
                    # Fail the group retryably so CRM falls back to single reads.
                    raise MetaError('timeout')
                paging = raw.get('paging') or {}
                if not isinstance(paging, dict):
                    raise MetaError('invalid_data')
                if not paging.get('next'):
                    break
                cursor = (paging.get('cursors') or {}).get('after')
                if not isinstance(cursor, str) or not re.fullmatch(r'[A-Za-z0-9_=+/.~-]{1,4096}', cursor) or token in cursor or cursor in cursors:
                    raise MetaError('invalid_data')
                cursors.add(cursor)
                page_params['after'] = cursor
            current()
            check_period(params, client.account_timezone)
            result[account_id] = {'account': account, 'data': rows, 'pages': pages}
        except MetaError as error:
            # Malformed account data is isolated; never return its partial pages.
            # ADR-0080: a 403 on one account is isolated too. Token-wide loss of
            # ads_read is still caught by the final check (or by CRM before
            # publication inside a run). Deadline and source-wide errors invalidate the group.
            if error.code not in {'invalid_data', 'permission'}:
                raise
            result[account_id] = {'error': error.code}
    client.deadline = deadline
    client.account_timezone = None
    current()
    if run is None:
        client.verify_read_only()
        current()
    check_period(params)
    return {'revision': revision, 'accounts': result, 'timing': client.metrics,
            'from': query['from'], 'to': query['to'], 'complete': True}
