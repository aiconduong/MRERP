# Đo Báo cáo chi phí (report_cpqc) trên Django CRM cho bench/run.sh. run.sh chèn CTX (ngữ cảnh CEO), FROM, TO ở đầu.
# Giao dịch chỉ đọc, cache tắt. Mỗi Team chạy 5 lần, bỏ lần đầu, in trung vị (ms).
import json, time
from django.db import connection, transaction
from django.http import QueryDict
from django.test import override_settings

out = {}
with override_settings(CACHES={'default': {'BACKEND': 'django.core.cache.backends.dummy.DummyCache'}}):
    from crm_domain.history_access import unrestricted
    from crm_domain.ads_units import with_google_units
    from crm_domain.cpqc import report_cpqc
    with transaction.atomic():
        with connection.cursor() as c:
            c.execute('SET TRANSACTION READ ONLY')
        CTX['history_unrestricted'] = unrestricted(CTX)
        try:
            with_google_units(CTX)
        except Exception:
            pass
        for t in CTX['teams']:
            q = QueryDict(mutable=True)
            q.update({'report_source': 'facebook_sheet', 'from': FROM, 'to': TO, 'team': t['uuid']})
            ts = []
            try:
                for i in range(5):
                    t0 = time.perf_counter(); r = report_cpqc(q, CTX); ts.append((time.perf_counter() - t0) * 1000)
                ts = sorted(ts[1:])
                out[t['name']] = {'ms': ts[len(ts) // 2], 'rows': len(json.dumps(r, default=str))}
            except Exception as e:
                out[t['name']] = {'err': type(e).__name__}
print('@@S3CMP@@' + json.dumps(out, ensure_ascii=False))
