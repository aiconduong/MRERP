"""Viewer calendar policy only; never changes ingestion, retention or source money."""
from calendar import monthrange
from datetime import date
from zoneinfo import ZoneInfo
from django.db.models import Q
from django.db.models.functions import TruncDate
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError, NotFound
from rest_framework.permissions import BasePermission

ZONE = ZoneInfo('Asia/Ho_Chi_Minh')


def unrestricted(ctx):
    # company_scope comes from authenticated ERP Backoffice/CEO scope, not names.
    return (ctx.get('history_unrestricted') is True or ctx.get('company_scope') is True
            or ctx.get('role') in {'ceo', 'accountant'})


def window(ctx):
    today = timezone.now().astimezone(ZONE).date()
    year, month = divmod(today.year * 12 + today.month - 1 - 2, 12)
    return {'unrestricted': unrestricted(ctx), 'timezone': str(ZONE),
            'current_month': today.strftime('%Y-%m'),
            'min': None if unrestricted(ctx) else date(year, month + 1, 1).isoformat(),
            'max': None if unrestricted(ctx) else date(today.year, today.month, monthrange(today.year, today.month)[1]).isoformat()}


def validate(ctx, params):
    bounds = window(ctx)
    if bounds['unrestricted']:
        return
    for key in ('from', 'to', 'date', 'day', 'date_from', 'date_to', 'month'):
        raw = params.get(key)
        if not raw:
            continue
        try:
            value = date.fromisoformat(str(raw) + '-01' if key == 'month' else str(raw)).isoformat()
        except (ValueError, TypeError):
            raise ValidationError('Ngày lọc không hợp lệ.') from None
        if not bounds['min'] <= value <= bounds['max']:
            raise PermissionDenied('Chỉ xem tháng hiện tại và hai tháng trước.', code='history_period_forbidden')


def visible(qs, ctx, field='date', *, fallback=None):
    bounds = window(ctx)
    if bounds['unrestricted']:
        return qs
    allowed = Q(**{field+'__range': (bounds['min'], bounds['max'])})
    if fallback:
        qs = qs.annotate(_history_received_day=TruncDate(fallback, tzinfo=ZONE))
        allowed |= Q(**{field+'__isnull': True}, _history_received_day__range=(bounds['min'], bounds['max']))
    return qs.filter(allowed)


class CRMHistoryPermission(BasePermission):
    def has_permission(self, request, view):
        ctx = request.auth
        if not isinstance(ctx, dict) or unrestricted(ctx) or request.method not in {'GET', 'HEAD'}:
            return True
        path = request.path.removeprefix('/api/v1/crm/')
        prefixes = ('reports/', 'performance/', 'orders/', 'costs/', 'exports/orders/', 'exports/costs/',
                    'campaigns/', 'cpqc/', 'facebook/fetches/', 'webcake/review/', 'company-orders/review/')
        if not path.startswith(prefixes):
            return True
        validate(ctx, request.query_params)
        # Provenance URLs must not bypass calendar scope by guessing a job UUID.
        uid = view.kwargs.get('uuid')
        if uid and path.startswith('performance/'):
            from .models import PerformanceSummary
            row = PerformanceSummary.objects.filter(pk=uid).values('date').first()
            if row:
                try:
                    validate(ctx, {'date': row['date']})
                except PermissionDenied:
                    raise NotFound() from None
        if uid and path.startswith(('campaigns/resets/', 'facebook/fetches/')):
            from .models import CampaignReset, FacebookFetch
            model = CampaignReset if path.startswith('campaigns/') else FacebookFetch
            row = model.objects.filter(pk=uid).values('date_from', 'date_to').first()
            if row:
                try:
                    validate(ctx, row)
                except PermissionDenied:
                    raise NotFound() from None
        return True
