
# Đo thời gian Django cho bench/run.sh (SPEC được run.sh chèn ở đầu). Chạy trong một transaction rồi rollback, PGOPTIONS
# chỉ đọc, cache tạm locmem, celery không gửi. Mỗi API chạy 8 lần, bỏ lần đầu, in trung vị (ms).
import hashlib, json, time
import django.test.signals  # noqa: F401  (override_settings(CACHES) resets the cache handlers)
from django.db import connection, transaction
from django.test.utils import override_settings
from django.urls import resolve
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.sessions.backends.signed_cookies import SessionStore
from rest_framework.test import APIRequestFactory, force_authenticate
import celery.app.task

celery.app.task.Task.apply_async = lambda self, *a, **k: None

def q(sql):
    with connection.cursor() as c:
        c.execute(sql)
        return [r[0] for r in c.fetchall()]

def body_of(resp):
    if hasattr(resp, 'render') and not getattr(resp, 'is_rendered', True):
        resp.render()
    ct = resp.get('Content-Type', '')
    raw = b''.join(resp.streaming_content) if getattr(resp, 'streaming', False) else resp.content
    if 'json' in ct:
        try:
            return ct, json.loads(raw or b'null')
        except Exception:
            pass
    return ct, {'sha': hashlib.sha256(raw).hexdigest(), 'len': len(raw)}

out = {'_meta': {}}
HOST = 'mrecom.vn'
with override_settings(CACHES={'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'}}):
    with transaction.atomic():
        try:
            User = get_user_model()
            params = {k: q(v) for k, v in SPEC['params'].items()}
            out['_meta']['params'] = {k: hashlib.sha256('|'.join(v).encode()).hexdigest()[:10] + ':' + str(len(v)) for k, v in params.items()}
            out['_meta']['host_allowed'] = HOST in settings.ALLOWED_HOSTS or '*' in settings.ALLOWED_HOSTS or any(h.startswith('.') and HOST.endswith(h) for h in settings.ALLOWED_HOSTS)
            f = APIRequestFactory()
            for persona, sql in SPEC['personas'].items():
                ids = q(sql)
                if not ids:
                    out['_meta'][persona] = None
                    continue
                user = User.objects.get(pk=ids[0])
                out['_meta'][persona] = hashlib.sha256(user.username.encode()).hexdigest()[:10]
                for tmpl in SPEC['paths']:
                    key = next((k for k in params if '{' + k + '}' in tmpl), None)
                    for p in ([tmpl.replace('{' + key + '}', v) for v in params[key]] if key else [tmpl]):
                        try:
                            m = resolve(p.split('?')[0])
                            req = f.get(p, HTTP_HOST=HOST)
                            req.session = SessionStore()
                            req.user = user
                            force_authenticate(req, user=user)
                            sid = transaction.savepoint()
                            try:
                                ts = []
                                for i in range(8):
                                    req = f.get(p, HTTP_HOST=HOST); req.session = SessionStore(); req.user = user; force_authenticate(req, user=user)
                                    t0 = time.perf_counter(); resp = m.func(req, *m.args, **m.kwargs); ct, b = body_of(resp); ts.append((time.perf_counter() - t0) * 1000)
                                ts = sorted(ts[1:])
                                out[persona + '|' + p] = {'s': resp.status_code, 'ms': ts[len(ts) // 2]}
                            finally:
                                transaction.savepoint_rollback(sid)
                        except Exception as e:
                            out[persona + '|' + p] = {'s': 'EXC', 'b': type(e).__name__ + ':' + str(e)[:80]}
        finally:
            transaction.set_rollback(True)

print('@@S3CMP@@' + json.dumps(out, default=str, ensure_ascii=False))
