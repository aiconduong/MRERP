"""26/11/2026 (user: "làm cả 3", after the production load test): a short answer cache for report reads.

A viewer clicking between report tabs asks the same report and freshness again within seconds; each answer cost
0.2-0.7 s of a worker just to re-check the data fingerprint. Within a few seconds the same request is answered from
this cache. The key is the path, every query parameter and the viewer's whole authorized ERP context, so a cached
answer is only ever served to the same scope that produced it. Only 200 answers are kept; `X-Report-Fresh: 1`
(the client asking for a rebuilt report) always bypasses it. Data published meanwhile shows up after at most
`seconds`.
"""
import hashlib
import json
from functools import wraps

from django.conf import settings
from django.core.cache import cache
from rest_framework.response import Response

MAX_BYTES = 4 * 1024 * 1024
KEPT_HEADERS = ('Cache-Control',)


def stamp(team, start, end):
    """Cheap change detector: a publication, catalog, rate, Google read or Ads code change makes a new key, so newly
    published data is never hidden behind this cache (the report then answers stale/fresh exactly as before)."""
    from django.db.models import Count, Max
    from .models import AdsCodeAlias, AdsCodeFix, GoogleAdsSync, ReportTab
    from .report_warm import data_stamp
    return [data_stamp(team, start, end),
            GoogleAdsSync.objects.filter(account__connection__team_uuid=team, state='ok').aggregate(n=Count('pk'), f=Max('finished_at')),
            AdsCodeAlias.objects.aggregate(n=Count('pk'), c=Max('created_at')),
            AdsCodeFix.objects.aggregate(n=Count('pk'), c=Max('created_at')),  # ADR-0118 (undo lowers the count)
            ReportTab.objects.aggregate(n=Count('pk'), c=Max('created_at'))]  # ADR-0122


def micro_cached(seconds=10):
    def decorate(method):
        @wraps(method)
        def get(view, request, *args, **kwargs):
            headers = getattr(request, 'headers', None) or {}
            query = request.query_params
            if (not getattr(settings, 'CRM_REPORT_CACHE_ENABLED', False) or headers.get('X-Report-Fresh') == '1'
                    or not (query.get('team') and query.get('from') and query.get('to'))):
                return method(view, request, *args, **kwargs)
            try:
                data = stamp(query['team'], query['from'], query['to'])
            except Exception:
                return method(view, request, *args, **kwargs)  # invalid period: the view answers its own error
            params = sorted((k, sorted(v)) for k, v in query.lists())
            raw = json.dumps([request.path, params, kwargs, request.auth, headers.get('X-Report-Stale', ''), data],
                             sort_keys=True, default=str)
            key = 'report-micro:v1:' + hashlib.sha256(raw.encode()).hexdigest()
            try:
                hit = cache.get(key)
            except Exception:
                hit = None
            if hit is not None:
                return Response(hit['data'], status=200, headers=hit['headers'])
            response = method(view, request, *args, **kwargs)
            if getattr(response, 'status_code', None) == 200 and isinstance(response, Response):
                try:
                    if len(json.dumps(response.data, default=str)) <= MAX_BYTES:
                        kept = {h: response[h] for h in KEPT_HEADERS if response.has_header(h)}
                        cache.set(key, {'data': response.data, 'headers': kept}, timeout=seconds)
                except Exception:
                    pass  # a cache problem never breaks the report
            return response
        return get
    return decorate
