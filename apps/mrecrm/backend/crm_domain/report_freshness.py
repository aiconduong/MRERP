from drf_spectacular.utils import OpenApiTypes, extend_schema
"""Cheap, scoped publication fingerprint. No Meta requests or customer fields."""
import hashlib
import json
from django.db.models import Max, Min, Count, Sum, Q
from rest_framework.views import APIView
from rest_framework.response import Response
from .campaigns import allowed_team
from .report_microcache import micro_cached
from .cpqc import report_accounts
from .sheet_metrics import dates
from .models import CampaignCoverage, CampaignSchedule, CampaignConnection, CpqcPolicy, SheetDay, WebcakeReportBinding, WebcakeReportOrder
from .report_ratios import RATIO_VERSION


def latest_team_publication(team, period, schedule):
    """A completed full-Team manual run is also a successful publication.

    Do not label an employee-only/partial, old-revision, or merely fetched
    collection as the Team's latest completed sync.
    """
    from .models import CampaignCollection
    connection = CampaignConnection.objects.filter(team_uuid=team).first()
    stamps = [schedule.last_success_at] if schedule and schedule.last_success_at else []
    if connection:
        accounts = list(connection.campaignaccount_set.filter(available=True).values_list('pk', flat=True))
        if accounts:
            stamp = (CampaignCollection.objects.filter(connection=connection, status='complete', selective=False,
                revision=connection.revision, source_revision=connection.source_revision,
                date_from__lte=period[-1], date_to__gte=period[0])
                .filter(Q(telemetry__kind__isnull=True) | ~Q(telemetry__kind='employee_day'))
                .annotate(total=Count('items'), eligible=Count('items', filter=Q(
                    items__account_id__in=accounts, items__job__status='complete')))
                .filter(total=len(accounts), eligible=len(accounts)).aggregate(value=Max('updated_at'))['value'])
            if stamp:
                stamps.append(stamp)
    return max(stamps) if stamps else None


def webcake_version(ctx, team, period, employee=None):
    from .webcake_reporting import period_bindings
    bindings=period_bindings(team,period)
    visible={e['uuid'] for e in ctx.get('employees',[]) if e['team_uuid']==str(team)}
    bindings=bindings.filter(employee_uuid__in=visible)
    if (ctx['role']=='ads' and not ctx.get('team_read_access')): employee=ctx['employee_uuid']
    if employee: bindings=bindings.filter(employee_uuid=employee)
    totals=WebcakeReportOrder.objects.filter(binding__in=bindings,date__in=period,state='accepted').aggregate(
        updated=Max('updated_at'),count=Count('pk'),revisions=Sum('revision'))
    from .sales_amount import rate_config, SALES_POLICY
    basis=['webcake-vnd-v3', RATIO_VERSION, [rate_config(team, m) for m in sorted({str(d)[:7] for d in period})], SALES_POLICY, list(bindings.order_by('pk').values_list('pk','price_mode')),totals]
    from .sales_reconciliation import version
    basis.append(version(team, period))
    return hashlib.sha256(json.dumps(basis,default=str).encode()).hexdigest()


class WebcakeFreshnessView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self,request):
        team=allowed_team(request.auth,request.query_params.get('team'))
        period=dates(request.query_params.get('from'),request.query_params.get('to'))
        return Response({'version':webcake_version(request.auth,team,period,request.query_params.get('employee'))},
            headers={'Cache-Control':'private, no-store'})


class ReportFreshnessView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    @micro_cached(seconds=10)  # 26/11 load test: 0.55 s per tab click for a check that rarely changes
    def get(self, request):
        team = allowed_team(request.auth, request.query_params.get('team'))
        period = dates(request.query_params.get('from'), request.query_params.get('to'))
        # ADR-0096: in the GG unit the account filter names a Google account, not a Facebook one.
        from .ads_units import selected_unit
        google = selected_unit(request.auth, team, request.query_params.get('unit')) == 'GG'
        accounts, selected = report_accounts(request.auth, team, None if google else request.query_params.get('account'))
        ids = [a.pk for a in accounts if not selected or str(a.pk) == selected]
        coverage = CampaignCoverage.objects.filter(account_id__in=ids, date__in=period)
        rows = list(coverage.order_by('account_id', 'date').values_list('account_id', 'date', 'reset_id'))
        from .models import EmployeeCampaignCoverage
        employee_covers = EmployeeCampaignCoverage.objects.filter(account_id__in=ids, date__in=period)
        if (request.auth['role'] == 'ads' and not request.auth.get('team_read_access')):
            employee_covers = employee_covers.filter(employee_uuid=request.auth['employee_uuid'])
        # Statistics reads SheetDay. A different browser publishing a Sheet must
        # invalidate this report even when Facebook coverage has not changed.
        sources = SheetDay.objects.filter(team_uuid=team, date__in=period)
        basis = ['cpqc-integrity-v1', RATIO_VERSION, rows, list(sources.order_by('date').values_list('date', 'batch_id')),
                 list(CpqcPolicy.objects.filter(team_uuid=team, committed_at__isnull=False,
                     date_from__lte=period[-1]).order_by('pk').values_list('pk', flat=True)),
                 list(CampaignConnection.objects.filter(team_uuid=team).values_list('revision', 'source_revision')),
                 [(a.pk, a.currency, a.timezone) for a in accounts],
                 request.auth.get('performance_employees', request.auth['employees']),
                 request.auth.get('former_employees', [])]
        from .webcake_reporting import period_bindings
        bindings = period_bindings(team,period)
        employee = request.auth['employee_uuid'] if (request.auth['role'] == 'ads' and not request.auth.get('team_read_access')) else request.query_params.get('employee')
        if employee:
            bindings = bindings.filter(employee_uuid=employee)
        basis.append(list(bindings.order_by('pk').values_list('pk', 'date_from', 'price_mode')))
        basis.append(list(employee_covers.order_by('pk').values_list('account_id','date','employee_uuid','reset_id')))
        basis.append(list(WebcakeReportOrder.objects.filter(binding__in=bindings, date__in=period, state='accepted')
            .order_by('pk').values_list('pk', 'revision', 'amount')))
        from .sales_amount import rate_config, SALES_POLICY
        basis.append(['webcake-vnd-v3', [rate_config(team, m) for m in sorted({str(d)[:7] for d in period})], SALES_POLICY])
        if request.query_params.get('tab') == 'products':
            from .models import ProductReference
            from .product_mapping import VERSION as PRODUCT_MAPPING_VERSION
            basis.append(PRODUCT_MAPPING_VERSION)
            basis.append(list(ProductReference.objects.filter(team_uuid=team).order_by('uuid').values_list('uuid','name','aliases','version')))
        from .sales_reconciliation import version as reconciliation_version
        basis.append(reconciliation_version(team, period))
        from .models import GoogleAdsConnection, GoogleAdsSync
        basis.append(list(GoogleAdsSync.objects.filter(account__connection__team_uuid=team, state='ok', date_from__lte=period[-1],
                                                       date_to__gte=period[0]).order_by('pk').values_list('pk', 'finished_at')))
        from .models import SalesExchangeRate
        from .models import AdsCodeAlias
        basis.append(list(SalesExchangeRate.objects.filter(team_uuid=team).order_by('pk').values_list('pk', 'version', 'rate', 'usd_rate', 'rates')))
        basis.append(list(AdsCodeAlias.objects.order_by('code').values_list('code', 'team_uuid', 'employee_uuid')))
        from .ads_code_fix import fingerprint as code_fixes
        basis.append(code_fixes())  # ADR-0118
        from .report_tabs import fingerprint as tabs_fingerprint
        basis.append([[str(t), k, v] for t, k, v in tabs_fingerprint()])  # ADR-0122
        from .manual_ad_cost import fingerprint as manual_fingerprint
        basis.append(manual_fingerprint([team], period[0], period[-1]))  # ADR-0112
        version = hashlib.sha256(json.dumps(basis, default=str).encode()).hexdigest()
        latest = coverage.aggregate(date=Max('date'))['date']
        # A latest day is complete only when every scoped account has coverage.
        complete_days = {}
        for account, day, _ in rows:
            complete_days.setdefault(day, set()).add(account)
        latest_complete = max((d for d, seen in complete_days.items() if seen == set(ids)), default=None)
        fetched = coverage.filter(date=latest_complete).aggregate(value=Min('reset__fetched_at'))['value'] if latest_complete else None
        schedule = CampaignSchedule.objects.filter(connection__team_uuid=team).first()
        result = {'version': version, 'data_through': latest_complete, 'partial_through': latest,
                  'fetched_at': fetched, 'published_at': latest_team_publication(team, period, schedule),
                  'enabled': bool(schedule and schedule.enabled), 'mode': schedule.mode if schedule else None,
                  'state': schedule.state if schedule else 'disabled',
                  'error_code': schedule.error_code if schedule else ''}
        return Response(result, headers={'Cache-Control': 'private, no-store'})
