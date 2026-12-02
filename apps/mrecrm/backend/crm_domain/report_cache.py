"""Short scope-bound cache of published reports, after per-request ERP auth."""
import hashlib
import json
import time
from functools import wraps
from django.conf import settings
from django.core.cache import cache
from rest_framework.response import Response


# ADR-0081: identity parts that never change a Team reader's report. Every other
# ctx field (teams, rosters, read access, history window) stays in the key.
VIEWER_ONLY = ('role', 'team_uuid', 'write_teams', 'can_read_contacts', 'company_scope')
UI_ONLY_PARAMS = {'tab'}

# Only non-PII calculation inputs. Include shipping and state, not just row count, so corrections cannot keep a
# stale total.
SALES_ROW_FIELDS = ('pk', 'binding_id', 'date', 'state', 'reason', 'amount', 'currency', 'revision', 'updated_at',
                    'source__details__normalized__version', 'source__details__normalized__shipping',
                    'source__details__shipping_fee')


def sales_fingerprint(rows):
    """26/11/2026 load test: every report read listed the month's ~5,400 sales rows in Python (0.1 s of SQL plus
    0.2-0.3 s decoding JSON) only to hash them. PostgreSQL now digests the very same columns and returns one short
    value; any change of any row still changes the key. Other databases (tests) keep the full list."""
    query = rows.order_by('pk').values_list(*SALES_ROW_FIELDS)
    from django.db import connections
    connection = connections[query.db]
    if connection.vendor != 'postgresql':
        return list(query)
    sql, params = query.query.sql_with_params()
    with connection.cursor() as cursor:
        cursor.execute(f'SELECT count(*), md5(coalesce(string_agg(row_to_json(t)::text, chr(10) '
                       f'ORDER BY row_to_json(t)::text), \'\')) FROM ({sql}) t', params)
        count, digest = cursor.fetchone()
    return ['pg-md5-v1', count, digest]


def shared_scope(ctx, shared):
    """Team readers with an identical scope may share one published result (ADR-0081)."""
    return bool(shared) and ctx.get('team_read_access') is True


def report_path(request, shared):
    if not shared:
        return request.get_full_path()
    params = sorted((k, v) for k, v in request.query_params.items() if k not in UI_ONLY_PARAMS)
    return request.path + '?' + json.dumps(params)


# 23/11: a viewer coming back after a break still sees their last table at once (then the fresh one replaces it).
STALE_SECONDS = 2 * 24 * 3600


def cached_report(method=None, *, ttl=15, employee_overlays=True, max_bytes=512 * 1024, stale_ttl=0, shared=False,
                  stale_opt_in=False):
    """stale_ttl > 0 lets a viewer see their own last report at once while a
    fresh one is built: same path and authorization scope, never another
    viewer's data. The client must then re-request with X-Report-Fresh: 1.
    stale_opt_in=True: only a client sending X-Report-Stale: 1 gets the stale table
    (other callers of the same endpoint keep waiting for the exact report).

    shared=True (ADR-0081): Team readers whose whole report scope is identical
    share the result; viewer-only identity fields are left out of the key and the
    Team is authorized before any cache read. Restricted viewers keep own keys."""
    if method is None:
        return lambda function: cached_report(function, ttl=ttl, employee_overlays=employee_overlays,
                                              max_bytes=max_bytes, stale_ttl=stale_ttl, shared=shared,
                                              stale_opt_in=stale_opt_in)
    @wraps(method)
    def read(view, request, *args, **kwargs):
        if not getattr(settings, 'CRM_REPORT_CACHE_ENABLED', False):
            return method(view, request, *args, **kwargs)
        ctx = request.auth
        fields = ('role', 'team_uuid', 'teams', 'employees', 'performance_employees', 'former_employees', 'write_teams',
                  'team_read_access', 'can_read_contacts', 'company_scope', 'scope_version', 'mkt_sales_gross',
                  'unit_scope')  # ADR-0092: a viewer limited to one Ads unit never shares a whole-Team result
        scope = {k: ctx.get(k) for k in fields}
        from .history_access import window
        scope['history_window'] = window(ctx)
        from .mkt_sales_display import POLICY
        scope['mkt_sales_display_policy'] = POLICY
        from .models import SalesExchangeRate
        if getattr(request, 'query_params', {}).get('view') == 'product_day' or '/reports/products/' in getattr(request, 'path', ''):
            from .product_mapping import VERSION as PRODUCT_MAPPING_VERSION
            scope['product_mapping_version'] = PRODUCT_MAPPING_VERSION
            scope['product_cost_detail_schema'] = 2
            from .mkt_sales_display import PRODUCT_POLICY
            scope['product_sales_display_policy'] = PRODUCT_POLICY
            from .models import ProductReference
            scope['product_catalog'] = list(ProductReference.objects.filter(team_uuid__in=[t['uuid'] for t in ctx.get('teams', [])]).order_by('uuid').values_list('uuid', 'name', 'aliases', 'version'))
        scope['sales_fx'] = list(SalesExchangeRate.objects.filter(
            team_uuid__in=[t['uuid'] for t in ctx.get('teams', [])]
        ).order_by('team_uuid', 'month').values_list('team_uuid', 'month', 'version'))
        if not ctx.get('team_read_access'):
            scope['employee_uuid'] = ctx.get('employee_uuid')
        share = shared_scope(ctx, shared)
        if share:
            # Authorize the Team before reading anything another viewer warmed.
            from .campaigns import allowed_team
            if request.query_params.get('team'):
                allowed_team(ctx, request.query_params.get('team'))
            for field in VIEWER_ONLY:
                scope.pop(field, None)
        path = report_path(request, share)
        version = 'v3-team' if share else 'v1'
        # Authorization-only scope (no data fingerprint) for the stale fallback.
        latest_key = f'published-report-latest:{version}:' + hashlib.sha256(json.dumps(
            [path, scope, kwargs], sort_keys=True, default=str).encode()).hexdigest()
        headers = getattr(request, 'headers', None) or {}
        allow_stale = stale_ttl > 0 and headers.get('X-Report-Fresh') != '1' and (
            not stale_opt_in or headers.get('X-Report-Stale') == '1')
        # Read the key and report in the same database snapshot (see wrapper
        # below). A committed coverage replacement must bypass the old cache.
        from .models import CampaignCoverage, EmployeeCampaignCoverage, CpqcPolicy, SheetDay
        from .request_memo import remember
        teams = [t['uuid'] for t in ctx.get('teams', [])]
        if getattr(request, 'query_params', None) is not None:
            selected_team = request.query_params.get('team')
            if selected_team in teams:
                teams = [selected_team]
            coverage_filter, sheet_filter, policy_filter = {}, {}, {}
            try:
                from datetime import date
                start = date.fromisoformat(request.query_params.get('from', ''))
                end = date.fromisoformat(request.query_params.get('to', ''))
                coverage_filter = sheet_filter = {'date__range': (start, end)}
                policy_filter = {'date_from__lte': end}  # earlier policies carry forward
            except (TypeError, ValueError):
                pass  # Endpoint validation retains the original error contract.
            # 26/11/2026: a product tab builds this key twice (the tab and the shared Team base inside it). Inside one
            # report read (one database snapshot) the same lookups give the same rows, so they run once.
            period_key = (tuple(teams), str(coverage_filter.get('date__range')))
            scope['publications'] = remember(('cache-key-publications', period_key, bool(employee_overlays)), lambda: [
                list(CampaignCoverage.objects.filter(account__connection__team_uuid__in=teams, **coverage_filter).order_by('pk').values_list('pk', 'reset_id')),
                list(EmployeeCampaignCoverage.objects.filter(account__connection__team_uuid__in=teams, **coverage_filter).order_by('pk').values_list('pk', 'reset_id')) if employee_overlays else [],
                list(CpqcPolicy.objects.filter(team_uuid__in=teams, committed_at__isnull=False, **policy_filter).order_by('pk').values_list('pk', flat=True)),
                list(SheetDay.objects.filter(team_uuid__in=teams, **sheet_filter).order_by('pk').values_list('pk', 'batch_id')),
            ])
            from .models import CampaignAccount
            scope['accounts'] = remember(('cache-key-accounts', tuple(teams)), lambda: list(
                CampaignAccount.objects.filter(connection__team_uuid__in=teams)
                .order_by('pk').values_list('pk', 'name', 'available', 'currency', 'timezone',
                                           'connection__revision', 'connection__source_revision')))
            # ADR-0096: the GG unit reads Google Ads reads; a new successful read must bypass the cache.
            from .models import GoogleAdsConnection, GoogleAdsSync
            google_reads = GoogleAdsSync.objects.filter(account__connection__team_uuid__in=teams, state='ok')
            if coverage_filter:
                google_reads = google_reads.filter(date_from__lte=end, date_to__gte=start)
            scope['google'] = remember(('cache-key-google', period_key),
                                       lambda: list(google_reads.order_by('pk').values_list('pk', 'finished_at')))
            from .models import SalesExchangeRate
            from .models import AdsCodeAlias
            scope['sales_fx_units'] = remember(('cache-key-fx-units', tuple(teams)), lambda: list(
                SalesExchangeRate.objects.filter(team_uuid__in=teams).order_by('pk').values_list('pk', 'version', 'rate', 'usd_rate', 'rates')))
            # ADR-0112: a typed cost added, edited or deleted changes the CPQC of the period.
            from .manual_ad_cost import fingerprint as manual_fingerprint
            scope['manual_costs'] = remember(('cache-key-manual-costs', period_key), lambda: manual_fingerprint(
                teams, *(coverage_filter.get('date__range') or (None, None))))
            from .ads_code_fix import fingerprint as code_fixes
            scope['ads_codes'] = remember(('cache-key-ads-codes',), lambda: [list(
                AdsCodeAlias.objects.order_by('code').values_list('code', 'team_uuid', 'employee_uuid')), code_fixes(),
                __import__('crm_domain.report_tabs', fromlist=['x']).fingerprint()])  # ADR-0118, ADR-0122
            if request.query_params.get('report_source') == 'facebook_sheet' or '/reports/products/' in getattr(request, 'path', ''):
                from .campaigns import allowed_team
                from .sheet_metrics import dates
                from .models import WebcakeReportBinding, WebcakeReportOrder
                team = allowed_team(ctx, request.query_params.get('team'))
                period = dates(request.query_params.get('from'), request.query_params.get('to'))
                from .sales_reconciliation import version
                scope['sales_reconciliation'] = version(team, period)
                bindings = WebcakeReportBinding.objects.filter(team_uuid=team)
                scope['sales_bindings'] = remember(('cache-key-bindings', str(team)),
                                                   lambda: list(bindings.order_by('pk').values()))
                # Only non-PII calculation inputs. Include shipping and state,
                # not just row count, so corrections cannot keep a stale total.
                scope['sales_rows'] = remember(('cache-key-sales-rows', str(team), str(period[0]), str(period[-1])),
                    lambda: sales_fingerprint(WebcakeReportOrder.objects.filter(binding__in=bindings,
                        date__range=(period[0], period[-1]))))
        from .report_ratios import RATIO_VERSION
        key = ('published-report:v3-team:' if share else 'published-report:v2:') + hashlib.sha256(
            json.dumps([RATIO_VERSION, path, scope, kwargs], sort_keys=True, default=str).encode()).hexdigest()
        if share:
            from .report_warm import remember_target
            remember_target(request, ctx)
        try:
            value = cache.get(key)
            if value is not None:
                return Response(value, headers={'Cache-Control':'private, no-store'})
            if allow_stale:
                previous = cache.get(latest_key)
                if previous is not None:
                    return Response({**previous, 'stale_report': True}, headers={'Cache-Control':'private, no-store'})
            if not cache.add(key+':lock', True, timeout=10):
                until = time.monotonic()+2
                while time.monotonic() < until:
                    time.sleep(.05)
                    value = cache.get(key)
                    if value is not None:
                        return Response(value, headers={'Cache-Control':'private, no-store'})
        except Exception:
            pass  # An unavailable optimization never changes authorization.
        response = method(view, request, *args, **kwargs)
        if response.status_code == 200:
            try:
                import pickle
                if len(pickle.dumps(response.data, protocol=pickle.HIGHEST_PROTOCOL)) <= max_bytes:
                    cache.set(key, response.data, timeout=ttl)
                    if stale_ttl > 0:
                        cache.set(latest_key, response.data, timeout=stale_ttl)
            except Exception:
                pass
        response['Cache-Control'] = 'private, no-store'
        return response
    @wraps(method)
    def consistent(view, request, *args, **kwargs):
        from .report_snapshot import report_snapshot
        with report_snapshot():
            return read(view, request, *args, **kwargs)
    return consistent


def cached_statistics(method):
    """Only the explicitly versioned Facebook/Sheet report, not mutable CRUD reports."""
    # The key fingerprints every published input, so a longer ttl cannot serve old numbers.
    cached = cached_report(method, ttl=600, shared=True, stale_ttl=STALE_SECONDS, stale_opt_in=True)

    @wraps(method)
    def read(view, request, *args, **kwargs):
        if request.query_params.get('report_source') != 'facebook_sheet':
            return method(view, request, *args, **kwargs)
        return cached(view, request, *args, **kwargs)
    return read
