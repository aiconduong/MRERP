"""Keep recently viewed Team reports warm in the shared report cache (ADR-0081).

Readers' requests record which report pages were viewed (path, parameters and the
viewer's own authenticated scope). A background loop re-requests exactly those pages
through the normal cached views after published data changes, so the next viewer with
the same scope reads a ready result. The loop never serves anything itself: a viewer
only gets a result whose key matches their own authorized scope and current data.
"""
import hashlib
import json
import time
from types import SimpleNamespace
from urllib.parse import urlencode

from django.conf import settings
from django.core.cache import cache

TARGETS_KEY = 'report-warm:targets:v1'
STAMPS_KEY = 'report-warm:stamps:v1'
LOCK_KEY = 'report-warm:lock'
KEEP_SECONDS = 24 * 3600
MAX_TARGETS = 60
TOUCH_SECONDS = 60
WARM_PATHS = ('/api/v1/crm/reports/products/', '/api/v1/crm/reports/')


def _digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def remember_target(request, ctx):
    """Best effort; a cache problem never affects the report request."""
    try:
        path = getattr(request, 'path', '')
        if path not in WARM_PATHS:
            return
        from .report_cache import UI_ONLY_PARAMS
        params = {k: v for k, v in request.query_params.items() if k not in UI_ONLY_PARAMS}
        if not params.get('team') or not params.get('from') or not params.get('to'):
            return
        if path == '/api/v1/crm/reports/' and params.get('report_source') != 'facebook_sheet':
            return
        ctx_id = _digest(ctx)
        ident = _digest([path, sorted(params.items()), ctx_id])
        now = time.time()
        targets = cache.get(TARGETS_KEY) or {}
        if now - targets.get(ident, {}).get('seen', 0) < TOUCH_SECONDS:
            return
        cache.set('report-warm:ctx:' + ctx_id, ctx, timeout=KEEP_SECONDS)
        targets[ident] = {'path': path, 'params': params, 'ctx': ctx_id, 'seen': now}
        fresh = sorted((t for t in targets.items() if now - t[1]['seen'] < KEEP_SECONDS),
                       key=lambda t: -t[1]['seen'])[:MAX_TARGETS]
        cache.set(TARGETS_KEY, dict(fresh), timeout=KEEP_SECONDS)
    except Exception:
        pass


def data_stamp(team, start, end):
    """Cheap change detector for one Team/period. It only decides when to re-warm;
    the report key itself still fingerprints every input exactly."""
    from django.db.models import Count, Max, Q, Sum
    from django.utils import timezone
    from .models import (CampaignAccount, CampaignCoverage, CpqcPolicy, EmployeeCampaignCoverage, ProductReference,
                         SalesExchangeRate, SheetDay, WebcakeReportBinding, WebcakeReportOrder)
    from .sales_reconciliation import version
    from .sheet_metrics import dates
    period = dates(start, end)
    window = {'date__range': (period[0], period[-1])}
    return _digest([
        timezone.localdate().isoformat(),
        CampaignCoverage.objects.filter(account__connection__team_uuid=team, **window).aggregate(
            n=Count('pk'), r=Max('reset__finished_at'), f=Max('reset__fetched_at')),
        EmployeeCampaignCoverage.objects.filter(account__connection__team_uuid=team, **window).aggregate(
            n=Count('pk'), r=Max('reset__finished_at')),
        SheetDay.objects.filter(team_uuid=team, **window).aggregate(n=Count('pk'), b=Max('batch__committed_at')),
        CpqcPolicy.objects.filter(team_uuid=team, committed_at__isnull=False).aggregate(n=Count('pk'), c=Max('committed_at')),
        CampaignAccount.objects.filter(connection__team_uuid=team).aggregate(
            n=Count('pk'), r=Max('connection__revision'), a=Count('pk', filter=Q(available=True))),
        WebcakeReportBinding.objects.filter(team_uuid=team).aggregate(n=Count('pk'), u=Max('pk')),
        WebcakeReportOrder.objects.filter(binding__team_uuid=team, **window).aggregate(
            n=Count('pk'), u=Max('updated_at'), r=Sum('revision')),
        version(team, period),
        SalesExchangeRate.objects.filter(team_uuid=team).aggregate(v=Sum('version'), n=Count('pk')),
        ProductReference.objects.filter(team_uuid=team).aggregate(v=Sum('version'), n=Count('pk')),
    ])


def _request(target, ctx):
    path, params = target['path'], dict(target['params'])
    query = urlencode(sorted(params.items()))
    return SimpleNamespace(auth=ctx, query_params=params, path=path, headers={'X-Report-Fresh': '1'},
                           get_full_path=lambda: path + '?' + query)


def warm_once(log=None):
    """Re-request every recently viewed page whose Team data changed. Returns pages warmed."""
    if not getattr(settings, 'CRM_REPORT_CACHE_ENABLED', False):
        return 0
    if not cache.add(LOCK_KEY, True, timeout=600):
        return 0
    warmed = 0
    try:
        from .product_report import ProductReportView
        from .views import ReportsView
        targets = cache.get(TARGETS_KEY) or {}
        stamps = cache.get(STAMPS_KEY) or {}
        now = time.time()
        groups = {}
        for ident, target in sorted(targets.items(), key=lambda t: -t[1]['seen']):
            if now - target['seen'] >= KEEP_SECONDS:
                continue
            p = target['params']
            groups.setdefault((p['team'], p['from'], p['to']), []).append(target)
        for (team, start, end), items in groups.items():
            try:
                stamp = data_stamp(team, start, end)
            except Exception:
                continue
            group_key = f'{team}/{start}/{end}'
            if stamps.get(group_key) == stamp:
                continue
            complete = True
            for target in items:
                ctx = cache.get('report-warm:ctx:' + target['ctx'])
                if ctx is None:
                    continue
                view = ProductReportView.get if target['path'].endswith('/products/') else ReportsView.get
                started = time.perf_counter()
                try:
                    response = view(None, _request(target, ctx))
                    ok = getattr(response, 'status_code', 500) == 200
                except Exception:
                    ok = False  # Permission or validation now refuses this scope: nothing is warmed.
                complete = complete and ok
                warmed += int(ok)
                if log:
                    log(f'report_warm team={team[:8]} path={target["path"][-10:]} ok={ok} '
                        f'seconds={time.perf_counter() - started:.2f}')
            if complete:
                stamps[group_key] = stamp
        cache.set(STAMPS_KEY, stamps, timeout=KEEP_SECONDS)
    finally:
        cache.delete(LOCK_KEY)
    return warmed
