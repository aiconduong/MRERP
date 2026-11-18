"""Monthly target and ADS % shown beside the MKT report. Display only, never part of a total."""
import re
from decimal import Decimal, InvalidOperation
from django.db import transaction
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from .campaigns import allowed_team
from .models import Audit, SalesMonthTarget, WriteLock
from .sales_fx import system_admin


class TargetConflict(APIException):
    status_code = 409
    default_detail = 'Target đã đổi. Tải lại trước khi lưu.'


def target_config(team, month):
    row = SalesMonthTarget.objects.filter(team_uuid=team, month=month).first()
    # Like the FX box, a new month shows the latest earlier month until someone edits it.
    source = row or SalesMonthTarget.objects.filter(team_uuid=team, month__lt=month).order_by('-month').first()
    return {'month': month, 'version': row.version if row else 0,
            'target': str(source.target) if source else None,
            'ads_percent': str(source.ads_percent.normalize()) if source else None,
            'carried_from': source.month if source and not row else None}


def can_edit_target(ctx, team):
    # User-confirmed 18/11/2026: Leader edits any time; CEO and the system administrator too.
    if system_admin(ctx):
        return True
    if ctx.get('role') not in {'ceo', 'leader'}:
        return False
    return team in {t['uuid'] for t in ctx.get('write_teams', [])}


def number(value, places, limit):
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        return None
    try:
        result = Decimal(str(value).strip())
    except InvalidOperation:
        return None
    if not result.is_finite() or not 0 <= result < limit or result != result.quantize(Decimal(1).scaleb(-places)):
        return None
    return result


class SalesTargetView(APIView):
    def scope(self, request, data):
        team = allowed_team(request.auth, data.get('team'))
        month = data.get('month', '')
        if not isinstance(month, str) or not re.fullmatch(r'[1-9]\d{3}-(0[1-9]|1[0-2])', month):
            raise ValidationError('Tháng không hợp lệ.')
        return team, month

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        team, month = self.scope(request, request.query_params)
        return Response({**target_config(team, month), 'can_edit': can_edit_target(request.auth, team)},
                        headers={'Cache-Control': 'private, no-store'})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def put(self, request):
        if request.auth.get('role') not in {'ceo', 'leader'} and not system_admin(request.auth):
            raise PermissionDenied()
        data = request.data
        if not isinstance(data, dict) or set(data) != {'team', 'month', 'target', 'ads_percent', 'version'}:
            raise ValidationError('Dữ liệu không hợp lệ.')
        team, month = self.scope(request, data)
        if not can_edit_target(request.auth, team):
            raise PermissionDenied('Team ngoài phạm vi được sửa.')
        target = number(data['target'], 0, Decimal('1e15'))
        ads = number(data['ads_percent'], 2, Decimal(1000))
        if target is None or ads is None:
            raise ValidationError('Target là số tiền VND, %ADS từ 0 đến 999,99.')
        if type(data['version']) is not int or data['version'] < 0:
            raise ValidationError('Phiên bản không hợp lệ.')
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            before = target_config(team, month)
            if data['version'] != before['version']:
                raise TargetConflict()
            row, _ = SalesMonthTarget.objects.get_or_create(team_uuid=team, month=month)
            row.target, row.ads_percent, row.version = target, ads, row.version + 1
            row.save()
            after = target_config(team, month)
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='sales_target.update',
                                 kind='sales_target', object_uuid=team, before=before, after=after)
        return Response({**after, 'can_edit': True})
