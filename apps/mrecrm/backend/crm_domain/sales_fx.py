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
        from .sales_amount import team_currencies
        return Response({**rate_config(team, month, unit), 'currencies': team_currencies(team), 'can_edit': can_edit_fx(request.auth, month)},
                        headers={'Cache-Control': 'private, no-store'})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def put(self, request):
        # Reuse the existing company financial-management roles; no Ads/Leader write access.
        if request.auth['role'] not in {'ceo', 'accountant'} and not system_admin(request.auth):
            raise PermissionDenied()
        data = request.data
        keys = {'team', 'month', 'version', 'unit', 'rate', 'usd_rate', 'rates'}
        if not isinstance(data, dict) or not {'team', 'month', 'version'} <= set(data) <= keys or not {'rate', 'usd_rate', 'rates'} & set(data):
            raise ValidationError('Dữ liệu không hợp lệ.')
        # ADR-0108: one box per currency the Team uses (MYR, THB…); PHP and USD keep their own fields.
        others = {}
        if 'rates' in data:
            from .currencies import FOREIGN
            if not isinstance(data['rates'], dict) or not data['rates'] or any(c not in FOREIGN or c in {'PHP', 'USD'} for c in data['rates']):
                raise ValidationError('Tiền tệ không hợp lệ.')
            for currency, value in data['rates'].items():
                amount = money(value)
                if amount is None or not 0 < amount < 100000000 or amount != amount.quantize(Decimal('.0001')):
                    raise ValidationError(f'Tỷ giá {currency} phải lớn hơn 0, tối đa 4 số thập phân.')
                others[currency] = format(amount, 'f')
        team, month, unit = self.scope(request, data)
        if not can_edit_fx(request.auth, month):
            raise PermissionDenied('Tỷ giá chỉ sửa được vào ngày 05 của tháng đó.')
        rate = money(data['rate']) if 'rate' in data else None
        if 'rate' in data and (rate is None or not 0 < rate < 100000000 or rate != rate.quantize(Decimal('.0001'))):
            raise ValidationError('Tỷ giá phải lớn hơn 0, tối đa 4 số thập phân.')
        # User 20/11/2026: the GG unit's USD/VND box converts Google costs (accounts bill in USD).
        usd = money(data['usd_rate']) if 'usd_rate' in data else None
        if 'usd_rate' in data and (usd is None or not 1000 <= usd <= 100000 or usd != usd.quantize(Decimal('.0001'))):
            raise ValidationError('Tỷ giá USD từ 1.000 đến 100.000.')
        if type(data['version']) is not int or data['version'] < 0:
            raise ValidationError('Phiên bản không hợp lệ.')
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            before = rate_config(team, month, unit)
            if data['version'] != before['version']:
                raise RateConflict()
            same_rate = rate is None or rate == money(before['rate'])
            same_usd = usd is None or (usd == money(before['usd_rate']) and not before['usd_default'] and not before['usd_carried_from'])
            same_others = all(before['rates'].get(c) is not None and money(before['rates'][c]) == money(v) for c, v in others.items())
            if same_rate and same_usd and same_others and before['version']:
                return Response({**before, 'can_edit': True})
            # A new row starts from the box values already shown, so saving one box never changes the other.
            row, _ = SalesExchangeRate.objects.get_or_create(team_uuid=team, unit=unit, month=month,
                                                             defaults={'rate': money(before['rate'])})
            if rate is not None:
                row.rate = rate
            if usd is not None:
                row.usd_rate = usd
            if others:
                row.rates = {**(row.rates or {}), **others}
            row.version += 1
            row.save()
            after = rate_config(team, month, unit)
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='sales_fx.update',
                kind='sales_fx', object_uuid=team, before=before, after=after)
            record_publication('sales_fx', f'{team}:{unit}:{month}:{row.version}', month+'-01', month+'-01')
        return Response({**after, 'can_edit': True})
