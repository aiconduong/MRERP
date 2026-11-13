"""Read-only deployment catalog owned by Recruitment, never an external product DB."""
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re

from django.conf import settings
from rest_framework.exceptions import ValidationError

FILES = {'index.html', 'jd.css', 'apply.js', 'cover.webp', 'logo.webp'}


@lru_cache(maxsize=4)
def _read_catalog(root_name, modified_ns, size):
    root = Path(root_name).resolve()
    registry = json.loads((root / 'registry.json').read_text('utf-8'))
    if registry.get('version') not in (1, 2) or not isinstance(registry.get('openings'), list):
        raise ValueError('Invalid static JD registry')
    if registry['version'] == 2 and not isinstance(registry.get('templates'), list):
        raise ValueError('Invalid static JD catalog')
    entries = {}
    for item in registry['openings'] + registry.get('templates', []):
        key = item.get('key') or item.get('slug')
        if not isinstance(key, str) or not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', key):
            raise ValueError('Invalid static JD key')
        directory = (root / key).resolve(strict=True)
        if not directory.is_relative_to(root) or directory == root or set(item.get('files', {})) != FILES:
            raise ValueError('Invalid static JD assets')
        for name, digest in item['files'].items():
            asset = (directory / name).resolve(strict=True)
            if not asset.is_relative_to(directory) or hashlib.sha256(asset.read_bytes()).hexdigest() != digest:
                raise ValueError('Invalid static JD checksum')
        source = item.get('source_url')
        if not isinstance(source, str) or not source.startswith('https://'):
            raise ValueError('Invalid static JD source')
        entries[source] = {'content': item.get('content', ''), 'key': key, 'template': bool(item.get('key'))}
    return entries


def catalog_entries():
    try:
        root = Path(settings.MRERP_STATIC_JD_ROOT)
        stat = (root / 'registry.json').stat()
        return _read_catalog(str(root), stat.st_mtime_ns, stat.st_size)
    except (OSError, ValueError, TypeError, KeyError):
        return {}


def static_jd_ready(source_url):
    return bool(catalog_entries().get(source_url, {}).get('template'))


def require_static_jd(source_url):
    if settings.MRERP_RECRUITMENT_STATIC_REQUIRED and not static_jd_ready(source_url):
        raise ValidationError({'jd_document': 'JD chưa có bản tĩnh.'})
