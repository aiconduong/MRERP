# Chạy trong container CRM Django prod: báo cáo chi phí (report_cpqc) của từng Team cho kỳ FROM..TO, giao dịch chỉ đọc, cache tắt.
# Đọc ngữ cảnh CEO từ stdin, ghi JSON {team: report} ra stdout.
import json, os, sys
from django.core.cache import caches
from django.db import connection, transaction
from django.http import QueryDict
from django.test import override_settings

ctx = json.loads(os.environ['CTX'])
first, last = os.environ['FROM'], os.environ['TO']
out = {}
with override_settings(CACHES={'default': {'BACKEND': 'django.core.cache.backends.dummy.DummyCache'}}):
    for name in list(caches):
        pass
    from crm_domain.history_access import unrestricted
    from crm_domain.ads_units import with_google_units
    from crm_domain.cpqc import report_cpqc
    with transaction.atomic():
        with connection.cursor() as c:
            c.execute('SET TRANSACTION READ ONLY')
        ctx['history_unrestricted'] = unrestricted(ctx)
        try:
            with_google_units(ctx)
        except Exception:
            pass
        for team in [t['uuid'] for t in ctx['teams']]:
            q = QueryDict(mutable=True)
            q.update({'report_source': 'facebook_sheet', 'from': first, 'to': last, 'team': team})
            try:
                out[team] = report_cpqc(q, ctx)
            except Exception as e:
                out[team] = {'error': type(e).__name__, 'detail': str(e)[:200]}
sys.stdout.write(json.dumps(out, default=str, sort_keys=True))
