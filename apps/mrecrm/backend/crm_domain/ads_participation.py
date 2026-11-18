import os

# ERP positions (ADR-0084): platform-specific Ads titles plus the legacy label until HR re-assigns.
ADS_TITLES = {'Ads Facebook', 'Ads Shopee', 'Ads Google', 'Ads TikTok', 'Nhân sự chạy Ads'}


def ads_employee_ids(ctx):
    """ERP-owned position, never inferred from CRM permissions or source spend."""
    return {str(e['uuid']) for e in ctx.get('performance_employees', ctx.get('employees', []))
            if e.get('job_title') in ADS_TITLES
            and e.get('rank') not in {'leader', 'manager', 'ceo'}}


def excluded_ads_employees():
    return {v.strip() for v in os.environ.get('ADS_EXCLUDED_EMPLOYEE_UUIDS', '').split(',') if v.strip()}


def excluded_ads_ranking_employees():
    return excluded_ads_employees() | {
        v.strip() for v in os.environ.get('ADS_RANKING_EXCLUDED_EMPLOYEE_UUIDS', '').split(',') if v.strip()
    }


def filter_ads_ranking(payload, ctx=None):
    excluded = excluded_ads_ranking_employees() if ctx is None else set()
    allowed = ads_employee_ids(ctx) if ctx is not None else None
    if not payload:
        return payload
    rows = [dict(r) for r in payload.get('results', []) if r.get('employee_uuid') not in excluded
            and (allowed is None or str(r.get('employee_uuid')) in allowed)]
    ranks = {rank: i + 1 for i, rank in enumerate(sorted({r['rank'] for r in rows if r.get('rank') is not None}))}
    for row in rows:
        if row.get('rank') is not None:
            row['rank'] = ranks[row['rank']]
    return {**payload, 'results': rows}


def filter_ads_report(report, ctx=None):
    excluded = excluded_ads_employees() | {
        v.strip() for v in os.environ.get('CRM_REPORT_HIDDEN_EMPLOYEE_UUIDS', '').split(',') if v.strip()
    }
    allowed = ads_employee_ids(ctx) if ctx is not None else None
    if ctx is not None:
        excluded = set()
    # Totals and per-day aggregates intentionally retain the excluded person's cost.
    groups = dict(report['groups'])
    for key in ('employee_uuid', 'employee_date'):
        groups[key] = [r for r in groups.get(key, [])
                       if r.get('employee_uuid') not in excluded
                       and (allowed is None or str(r.get('employee_uuid') or r.get('key')) in allowed)
                       and str(r.get('key', '')).split('/')[-1] not in {'__unassigned__', 'unassigned'}]
    return {**report, 'groups': groups}
