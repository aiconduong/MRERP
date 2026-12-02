"""ADR-0112 (user 28/11/2026): ad costs typed on the Quảng cáo table, counted in the person's CPQC.

Leader (and CEO) of the Team: add for anyone in the Team, edit/delete every typed row of the Team.
Ads staff of the Team: add only for themselves, edit/delete only rows they created. Everyone else reads only.
"""
from decimal import Decimal, InvalidOperation, localcontext

from django.db import transaction
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Audit, ManualAdCost

MAX_AMOUNT = Decimal('100000000000')  # 100 tỷ in any currency: a typing slip, not a cost


def _team_ids(ctx, key):
    return {str(t['uuid']) for t in ctx.get(key) or []}


def access(ctx, team):
    """'manage' (Leader/CEO), 'own' (Ads staff of the Team) or None (read only)."""
    team = str(team)
    if team not in _team_ids(ctx, 'teams') or team not in _team_ids(ctx, 'write_teams'):
        return None
    if ctx.get('role') in {'ceo', 'leader'}:
        return 'manage'
    if ctx.get('role') == 'ads' and str(ctx.get('team_uuid')) == team:
        return 'own'
    return None


def team_people(ctx, team):
    staff = list(ctx.get('performance_employees', ctx.get('employees', [])))
    return {str(e['uuid']): e for e in staff if str(e.get('team_uuid')) == str(team)}


def can_change(ctx, row):
    level = access(ctx, row.team_uuid)
    if level == 'manage':
        return True
    return level == 'own' and str(row.created_by) == str(ctx['employee_uuid'])


def rows_for(team, start, end):
    return ManualAdCost.objects.filter(team_uuid=team, date__range=(start, end), deleted_at__isnull=True)


def fingerprint(teams, start=None, end=None):
    """Cache/freshness basis: any add, edit or delete (also of a deleted row) changes it."""
    q = ManualAdCost.objects.filter(team_uuid__in=list(teams))
    if start and end:
        q = q.filter(date__range=(start, end))
    return list(q.order_by('pk').values_list('pk', 'version', 'deleted_at'))


def apply(team, start, end, refs, answer, include_traces, account_uuid):
    """Add typed costs to a cpqc.converted() answer. Runs after the conversion cache, so a change shows at once."""
    if account_uuid:
        return answer  # a typed row belongs to no Facebook account
    import uuid
    try:
        team = str(uuid.UUID(str(team)))
    except ValueError:
        return answer  # not a Team UUID: no typed rows
    people = []
    for e in refs:
        try:
            people.append(str(uuid.UUID(str(e['uuid']))))
        except (ValueError, KeyError):
            continue
    rows = list(rows_for(team, start, end).filter(employee_uuid__in=people))
    if not rows:
        return answer
    result, issues, signature, traces = answer
    result, traces = dict(result), dict(traces)
    for r in rows:
        key = (str(r.employee_uuid), str(r.date))
        cell = dict(result.get(key) or {'ad_cost': None, 'cost_complete': False, 'cost_sources_complete': False,
                                         'policy_uuid': None, 'snapshots': [], 'cost_window_complete': False})
        with localcontext() as c:
            c.prec = 50
            cell['ad_cost'] = format(Decimal(cell['ad_cost'] or '0') + r.amount_vnd, 'f')
        cell['manual_ad_cost'] = format(Decimal(cell.get('manual_ad_cost') or '0') + r.amount_vnd, 'f')
        result[key] = cell
        if include_traces:
            traces[key] = list(traces.get(key) or []) + [{
                # Campaign-shaped keys so the day breakdown (TraceView) lists it; campaign readers skip 'manual'.
                'manual': True, 'manual_uuid': str(r.pk), 'product': r.product, 'name': f'Nhập tay · {r.product}',
                'campaign_id': '', 'snapshot': '', 'basis': 'manual',
                'amount': format(r.amount_vnd, 'f'), 'spend': format(r.amount, 'f'), 'currency': r.currency,
                'rate': format(r.rate, 'f'), 'account_id': '', 'account_label': r.account_label, 'note': r.note,
                'created_by': str(r.created_by), 'version': r.version}]
    return result, issues, signature, traces


def _amount(value):
    try:
        n = Decimal(str(value).replace(' ', ''))
    except (InvalidOperation, TypeError):
        raise ValidationError({'amount': 'Nhập số tiền.'}) from None
    if not n.is_finite() or n <= 0 or n >= MAX_AMOUNT or n != n.quantize(Decimal('.01')):
        raise ValidationError({'amount': 'Số tiền phải lớn hơn 0, tối đa 2 số lẻ.'})
    return n


def clean(ctx, team, data, row=None):
    """Validated fields for a create (row=None) or an edit."""
    from datetime import date as Date
    from .history_access import window
    level = access(ctx, team)
    if level is None:
        raise PermissionDenied('Bạn chỉ được xem chi phí của Team này.')
    people = team_people(ctx, team)
    employee = str(data.get('employee_uuid') or (row.employee_uuid if row else ''))
    if employee not in people:
        raise ValidationError({'employee_uuid': 'Chọn nhân sự đang làm việc trong Team.'})
    if level == 'own' and employee != str(ctx['employee_uuid']):
        raise PermissionDenied('Bạn chỉ thêm chi phí cho chính mình.')
    try:
        day = Date.fromisoformat(str(data.get('date') or (row.date if row else '')))
    except ValueError:
        raise ValidationError({'date': 'Chọn ngày.'}) from None
    if day > timezone.localdate():
        raise ValidationError({'date': 'Không nhập chi phí cho ngày chưa tới.'})
    first = (window(ctx) or {}).get('min')
    if first and str(day) < str(first):
        raise ValidationError({'date': 'Ngày ngoài kỳ được xem.'})
    product = ' '.join(str(data.get('product') if 'product' in data else (row.product if row else '')).split())
    if not product or len(product) > 200:
        raise ValidationError({'product': 'Nhập sản phẩm.'})
    amount = _amount(data['amount'] if 'amount' in data else (row.amount if row else None))
    currency = str(data.get('currency') or (row.currency if row else 'VND')).upper()
    if currency == 'VND':
        rate = Decimal(1)
    elif row and currency == row.currency and str(day)[:7] == str(row.date)[:7] and 'rate' not in data:
        rate = row.rate  # an edit keeps the rate the row was saved with
    else:
        from .sales_amount import rate_config
        value = rate_config(team, str(day)[:7]).get('rates', {}).get(currency)
        if not value:
            raise ValidationError({'currency': f'Chưa có tỷ giá {currency} tháng {str(day)[5:7]}/{str(day)[:4]}. CEO/Kế toán nhập ở ô tỷ giá tháng.'})
        rate = Decimal(str(value))
    with localcontext() as c:
        c.prec = 50
        vnd = (amount * rate).quantize(Decimal('1'))
    note = str(data.get('note') or (row.note if row else 'AGENCY')).upper()
    if note not in ManualAdCost.NOTES:
        raise ValidationError({'note': 'Chọn ghi chú.'})
    label = ' '.join(str(data.get('account_label') if 'account_label' in data else (row.account_label if row else '')).split())[:120]
    return {'employee_uuid': employee, 'date': day, 'product': product, 'amount': amount, 'currency': currency,
            'rate': rate, 'amount_vnd': vnd, 'note': note, 'account_label': label}


def public(row):
    return {'uuid': str(row.pk), 'team_uuid': str(row.team_uuid), 'employee_uuid': str(row.employee_uuid),
            'date': str(row.date), 'product': row.product, 'amount': format(row.amount, 'f'), 'currency': row.currency,
            'rate': format(row.rate, 'f'), 'amount_vnd': format(row.amount_vnd, 'f'), 'note': row.note,
            'account_label': row.account_label, 'created_by': str(row.created_by), 'version': row.version}


def _audit(ctx, action, row, before):
    Audit.objects.create(actor_uuid=ctx['employee_uuid'], action=action, kind='manual_ad_cost', object_uuid=row.pk,
                         before=before, after=public(row) if action != 'manual_ad_cost.deleted' else {'deleted': True})


class ManualAdCostsView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        """What the current viewer may do on a Team (drives the + Thêm dòng button and the person picker)."""
        from .campaigns import allowed_team
        team = allowed_team(request.auth, request.query_params.get('team'))
        level = access(request.auth, team)
        people = team_people(request.auth, team)
        if level == 'own':
            people = {k: v for k, v in people.items() if k == str(request.auth['employee_uuid'])}
        from .sales_amount import rate_config
        month = timezone.localdate().strftime('%Y-%m')
        return Response({'can_add': level is not None, 'level': level, 'notes': list(ManualAdCost.NOTES),
                         'currencies': sorted(rate_config(team, month).get('rates', {}).keys() | {'VND'}),
                         'people': [{'uuid': k, 'code': v.get('code', ''), 'name': v.get('name', '')}
                                    for k, v in sorted(people.items(), key=lambda p: p[1].get('code') or '') if level]})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        from .campaigns import allowed_team
        team = allowed_team(request.auth, request.data.get('team'))
        fields = clean(request.auth, team, request.data)
        with transaction.atomic():
            row = ManualAdCost.objects.create(team_uuid=team, created_by=request.auth['employee_uuid'], **fields)
            _audit(request.auth, 'manual_ad_cost.created', row, {})
        return Response(public(row), status=201)


class ManualAdCostView(APIView):
    def row(self, request, uuid):
        from .campaigns import allowed_team
        row = ManualAdCost.objects.select_for_update().filter(pk=uuid, deleted_at__isnull=True).first()
        if row is None or str(row.team_uuid) not in _team_ids(request.auth, 'teams'):
            raise NotFound()
        allowed_team(request.auth, str(row.team_uuid))
        if not can_change(request.auth, row):
            raise PermissionDenied('Bạn chỉ sửa, xóa dòng do mình tạo.')
        expected = request.data.get('version') if hasattr(request, 'data') else None
        if expected is not None and str(expected) != str(row.version):
            raise ValidationError({'version': 'Dòng vừa được người khác sửa. Tải lại bảng.'})
        return row

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def patch(self, request, uuid):
        with transaction.atomic():
            row = self.row(request, uuid)
            before = public(row)
            for key, value in clean(request.auth, row.team_uuid, request.data, row).items():
                setattr(row, key, value)
            row.updated_by, row.version = request.auth['employee_uuid'], row.version + 1
            row.save()
            _audit(request.auth, 'manual_ad_cost.updated', row, before)
        return Response(public(row))

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def delete(self, request, uuid):
        with transaction.atomic():
            row = self.row(request, uuid)
            before = public(row)
            row.deleted_at, row.updated_by, row.version = timezone.now(), request.auth['employee_uuid'], row.version + 1
            row.save(update_fields=['deleted_at', 'updated_by', 'version', 'updated_at'])
            _audit(request.auth, 'manual_ad_cost.deleted', row, before)
        return Response(status=204)
