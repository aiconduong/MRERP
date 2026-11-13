"""HR month totals, with explicit audited overrides separate from source data."""
import hashlib
import json
from decimal import Decimal


FIELDS = ('workdays', 'leave_days', 'late_days', 'early_days')


def workday_limit(records):
    limits = [Decimal(r.data['hr_max_workdays']) for r in records
              if r.data.get('hr_month_summary') and r.data.get('hr_max_workdays') is not None]
    return min(limits) if limits else None


def cap_workdays(values, limit):
    result = dict(values)
    if limit is not None and result.get('workdays') is not None:
        result['workdays'] = str(min(Decimal(result['workdays']), limit))
    return result


def revision(records):
    return hashlib.sha256(json.dumps(sorted((str(r.pk), r.version) for r in records)).encode()).hexdigest()


def summary_values(records):
    source_row = next((r for r in records if r.data.get('hr_month_summary')), None)
    if source_row:
        source = dict(zip(FIELDS, (source_row.data.get(k) for k in
                      ('hr_month_total', 'hr_leave_days', 'hr_late_days', 'hr_early_days'))))
    else:
        from .hr_month_parser import timing
        timings = [timing(r.data.get('punches'), r.data.get('workdays')) for r in records]
        source = {'workdays': str(sum(Decimal(r.data.get('workdays') or '0') for r in records))
                  if any(r.data.get('workdays') is not None for r in records) else None,
                  'leave_days': None,
                  'late_days': sum(Decimal(t['late_minutes'] or '0') > 0 for t in timings),
                  'early_days': sum(Decimal(t['early_minutes'] or '0') > 0 for t in timings)}
    anchor = min(records, key=lambda r: r.date)
    edit = anchor.data.get('hr_summary_override', {})
    overrides = {k: v for k, v in edit.get('values', {}).items() if k in FIELDS}
    limit = workday_limit(records)
    source = cap_workdays(source, limit)
    return source, cap_workdays({**source, **overrides}, limit), overrides, edit
