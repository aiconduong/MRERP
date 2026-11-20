from drf_spectacular.utils import OpenApiTypes, extend_schema
"""Scoped report conversion settings. Native orders and Facebook costs are immutable here."""
import re
from decimal import Decimal
from django.db import transaction
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied, ValidationError, APIException
from .campaigns import allowed_team
from .models import SalesExchangeRate, WriteLock, Audit
from .sales_amount import money, rate_config
from .report_publication import record_publication
from .current_month import bounds

FX_DAY = 5  # User-confirmed 18/11/2026: CEO/accountant set the rate on the 5th only.


def system_admin(ctx):
    # The ERP bridge sends the system administrator (superuser) claim as mkt_sales_gross.
    return ctx.get('mkt_sales_gross') is True


def can_edit_fx(ctx, month, now=None):
    """Admin: any day, any month. CEO/accountant: day 5 (Vietnam time), current month only."""
    if system_admin(ctx):
        return True
    if ctx.get('role') not in {'ceo', 'accountant'}:
        return False
    first, today = bounds(now)
    return today.day == FX_DAY and month == first.isoformat()[:7]


class RateConflict(APIException):
    status_code = 409
    default_detail = 'Tỷ giá đã đổi. Tải lại trước khi lưu.'


class SalesExchangeRateView(APIView):
    def scope(self, request, data):
        team = allowed_team(request.auth, data.get('team'))
        month = data.get('month', '')
        if not isinstance(month, str) or not re.fullmatch(r'[1-9]\d{3}-(0[1-9]|1[0-2])', month):
            raise ValidationError('Tháng không hợp lệ.')
        # User 20/11/2026: Trend GG and Trend FB each have their own box.
        from .ads_units import selected_unit
        unit = selected_unit(request.auth, team, data.get('unit'))
        return team, month, unit

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        team, month, unit = self.scope(request, request.query_params)
        return Response({**rate_config(team, month, unit), 'can_edit': can_edit_fx(request.auth, month)},
                        headers={'Cache-Control': 'private, no-store'})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def put(self, request):
        # Reuse the existing company financial-management roles; no Ads/Leader write access.
        if request.auth['role'] not in {'ceo', 'accountant'} and not system_admin(request.auth):
            raise PermissionDenied()
        data = request.data
        if not isinstance(data, dict) or not {'team', 'month', 'rate', 'version'} <= set(data) <= {'team', 'month', 'rate', 'version', 'unit'}:
            raise ValidationError('Dữ liệu không hợp lệ.')
        team, month, unit = self.scope(request, data)
        if not can_edit_fx(request.auth, month):
            raise PermissionDenied('Tỷ giá chỉ sửa được vào ngày 05 của tháng đó.')
        rate = money(data['rate'])
        if rate is None or not 0 < rate < 100000000 or rate != rate.quantize(Decimal('.0001')):
            raise ValidationError('Tỷ giá phải lớn hơn 0, tối đa 4 số thập phân.')
        if type(data['version']) is not int or data['version'] < 0:
            raise ValidationError('Phiên bản không hợp lệ.')
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            before = rate_config(team, month, unit)
            if data['version'] != before['version']:
                raise RateConflict()
            if rate == money(before['rate']) and before['version']:
                return Response({**before, 'can_edit': True})
            row, _ = SalesExchangeRate.objects.get_or_create(team_uuid=team, unit=unit, month=month)
            row.rate, row.version = rate, row.version + 1
            row.save()
            after = rate_config(team, month, unit)
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='sales_fx.update',
                kind='sales_fx', object_uuid=team, before=before, after=after)
            record_publication('sales_fx', f'{team}:{unit}:{month}:{row.version}', month+'-01', month+'-01')
        return Response({**after, 'can_edit': True})
