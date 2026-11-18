"""Shared person/day filters for review lists and their badge counts.

Call only after applying authorization scope; filters never grant access.
"""
from datetime import date
from uuid import UUID
from rest_framework.exceptions import ValidationError


def review_filters(qs, params, *, day_field='date', ctx=None):
    if ctx is not None:
        # ADR-0092: the selected Ads unit, and the viewer's own unit when limited to one.
        from .ads_units import unit_filter
        qs = unit_filter(qs, ctx, params)
    for key in ('team', 'employee'):
        raw = params.get(key)
        if not raw:
            continue
        if key == 'employee' and raw == 'unassigned':
            qs = qs.filter(employee_uuid__isnull=True)
            continue
        try:
            value = UUID(raw)
        except (ValueError, TypeError, AttributeError):
            raise ValidationError('Bộ lọc Team/nhân sự không hợp lệ.') from None
        qs = qs.filter(**{key + '_uuid': value})
    days = {}
    for key, lookup in [('from', 'gte'), ('to', 'lte')]:
        if params.get(key):
            try:
                days[key] = date.fromisoformat(params[key])
            except (ValueError, TypeError):
                raise ValidationError('Ngày lọc không hợp lệ.') from None
            qs = qs.filter(**{day_field + '__' + lookup: days[key]})
    if 'from' in days and 'to' in days and days['from'] > days['to']:
        raise ValidationError('Ngày bắt đầu phải trước ngày kết thúc.')
    return qs
