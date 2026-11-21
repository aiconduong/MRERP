"""ADR-0096: the CPQC detail of a GG unit cell lists the Team's stored Google Ads campaign reads.

Same numbers as the GG table (google_cost.converted); never calls Google. Google is read on the
schedule, so the detail has no manual Reload.
"""
from decimal import Decimal

from django.db.models import Max
from rest_framework.exceptions import PermissionDenied

from . import google_cost
from .models import GoogleAdsSync

CLOSED = 'CANCELED'
NO_REFRESH = 'Khối GG đọc Google Ads theo lịch, chưa lấy lại tay được.'


def trace(ctx, team, eid, day, refs, account=None, page=1):
    accounts = google_cost.team_accounts(team)
    if account and account not in {str(a.pk) for a in accounts}:
        raise PermissionDenied('Tài khoản quảng cáo ngoài phạm vi được xem.')
    result, issues, _, traces = google_cost.converted(ctx, team, day, day, refs, nonzero_only=True, account_uuid=account)
    rows = [r for r in traces.get((eid, str(day)), []) if Decimal(r['spend']) > 0]
    rows.sort(key=lambda r: (-Decimal(r['amount']), r['account_id'], r['campaign_id']))
    chosen = [a for a in accounts if not account or str(a.pk) == account]
    ok = GoogleAdsSync.objects.filter(account__in=chosen, state='ok', date_from__lte=day, date_to__gte=day)
    latest = ok.aggregate(m=Max('finished_at'))['m']
    read = set(ok.values_list('account_id', flat=True))
    # User 21/11/2026: closed (CANCELED) accounts are not counted unless they were still read that day.
    counted = [a for a in chosen if a.pk in read or a.status != CLOSED]
    status = {'scope': 'team_google_accounts', 'expected': len(counted),
              'published': len(read & {a.pk for a in counted}),
              'last_fetched_at': latest.isoformat() if latest else None}
    return {'can_refresh': False, 'refresh_unavailable_reason': NO_REFRESH, 'source': 'google', 'source_status': status,
            'date': str(day), 'employee_uuid': eid, 'calculation': result.get((eid, str(day))),
            'rows': rows[(page - 1) * 50:page * 50], 'count': len(rows), 'page': page, 'issues': issues,
            'currencies': sorted({r['currency'] for r in rows})}
