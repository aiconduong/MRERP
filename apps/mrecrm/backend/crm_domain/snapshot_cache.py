"""Bounded compressed cache of immutable report fragments, never authorization."""
import pickle
import zlib
from django.conf import settings
from django.core.cache import cache


def read(key):
    if not getattr(settings, 'CRM_REPORT_CACHE_ENABLED', False):
        return None
    try:
        value = cache.get(key)
        return pickle.loads(zlib.decompress(value)) if value is not None else None
    except Exception:
        return None


def write(key, value, ttl=600):
    if not getattr(settings, 'CRM_REPORT_CACHE_ENABLED', False):
        return
    try:
        packed = pickle.dumps(value, protocol=pickle.HIGHEST_PROTOCOL)
        if len(packed) <= 16 * 1024 * 1024:
            packed = zlib.compress(packed, level=1)
            if len(packed) <= 512 * 1024:
                cache.set(key, packed, timeout=ttl)
    except Exception:
        pass
