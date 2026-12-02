"""26/11/2026 load test: a viewer clicking between report tabs re-asks the same report and freshness every second.
A few-second answer cache per (path, parameters, viewer's exact authorized scope) serves those repeats."""
from unittest.mock import patch
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory, force_authenticate
from rest_framework.views import APIView
from .report_microcache import micro_cached

CALLS = []


class Echo(APIView):
    @micro_cached(seconds=10)
    def get(self, request):
        CALLS.append(dict(request.query_params))
        status = int(request.query_params.get('status', 200))
        return Response({'n': len(CALLS)}, status=status, headers={'Cache-Control': 'private, no-store'})


def ctx(**extra):
    return {'role': 'ceo', 'employee_uuid': 'e1', 'teams': [{'uuid': 't1'}], 'team_read_access': True, **extra}


@override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'}})
class MicroCacheTests(TestCase):
    def setUp(self):
        cache.clear()
        CALLS.clear()
        self.data = ['published-1']
        patcher = patch('crm_domain.report_microcache.stamp', side_effect=lambda *a: list(self.data))
        patcher.start()
        self.addCleanup(patcher.stop)

    def get(self, auth, headers=None, **params):
        query = {'team': 't1', 'from': '2026-11-01', 'to': '2026-11-30', **params}
        request = APIRequestFactory().get('/api/v1/crm/reports/products/', query, **(headers or {}))
        force_authenticate(request, user=type('U', (), {'is_authenticated': True})(), token=auth)
        return Echo.as_view()(request)

    def test_a_repeat_within_seconds_is_served_without_rebuilding(self):
        first, second = self.get(ctx()), self.get(ctx())
        self.assertEqual((first.data, second.data, len(CALLS)), ({'n': 1}, {'n': 1}, 1))
        self.assertEqual(second['Cache-Control'], 'private, no-store')

    def test_other_parameters_or_another_scope_never_share(self):
        self.get(ctx())
        self.get(ctx(), employee='x')
        self.get(ctx(role='leader'))
        self.get(ctx(employee_uuid='e2'))
        self.assertEqual(len(CALLS), 4)

    def test_fresh_request_and_errors_are_never_cached(self):
        self.get(ctx())
        self.get(ctx(), headers={'HTTP_X_REPORT_FRESH': '1'})
        self.assertEqual(len(CALLS), 2)
        self.get(ctx(), status=503)
        self.get(ctx(), status=503)
        self.assertEqual(len(CALLS), 4)

    def test_newly_published_data_is_never_hidden(self):
        self.get(ctx())
        self.data = ['published-2']  # a Facebook read, Sheet, catalog, rate or Ads code changed
        self.assertEqual(self.get(ctx()).data, {'n': 2})

    def test_requests_without_team_or_period_are_not_cached(self):
        for _ in range(2):
            request = APIRequestFactory().get('/api/v1/crm/reports/products/', {'team': 't1'})
            force_authenticate(request, user=type('U', (), {'is_authenticated': True})(), token=ctx())
            Echo.as_view()(request)
        self.assertEqual(len(CALLS), 2)

    def test_expires(self):
        with patch('crm_domain.report_microcache.cache.set') as cache_set:
            self.get(ctx())
        self.assertEqual(cache_set.call_args.kwargs.get('timeout'), 10)

    def test_off_when_report_cache_is_off(self):
        with override_settings(CRM_REPORT_CACHE_ENABLED=False):
            self.get(ctx())
            self.get(ctx())
        self.assertEqual(len(CALLS), 2)
