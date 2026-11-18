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


class RateConflict(APIException):
    status_code = 409
    default_detail = 'Tỷ giá đã đổi. Tải lại trước khi lưu.'


class SalesExchangeRateView(APIView):
    def scope(self, request, data):
        team = allowed_team(request.auth, data.get('team'))
        month = data.get('month', '')
        if not isinstance(month, str) or not re.fullmatch(r'[1-9]\d{3}-(0[1-9]|1[0-2])', month):
            raise ValidationError('Tháng không hợp lệ.')
        return team, month

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        team, month = self.scope(request, request.query_params)
        return Response(rate_config(team, month), headers={'Cache-Control': 'private, no-store'})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def put(self, request):
        # Reuse the existing company financial-management roles; no Ads/Leader write access.
        if request.auth['role'] not in {'ceo', 'accountant'}:
            raise PermissionDenied()
        data = request.data
        if not isinstance(data, dict) or set(data) != {'team', 'month', 'rate', 'version'}:
            raise ValidationError('Dữ liệu không hợp lệ.')
        team, month = self.scope(request, data)
        rate = money(data['rate'])
        if rate is None or not 0 < rate < 100000000 or rate != rate.quantize(Decimal('.0001')):
            raise ValidationError('Tỷ giá phải lớn hơn 0, tối đa 4 số thập phân.')
        if type(data['version']) is not int or data['version'] < 0:
            raise ValidationError('Phiên bản không hợp lệ.')
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            before = rate_config(team, month)
            if data['version'] != before['version']:
                raise RateConflict()
            if rate == money(before['rate']):
                return Response(before)
            row, _ = SalesExchangeRate.objects.get_or_create(team_uuid=team, month=month)
            row.rate, row.version = rate, row.version + 1
            row.save()
            after = rate_config(team, month)
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='sales_fx.update',
                kind='sales_fx', object_uuid=team, before=before, after=after)
            record_publication('sales_fx', f'{team}:{month}:{row.version}', month+'-01', month+'-01')
        return Response(after)
