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


def code_owning_leaders(ctx, teams):
    """Leaders of these Teams who own a code in their Team's Ads code table."""
    leaders = {str(e['uuid']): str(e.get('team_uuid')) for e in ctx.get('performance_employees', ctx.get('employees', []))
               if e.get('rank') == 'leader' and str(e.get('team_uuid')) in teams}
    if not leaders:
        return set()
    from .models import AdsCodeAlias
    owners = AdsCodeAlias.objects.filter(team_uuid__in=set(leaders.values()), employee_uuid__in=list(leaders)).values_list('team_uuid', 'employee_uuid')
    return {str(e) for t, e in owners if leaders.get(str(e)) == str(t)}


def filter_ads_report(report, ctx=None):
    excluded = excluded_ads_employees() | {
        v.strip() for v in os.environ.get('CRM_REPORT_HIDDEN_EMPLOYEE_UUIDS', '').split(',') if v.strip()
    }
    allowed = ads_employee_ids(ctx) if ctx is not None else None
    if ctx is not None:
        excluded = set()
        # ADR-0102: people who left keep their rows for the days they ran (rankings still use current staff only).
        allowed |= {str(e['uuid']) for e in ctx.get('former_employees', []) if e.get('job_title') in ADS_TITLES}
        # User 01/12/2026: a Leader who owns an Ads code of the Team keeps a row (not a ranking, not a tab).
        allowed |= code_owning_leaders(ctx, {str(r.get('team_uuid')) for r in report['groups'].get('employee_uuid', []) if r.get('team_uuid')})
        # ADR-0122: an ERP person a Leader added as a report tab keeps a row, whatever the job title.
        from .report_tabs import allowed_targets
        for team in {str(r.get('team_uuid')) for r in report['groups'].get('employee_uuid', []) if r.get('team_uuid')}:
            allowed |= allowed_targets(ctx, team)
    # Totals and per-day aggregates intentionally retain the excluded person's cost.
    groups = dict(report['groups'])
    for key in ('employee_uuid', 'employee_date'):
        # ADR-0128 (user 03/12/2026): the Team's one "Chưa nhận diện" row (cost and orders of Ads codes no ERP
        # profile holds yet) stays visible; cpqc builds it only for viewers who read the whole Team.
        groups[key] = [r for r in groups.get(key, []) if str(r.get('key', '')).endswith('/__unassigned__')
                       or (r.get('employee_uuid') not in excluded
                           and (allowed is None or str(r.get('employee_uuid') or r.get('key')) in allowed)
                           and str(r.get('key', '')).split('/')[-1] not in {'__unassigned__', 'unassigned'})]
    return {**report, 'groups': groups}
