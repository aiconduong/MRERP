"""ADR-0111: read-only calls to Pancake POS (https://pos.pages.fm/api/v1). Never writes to POS.

The account key (pos_user_…) reads every shop its owner belongs to. It travels as the `api_key` query parameter
(POS's documented way), so a URL is never logged. The key lives in POS_KEYS_DIR, one file per Team.
"""
import json
import os
import re
import tempfile
import uuid
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request

from .source_guard import build_opener  # ADR-0115: GET only to source hosts

from django.conf import settings

from .webcake_sync import SyncError

BASE = 'https://pos.pages.fm/api/v1/'
KEY = re.compile(r'[A-Za-z0-9_\-]{20,200}')
SHOP = re.compile(r'\d{1,20}')
PAGE_SIZE = 50  # 01/12: a Thai shop's orders weigh ~20 KB each (long histories); 100 per page passed the 8 MB cap
MAX_PAGES = 400  # 20.000 orders per window; more means the window is wrong, never a silent cut


def key_path(key_id):
    """One private file per key (user 01/12/2026: several keys per Team). The first key of a Team has the Team's uuid."""
    return Path(getattr(settings, 'POS_KEYS_DIR', '/run/pos-keys')) / f'{uuid.UUID(str(key_id))}.json'


def save_key(team, key):
    """Atomic private write, same as the Webcake read keys (ADR-0107)."""
    path = key_path(team)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix='.key-')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump({'key': key}, f)
            f.flush(); os.fsync(f.fileno())
        os.chmod(temporary, 0o600)
        folder = os.stat(path.parent)
        if hasattr(os, 'geteuid') and os.geteuid() == 0 and (folder.st_uid, folder.st_gid) != (0, 0):
            os.chown(temporary, folder.st_uid, folder.st_gid)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def delete_key(key_id):
    try:
        key_path(key_id).unlink()
    except FileNotFoundError:
        pass


def read_key(team):
    try:
        key = json.loads(key_path(team).read_text(encoding='utf-8'))['key']
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return key if isinstance(key, str) and KEY.fullmatch(key) else None


def _get(path, key, query=None):
    url = BASE + path + '?' + urlencode({**(query or {}), 'api_key': key}, doseq=True)
    try:
        with build_opener().open(Request(url, headers={'Accept': 'application/json'}), timeout=45) as response:
            raw = response.read(8_000_001)
    except HTTPError as e:
        raise SyncError('auth_required' if e.code in (401, 403) else 'rate_limited' if e.code == 429
                        else 'upstream_unavailable') from None
    except (URLError, TimeoutError, OSError):
        raise SyncError('upstream_unavailable') from None  # never the URL: it carries the key
    if len(raw) > 8_000_000:
        raise SyncError('response_too_large')
    try:
        data = json.loads(raw)
    except ValueError:
        raise SyncError('invalid_response') from None
    if not isinstance(data, dict) or data.get('success') is False:
        raise SyncError('invalid_response')
    return data


def shops(key):
    """[{'shop_id', 'name'}] the key can read."""
    rows = _get('shops', key).get('shops')
    if not isinstance(rows, list):
        raise SyncError('invalid_response')
    result = []
    for row in rows:
        shop = str((row or {}).get('id', ''))
        if not SHOP.fullmatch(shop):
            raise SyncError('invalid_response')
        result.append({'shop_id': shop, 'name': str(row.get('name') or '')[:200]})
    return result


def shop_currency(key, shop):
    data = _get(f'shops/{shop}', key).get('shop')
    currency = str((data or {}).get('currency') or '').upper()
    return currency if re.fullmatch(r'[A-Z]{3}', currency) else ''


def iter_orders(key, shop, start, end, max_pages=MAX_PAGES):
    """Every order of a shop updated in [start, end] (unix seconds), one page (100 orders) at a time, so a long first
    read never holds thousands of orders in memory (the history worker has 256 MB)."""
    if not SHOP.fullmatch(str(shop)):
        raise SyncError('invalid_response')
    page = 1
    while True:
        data = _get(f'shops/{shop}/orders', key, {'page_number': page, 'page_size': PAGE_SIZE, 'updateStatus': 'updated_at',
                                                  'startDateTime': int(start), 'endDateTime': int(end)})
        rows, pages = data.get('data'), data.get('total_pages')
        if not isinstance(rows, list) or type(pages) is not int or pages < 0:
            raise SyncError('invalid_response')
        if max_pages and pages > max_pages:
            # Known from the first page: say so at once instead of reading 200 pages first (a busy shop blocked the
            # worker 20 minutes per try on 01/12); the caller reads a smaller window.
            raise SyncError('page_limit')
        yield from (r for r in rows if isinstance(r, dict))
        if page >= pages or not rows:
            return
        if max_pages and page >= max_pages:
            raise SyncError('page_limit')
        page += 1


def orders(key, shop, start, end):
    """Every order of a shop updated in [start, end] (unix seconds), all pages."""
    return list(iter_orders(key, shop, start, end))
