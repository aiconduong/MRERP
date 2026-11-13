"""Monthly targets and indicative KPI awards; never payroll writes."""
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import extend_schema, OpenApiTypes, OpenApiParameter
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from people_domain.access import get_actor_employee
from people_domain.models import Employee, TeamLeadership
from dashboard_domain.services import notify
from rewards_domain.models import RankingSnapshot, RankingSyncState
from .access import OWN, MANAGE, COMPANY, teams, can_manage
from .models import MonthlyMilestone
from people_domain.ads_participation import excluded_ads_employees
from .serializers import MonthField

TIERS = [(100_000_000, '3'), (130_000_000, '3.5'), (210_000_000, '4'), (300_000_000, '4.5'), (400_000_000, '5'), (500_000_000, '6'), (600_000_000, '6.5')]


def award(actual):
    rate = next((Decimal(rate) for floor, rate in reversed(TIERS) if actual >= floor), Decimal(0))
    return rate, (max(actual, Decimal(0)) * rate / 100).quantize(Decimal('1'), rounding=ROUND_HALF_UP)


class Submit(serializers.Serializer):
    month = MonthField()
    target = serializers.ChoiceField(choices=[floor for floor, _ in TIERS])
    note = serializers.CharField(max_length=1000, allow_blank=True, default='')
    version = serializers.IntegerField(min_value=0, default=0)


class Decide(serializers.Serializer):
    uuid = serializers.UUIDField()
    version = serializers.IntegerField(min_value=1)
    action = serializers.ChoiceField(choices=['approve', 'return'])
    reason = serializers.CharField(max_length=1000, allow_blank=True, default='')


def scope(user):
    actor = get_actor_employee(user)
    qs = MonthlyMilestone.objects.select_related('employee', 'team', 'approver')
    if user.has_perm(COMPANY):
        return qs
    allowed = Q(pk__in=[])
    if user.has_perm(OWN): allowed |= Q(employee=actor)
    if user.has_perm(MANAGE): allowed |= Q(team_id__in=teams(user), employee__team_id__in=teams(user)) & ~Q(employee=actor)
    if not user.has_perm(OWN) and not user.has_perm(MANAGE): raise PermissionDenied('Không có quyền đánh giá.')
    return qs.filter(allowed)


def output(row, user, snapshot, sync_error=False):
    payload = snapshot.ads_data.get('profit', {}) if snapshot else {}
    metric = next((r for r in payload.get('results', []) if r.get('employee_uuid') == str(row.employee_id)), {})
    actual = rate = bonus = None
    try:
        sales, cost = Decimal(str(metric.get('sales'))), Decimal(str(metric.get('ad_cost')))
        if sales.is_finite() and cost.is_finite():
            actual = sales - cost
            rate, bonus = award(actual)
    except (InvalidOperation, ValueError, TypeError):
        pass
    current = timezone.localdate().replace(day=1)
    provisional = (row.month >= current or not metric.get('complete') or not snapshot or snapshot.ads_failed
                   or snapshot.ads_generation < snapshot.generation or sync_error)
    return {'uuid':str(row.pk), 'employee_uuid':str(row.employee_id), 'employee_name':row.employee.display_name,
            # Overview placeholders are unsaved and may have no required Team FK.
            'employee_code':row.employee.employee_code, 'team_name':row.team.name if row.team_id else '', 'month':str(row.month)[:7], 'target':str(row.target), 'status':row.status,
            'note':row.note, 'reason':row.reason, 'version':row.version, 'history':row.history,
            'can_decide':row.status=='pending' and can_manage(user,row),
            'sales':str(sales) if actual is not None else None, 'cpqc':str(cost) if actual is not None else None,
            'actual':str(actual) if actual is not None else None, 'rate':str(rate) if rate is not None else None,
            'bonus':str(bonus) if bonus is not None else None, 'provisional':bool(provisional),
            'met':actual >= row.target if actual is not None and row.status=='approved' else None,
            'shortfall':str(max(Decimal(row.target)-actual,0)) if actual is not None and row.status=='approved' else None,
            'source':'facebook_sheet', 'updated_at':snapshot.ads_updated_at if snapshot else None,
            'policy':'ads-kpi-v1', 'approver':row.approver.display_name if row.approver else None}


class MilestonesView(APIView):
    @extend_schema(parameters=[OpenApiParameter('month',str,required=True)],responses=OpenApiTypes.OBJECT)
    def get(self, request):
        month = MonthField().run_validation(request.query_params.get('month'))
        rows = scope(request.user).filter(month=month).exclude(employee_id__in=excluded_ads_employees()).order_by('employee__employee_code')
        snapshot = RankingSnapshot.objects.filter(month=str(month)[:7]).first()
        sync_error = RankingSyncState.objects.filter(pk=1,error=True).exists()
        rows = list(rows)
        actor = get_actor_employee(request.user)
        employees = Employee.objects.select_related('team').filter(employment_status__in=['official', 'probation'])
        if not request.user.has_perm(COMPANY):
            allowed = Q(pk__in=[])
            if request.user.has_perm(OWN): allowed |= Q(pk=actor.pk)
            if request.user.has_perm(MANAGE): allowed |= Q(team_id__in=teams(request.user)) & ~Q(pk=actor.pk)
            employees = employees.filter(allowed)
        registered = {r.employee_id:r for r in rows}
        overview = []
        for employee in employees.exclude(pk__in=excluded_ads_employees()).order_by('employee_code'):
            row = registered.get(employee.pk)
            missing = row is None
            if missing:
                row = MonthlyMilestone(employee=employee, team=employee.team, month=month, target=0, status='none')
            item = output(row, request.user, snapshot, sync_error)
            if missing:
                item.update(uuid=None, target=None, version=0, can_decide=False)
            overview.append(item)
        response = Response({'overview':overview, 'results':[output(r, request.user, snapshot, sync_error) for r in rows],
                             'can_register':str(actor.pk) not in excluded_ads_employees() and request.user.has_perm(OWN)
                                            and bool(actor.team_id) and actor.team.is_active,
                             'tiers':[{'target':str(floor),'rate':rate} for floor,rate in TIERS]})
        response['Cache-Control']='no-store'
        return response

    @extend_schema(request=Submit,responses=OpenApiTypes.OBJECT)
    def post(self, request):
        actor = get_actor_employee(request.user)
        if str(actor.pk) in excluded_ads_employees() or not request.user.has_perm(OWN) or not actor.team_id or not actor.team.is_active:
            raise PermissionDenied('Chưa có quyền đăng ký KPI hoặc Team hợp lệ.')
        s=Submit(data=request.data);s.is_valid(raise_exception=True);v=s.validated_data
        with transaction.atomic():
            Employee.objects.select_for_update().get(pk=actor.pk)
            row=MonthlyMilestone.objects.select_for_update().filter(employee=actor,month=v['month']).first()
            if row and (row.status!='returned' or row.version!=v['version']):
                raise ValidationError('Phiếu đã gửi/duyệt hoặc vừa thay đổi. Tải lại để kiểm tra.')
            if not row:
                if v['version']!=0: raise ValidationError('Phiếu không còn tồn tại.')
                row=MonthlyMilestone(employee=actor,team=actor.team,month=v['month'])
            else: row.version+=1
            row.team=actor.team;row.target=v['target'];row.note=v['note'];row.reason='';row.status='pending';row.approver=None
            row.history=[*row.history,{'event':'submitted','actor':str(actor.pk),'target':str(row.target),'note':row.note,'at':timezone.now().isoformat()}]
            row.save()
            for link in TeamLeadership.objects.filter(team=row.team).select_related('leader__identity_user'):
                leader = link.leader
                if leader.identity_user_id and leader.identity_user.is_active and leader.employment_status in {'official', 'probation'} and can_manage(leader.identity_user, row):
                    notify(recipient=leader, kind='performance', title='Có đăng ký KPI cần duyệt',
                        body=f'{actor.display_name} · Tháng {row.month:%m/%Y}', target_type='performance', target_uuid=row.pk,
                        deduplication_key=f'milestone:{row.pk}:submitted:{row.version}:{leader.pk}')
        return Response({'uuid':str(row.pk),'version':row.version},status=201)

    @extend_schema(request=Decide,responses=OpenApiTypes.OBJECT)
    def patch(self, request):
        actor=get_actor_employee(request.user)
        s=Decide(data=request.data);s.is_valid(raise_exception=True);v=s.validated_data
        with transaction.atomic():
            row=get_object_or_404(scope(request.user).select_for_update(of=('self',)),pk=v['uuid'])
            if str(row.employee_id) in excluded_ads_employees() or not can_manage(request.user,row): raise PermissionDenied('Chỉ Leader phụ trách được duyệt, không tự duyệt.')
            if row.status!='pending' or row.version!=v['version']: raise ValidationError('Phiếu đã thay đổi. Tải lại để kiểm tra.')
            if v['action']=='return' and not v['reason'].strip(): raise ValidationError('Cần ghi lý do yêu cầu chọn lại.')
            row.status='approved' if v['action']=='approve' else 'returned'
            row.reason=v['reason'];row.approver=actor;row.version+=1
            row.history=[*row.history,{'event':row.status,'actor':str(actor.pk),'reason':row.reason,'at':timezone.now().isoformat()}]
            row.save()
            notify(recipient=row.employee, kind='performance',
                title='Leader đã duyệt mốc KPI' if row.status == 'approved' else 'Leader yêu cầu chọn lại mốc KPI',
                body=f'{actor.display_name} · Tháng {row.month:%m/%Y}' + (f' · {row.reason}' if row.reason else ''),
                target_type='performance', target_uuid=row.pk,
                deduplication_key=f'milestone:{row.pk}:{row.status}:{row.version}')
        return Response({'uuid':str(row.pk),'version':row.version})
