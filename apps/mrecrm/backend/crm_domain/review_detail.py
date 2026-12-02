"""26/11/2026 (user: "làm thật theo mockup"): the short facts shown when a review row is opened.

Read-only helpers over data the CRM already keeps: the Webcake order code, customer, what the form said, page,
Ads code and click id. Nothing here changes an order or decides revenue.
"""
from urllib.parse import parse_qs, urlsplit

ADS_KEYS = {'radio_input_3', 'ads', 'marketer'}
CHOICE_KEYS = ('product_name', 'order_option')


def masked(phone):
    """0917716313 -> 0917•••313; short or empty numbers stay as they are."""
    digits = str(phone or '').strip()
    return digits if len(digits) < 8 else f'{digits[:4]}•••{digits[-3:]}'


def click_id(location):
    """The ad click id of the landing link (fbclid / gclid), shortened; '' without one."""
    try:
        query = parse_qs(urlsplit(str(location or '')).query)
    except ValueError:
        return ''
    for key in ('fbclid', 'gclid', 'gbraid', 'wbraid'):
        value = (query.get(key) or [''])[0]
        if value:
            return f'{key} {value[:6]}…{value[-3:]}' if len(value) > 12 else f'{key} {value}'
    return ''


def landing_link(location):
    """User 01/12/2026: the page the customer ordered on, as in "Đã ghi nhận" (marketing.landing_url). Only http(s)."""
    link = str(location or '').strip()
    try:
        parts = urlsplit(link)
    except ValueError:
        return ''
    return link[:2000] if parts.scheme in ('http', 'https') and parts.netloc else ''


def form_choice(payload):
    """What the customer picked on the form (product / package options), as written; '' when nothing."""
    fields = payload.get('fields') if isinstance(payload, dict) else None
    if not isinstance(fields, dict):
        return ''
    radio = fields.get('radio')
    containers = ([radio] if isinstance(radio, dict) else []) + [fields]
    picked = []
    for container in containers:
        keys = [k for k in CHOICE_KEYS if k in container] + sorted(
            k for k in container if str(k).startswith('radio_input_') and k not in ADS_KEYS)
        for key in keys:
            value = container.get(key)
            if isinstance(value, str) and value.strip() and value.strip() not in picked:
                picked.append(value.strip())
    return ' / '.join(picked)[:300]


def employee_codes(ctx):
    people = list(ctx.get('performance_employees', ctx.get('employees', []))) + list(ctx.get('former_employees', []))
    return {str(e.get('uuid')): e.get('code', '') for e in people if e.get('uuid')}


def money(row):
    """(amount, currency) the CRM read for the order: its normalized price, else the raw form total."""
    normalized = row.normalized if isinstance(row.normalized, dict) else {}
    if normalized.get('amount') not in (None, ''):
        return str(normalized['amount']), normalized.get('currency') or ''
    total = (row.payload or {}).get('total_price')
    return (str(total) if total not in (None, '') else None), (row.payload or {}).get('currency') or ''


def brief(row, codes, full_phone=False):
    """One order in a line: code, time, page, Ads, phone, product, money."""
    from .webcake_customer import customer_data
    from .webcake_attribution import ads_code
    payload = row.payload or {}
    customer = customer_data(payload)
    amount, currency = money(row)
    form_code, _ = ads_code(payload)
    return {'display_id': row.display_id, 'ordered_at': payload.get('inserted_at') or '',
            # The form's Ads code first (what Ads staff see on Webcake), the ERP code only without one.
            'page_name': payload.get('page_name') or '', 'ads_code': form_code or codes.get(str(row.employee_uuid), ''),
            'name': customer['full_name'], 'phone': customer['phone_number'] if full_phone else masked(customer['phone_number']),
            'product': row.product or (row.normalized or {}).get('combo') or form_choice(payload),
            'amount': amount, 'currency': currency, 'state': row.state}


def receipt_facts(row, codes):
    """Extra facts of an order waiting for review (the row already carries customer and address)."""
    from .webcake_attribution import ads_code
    payload = row.payload or {}
    form_code, _ = ads_code(payload)
    return {'page_name': payload.get('page_name') or '', 'ads_code': form_code or codes.get(str(row.employee_uuid), ''),
            'click': click_id(payload.get('location')), 'choice': form_choice(payload),
            'link': landing_link(payload.get('location'))}


def kept_order(row, codes):
    """For an order dropped as a repeat: the order of the same group that was kept (counted), if any."""
    from .models import WebcakeWebhookInbox
    if not row.duplicate_group or row.state != 'excluded' or 'duplicate' not in row.reason:
        return None
    kept = (WebcakeWebhookInbox.objects.filter(duplicate_group=row.duplicate_group, state='accepted')
            .exclude(pk=row.pk).order_by('received_at', 'pk').first())
    return brief(kept, codes, full_phone=True) if kept else None


def gap_neighbors(gaps, organizations, team, codes):
    """Each skipped number gets the Team's received orders just before and just after it (masked phone)."""
    from .models import WebcakeWebhookInbox
    if not gaps:
        return
    numbers = sorted(int(g['display_id']) for g in gaps)
    lo, hi = numbers[0], numbers[-1]
    window = [str(n) for n in range(lo - 50, hi + 51)] if hi - lo <= 5000 else []
    rows = WebcakeWebhookInbox.objects.filter(organization_id__in=organizations, team_uuid=team, display_id__in=window)
    best = {}
    for r in rows:
        n = int(r.display_id)
        if n not in best or r.state == 'accepted':
            best[n] = r
    seen = sorted(best)
    import bisect
    for g in gaps:
        n = int(g['display_id'])
        i = bisect.bisect_left(seen, n)
        g['before'] = brief(best[seen[i - 1]], codes) if i > 0 else None
        j = bisect.bisect_right(seen, n)
        g['after'] = brief(best[seen[j]], codes) if j < len(seen) else None
