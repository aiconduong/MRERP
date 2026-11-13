"""Ratios use matching report-day coverage, including the current day."""
from datetime import date
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo
from django.utils import timezone

RATIO_VERSION = 'displayed-total-ratio-v7'


def daily_ratio_available(row, *, positive_sales=False):
    if (row.get('sales_partial') or row.get('sales_overlap_pending')
            or row.get('ratio_scope_mismatch')
            or not row.get('cost_sources_complete', row.get('cost_complete', False))):
        return False
    try:
        cost = Decimal(str(row.get('ad_cost')))
        sales = Decimal(0) if row.get('sales_confirmed_zero') else Decimal(str(row.get('value')))
        return cost.is_finite() and sales.is_finite() and cost >= 0 and sales >= 0
    except (InvalidOperation, ValueError, TypeError):
        return False


def period_rows(rows):
    today = timezone.now().astimezone(ZoneInfo('Asia/Ho_Chi_Minh')).date().isoformat()
    # Future empty cells have no business window yet; a recorded future value
    # still blocks rather than being silently dropped from displayed totals.
    return [r for r in rows if not r.get('date') or r['date'] <= today
            or any(r.get(k) is not None for k in ('ad_cost','value','count'))]


def daily_total_available(rows):
    relevant = [r for r in period_rows(rows)
                if any(r.get(k) is not None for k in ('ad_cost', 'value', 'count'))]
    return bool(relevant) and all(daily_ratio_available(r) for r in relevant)


def confirmed_zero_total(rows):
    return daily_total_available(rows) and all(
        r.get('sales_confirmed_zero') or (r.get('value') is not None and Decimal(str(r['value'])) == 0)
        for r in period_rows(rows))


def aggregate_ratio_available(values):
    """Totals divide the displayed sums; coverage remains separate metadata."""
    try:
        numbers = [Decimal(str(values.get(k))) for k in ('ad_cost', 'value')]
        return all(n.is_finite() and n >= 0 for n in numbers)
    except (InvalidOperation, ValueError, TypeError):
        return False
