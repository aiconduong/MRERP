import os


def excluded_ads_employees():
    return {v.strip() for v in os.environ.get('ADS_EXCLUDED_EMPLOYEE_UUIDS', '').split(',') if v.strip()}


def excluded_ads_ranking_employees():
    return excluded_ads_employees() | {
        v.strip() for v in os.environ.get('ADS_RANKING_EXCLUDED_EMPLOYEE_UUIDS', '').split(',') if v.strip()
    }


def filter_ads_ranking(payload):
    from .job_titles import ads_employee_ids
    allowed = ads_employee_ids()
    if not payload:
        return payload
    rows = [dict(r) for r in payload.get('results', []) if str(r.get('employee_uuid')) in allowed]
    ranks = {rank: i + 1 for i, rank in enumerate(sorted({r['rank'] for r in rows if r.get('rank') is not None}))}
    for row in rows:
        if row.get('rank') is not None:
            row['rank'] = ranks[row['rank']]
    return {**payload, 'results': rows}
