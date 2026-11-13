"""Read-only provenance for the employee/day Reload scope."""
from .models import CampaignCoverage
from .employee_cpqc import known_account_ids, overlays


def source_status(team, employee, day, readable_accounts, selected_account=None):
    known = set(known_account_ids(team, employee))
    accounts = [a for a in readable_accounts if a.pk in known
                and (not selected_account or str(a.pk) == selected_account)]
    covers = list(CampaignCoverage.objects.filter(account__in=accounts, date=day)
                  .select_related('reset').defer('reset__payload', 'reset__resolved'))
    effective = {c.account_id: c.reset for c in covers}
    for c in overlays(accounts, day, day, covers):
        if str(c.employee_uuid) == employee:
            effective[c.account_id] = c.reset
    published = [effective[a.pk] for a in accounts if a.pk in effective
                 and effective[a.pk].status == 'complete'
                 and effective[a.pk].currency == a.currency
                 and effective[a.pk].fetched_at]
    latest = max((r.fetched_at for r in published), default=None)
    return {'scope': 'known_employee_accounts', 'expected': len(accounts),
            'published': len(published),
            'last_fetched_at': latest.isoformat() if latest else None}


def refresh_permission(ctx, team, day):
    from .current_month import allowed, bounds
    if ctx['role'] not in {'ceo', 'leader'}:
        return False, 'Chỉ CEO/Leader được lấy lại dữ liệu.'
    if ctx.get('team_read_access') and team not in {t['uuid'] for t in ctx.get('write_teams', [])}:
        return False, 'Bạn chỉ có quyền xem Team này.'
    if not allowed(day, day) or day > bounds()[1]:
        return False, 'Chỉ lấy lại ngày đã đến trong tháng hiện tại.'
    return True, ''
