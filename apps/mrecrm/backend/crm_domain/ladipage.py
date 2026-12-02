"""ADR-0109 (user 26/11: Teams use both Webcake and LadiPage): a LadiPage form delivery becomes a Webcake-shaped
order on the SAME receiving URL and the SAME Team key, then follows every Webcake rule (Ads code, repeats,
blacklist, price, rate). Nothing in the gateway, buffer or Caddy changes.

LadiPage "Lưu data về API" (help.ladipage.vn/luu-data-ve-api) POSTs the form fields under the names the Leader
maps, plus system fields: link, message_time, ladi_form_id, IP, utm_*, variant_url, fbc, fbq, user-agent,
event_id, is_verified, otp_code, status_send. It has no order number and no page id, so:
- order number: a stable 19-digit number from (ladi_form_id, page, phone, message_time). A resend of the same
  submission gets the same number (no double count). 19 digits keep it outside Webcake's number-gap check,
  which reads 1-18 digit numbers only (webcake_rejections.order_gaps);
- page: a stable UUID from the page's host + path (query and fragment dropped, so UTM links are one page);
- order time: message_time, else the time CRM received it.
Customer facts (name, phone, address, note, IP, tracking) are never read as an Ads code.
"""
import hashlib
import re
import uuid
from datetime import datetime, timedelta
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from django.utils import timezone

SOURCE = 'ladipage'
LOCAL = ZoneInfo('Asia/Ho_Chi_Minh')
SYSTEM = {'link', 'message_time', 'ladi_form_id', 'ip', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term',
          'utm_content', 'variant_url', 'fbc', 'fbq', 'fbp', 'user-agent', 'user_agent', 'event_id', 'is_verified',
          'otp_code', 'status_send', 'form_config_id', 'url_page'}
NAME_KEYS = ('full_name', 'name', 'ho_ten', 'hoten', 'fullname')
PHONE_KEYS = ('phone_number', 'phone', 'so_dien_thoai', 'sdt', 'mobile')
CUSTOMER = {'email', 'address', 'dia_chi', 'note', 'ghi_chu', 'message', 'province', 'district', 'ward', 'city',
            'country', 'zip'} | set(NAME_KEYS) | set(PHONE_KEYS)
PASSTHROUGH = {'currency': 'currency', 'total_price': 'total_price', 'total': 'total_price',
               'shipping_fee': 'shipping_fee', 'page_name': 'page_name', 'product': 'product'}
FORMATS = ('%Y-%m-%d %H:%M:%S', '%Y-%m-%dT%H:%M:%S', '%d/%m/%Y %H:%M:%S', '%d/%m/%Y %H:%M', '%d-%m-%Y %H:%M:%S',
           '%Y/%m/%d %H:%M:%S', '%H:%M:%S %d/%m/%Y', '%H:%M %d/%m/%Y')


def is_ladipage(data):
    """A LadiPage delivery: LadiPage's own system fields and no Webcake order number."""
    if not isinstance(data, dict) or data.get('display_id') not in (None, ''):
        return False
    keys = {str(k).lower() for k in data}
    return 'ladi_form_id' in keys or ('link' in keys and 'message_time' in keys)


def flat(data):
    """form-urlencoded (QueryDict) or JSON -> plain dict of str/number; lists become 'a, b'."""
    if hasattr(data, 'lists'):
        data = {k: (v[0] if len(v) == 1 else v) for k, v in data.lists()}
    result = {}
    for key, value in dict(data).items():
        if isinstance(value, (list, tuple)):
            value = ', '.join(str(v) for v in value if v not in (None, ''))
        elif isinstance(value, dict):
            continue  # LadiPage sends flat fields; a nested object is not a form field
        result[str(key)] = value
    return result


def page_key(link):
    parts = urlsplit(str(link or '').strip())
    if parts.scheme not in {'http', 'https'} or not parts.netloc:
        return None, None
    host = parts.netloc.lower().split('@')[-1]
    path = re.sub(r'/+', '/', parts.path or '/').rstrip('/') or '/'
    return f'{host}{path}', f'https://{host}{path}'


def order_time(value, received=None):
    received = received or timezone.now()
    text = str(value or '').strip()
    if not text:
        return received, False
    if re.fullmatch(r'\d{10}(\d{3})?', text):
        seconds = int(text) / (1000 if len(text) == 13 else 1)
        return datetime.fromtimestamp(seconds, tz=LOCAL), True
    try:
        parsed = datetime.fromisoformat(text.replace('Z', '+00:00'))
    except ValueError:
        parsed = None
        for fmt in FORMATS:
            try:
                parsed = datetime.strptime(text, fmt)
                break
            except ValueError:
                continue
    if parsed is None:
        return received, False
    if timezone.is_naive(parsed):
        parsed = parsed.replace(tzinfo=LOCAL)  # LadiPage shows Vietnam time
    # A clock far in the future is not trusted (the webhook rejects > 5 minutes ahead).
    if parsed > received + timedelta(minutes=5):
        return received, False
    return parsed, True


def order_number(form_id, key, phone, moment_text):
    digits = re.sub(r'\D', '', str(phone or ''))
    raw = f'{form_id}|{key}|{digits}|{moment_text}'
    value = int(hashlib.sha256(raw.encode()).hexdigest()[:15], 16) % 10 ** 18
    return '9' + str(value).zfill(18)  # 19 digits: never a Webcake number


def guess_currency(values):
    """The one currency the priced choices name (RM59, 599 PHP…); '' when none or several."""
    from .webcake_form_mapping import parse_combo
    found = set()
    for value in values:
        if isinstance(value, str) and '=' in value:
            parsed = parse_combo(value)
            if parsed and parsed.get('currency'):
                found.add(parsed['currency'])
    return found.pop() if len(found) == 1 else ''


def to_webcake(data, received=None):
    """LadiPage delivery -> (Webcake-shaped payload, None) or (None, error code)."""
    data = flat(data)
    lower = {k.lower(): k for k in data}
    get = lambda *names: next((data[lower[n]] for n in names if n in lower and data[lower[n]] not in (None, '')), None)
    key, location = page_key(get('link', 'url_page'))
    if not key:
        return None, 'ladipage_missing_link'
    full_link = str(get('link', 'url_page')).strip()
    if not full_link.startswith('https://'):
        full_link = location + ('?' + urlsplit(full_link).query if urlsplit(full_link).query else '')
    raw_time = get('message_time')
    moment, _ = order_time(raw_time, received)
    phone = get(*PHONE_KEYS)
    stamp = str(raw_time) if raw_time is not None else (received or timezone.now()).strftime('%Y-%m-%dT%H:%M')
    fields = {}
    for original, value in data.items():
        name = original.lower()
        if name in SYSTEM or name in CUSTOMER or name in PASSTHROUGH:
            continue
        if isinstance(value, (str, int, float)) and not isinstance(value, bool):
            fields[original[:100]] = str(value)[:1500]
    payload = {
        'display_id': order_number(get('ladi_form_id') or '', key, phone, stamp),
        'inserted_at': moment.isoformat(),
        'location': full_link,
        'page_id': str(uuid.uuid5(uuid.NAMESPACE_URL, 'ladipage:' + key)),
        'page_name': str(get('page_name') or key)[:200],
        'full_name': get(*NAME_KEYS),
        'phone_number': phone,
        'status': 0,
        'fields': {'radio': fields},
        'source_platform': SOURCE,
    }
    for name, target in PASSTHROUGH.items():
        if name in lower and target not in ('page_name',) and data[lower[name]] not in (None, ''):
            payload[target] = data[lower[name]]
    if payload.get('currency') in (None, ''):
        payload['currency'] = guess_currency(fields.values())
    if not payload['currency']:
        payload.pop('currency')
    return payload, None


def shape(data):
    """Field NAMES of a delivery (never values): kept for the first deliveries of a page to check LadiPage's format."""
    return sorted(str(k)[:60] for k in flat(data))[:80]
