"""ADR-0111: a Pancake POS order becomes the LadiPage delivery it came from, then follows ADR-0109 unchanged.

What a POS landing order looks like (one real order read on 28/11/2026): the form lands in the internal note as
`field: value` lines (address, the priced choice, the Ads code, `link` with utm/fbclid), the POS amount is 0 while
the order is still "Đơn Landing", and Webcake orders carry Webcake form names (radio_input_N…). So:
- every note line is read, no field name is hard-coded; the Leader maps Ads code / product / link names;
- the price is read from the priced choice in the note (revenue counts when the order is created, OD-36);
- Webcake orders are left out (they already reach CRM by Webcake);
- the order number is fixed per (shop, POS system_id), so a re-read or an edited order is never a second order.

Real EDU orders read on dev 28/11 differ from that sample: the page link is the order's own `link`, the note has
no Ads code nor price, the Ads code starts `utm_source` (LINHTX - …, THAOPV-VIT-…), the products are the order
items and the amount is the COD amount (`money_to_collect`, items at 0). So when the note has none of them:
- Ads code = first word of utm_source (or utm_campaign when it is one word), A–Z/0–9 only; the receiving rules
  still decide whether that code is a person of the Team;
- product = the item names; price = the COD amount in the order currency.
"""
import re
from datetime import datetime, timezone as dt_timezone
from decimal import Decimal
from types import SimpleNamespace

from . import ladipage

LINE = re.compile(r'^\s*([^:\n]{1,60}?)\s*:\s?(.*)$')
WEBCAKE_FIELD = re.compile(r'^(radio|text|select|checkbox|number|textarea)_input_\d+$', re.I)
MAP_TARGETS = ('ads', 'product', 'link')
MAX_FIELDS = 60
CODE = re.compile(r'^[A-ZĐ][A-ZĐ0-9]{2,15}$')  # Đ: Vietnamese codes such as ĐAIGG


def utm_code(link):
    """Ads code written at the start of utm_source (or as the whole utm_campaign); else the nickname the ad put there
    (ADR-0127). '' when the link names nobody."""
    from urllib.parse import parse_qs, urlsplit
    query = parse_qs(urlsplit(str(link or '')).query)
    source = (query.get('utm_source') or [''])[0].strip()
    first = re.split(r'[\s\-_|/]+', source, maxsplit=1)[0].upper() if source else ''
    if CODE.fullmatch(first):
        return first
    campaign = (query.get('utm_campaign') or [''])[0].strip().upper()
    if CODE.fullmatch(campaign):
        return campaign
    return nickname(source)


NICKNAME = re.compile(r'[^\W_][^\W_]{1,29}')


def nickname(source):
    """ADR-0127 (user 03/12/2026: "theo cả bảng biệt danh"): Thai and Malaysia ads write a nickname, not the Ads code,
    at the start of utm_source ('187👘77', '🌀may', '4Dtu01', 'H1', '2113'). Its first word (emoji and signs dropped) is
    read as the order's code: the order counts for the Team under "Nhân sự mới · 187" (ADR-0122) until the Leader
    picks who the nickname is (the same picker), which moves those orders to that person. '' for one letter or none."""
    words = re.findall(r'[^\W_]+', str(source or ''))
    first = words[0].upper() if words else ''
    return first if NICKNAME.fullmatch(first) else ''


NOT_A_CODE = frozenset({'ADS', 'LAN', 'THAI', 'MKT', 'TEST', 'SALE', 'PAGE', 'SHOP', 'TEAM', 'LEADER', 'ADMIN', 'FFM'})


def marketer_code(order):
    """ADR-0130 (user 03/12/2026: "Làm đi", "không xóa setting hiện tại, coi như là thêm 1 lớp filter"): the Thai Sheet
    gives each order to the POS order's marketer (the Ads person POS assigned), not to the link. Their POS names carry
    the Ads code ('Nguyễn Tất Đạt TATDAT ADS GG THÁI LAN', 'BHANH -  FB ADS THÁI LAN'): the one upper-case word of
    letters/digits that is not ADS/LAN… is the order's code. '' when there is none or two ('Hưng Minh', 'Adam Stepien'):
    then the link rule decides, as before."""
    marketer = order.get('marketer')
    name = marketer.get('name') if isinstance(marketer, dict) else None
    words = {w for w in re.split(r'[\s\-_|/(),.:;]+', str(name or '')) if CODE.fullmatch(w) and w not in NOT_A_CODE}
    return next(iter(words)) if len(words) == 1 else ''


CAMPAIGN_DAYS = 62  # campaigns read in the last two months name the orders of this month
CAMPAIGN_TTL = 600
_campaigns = {}


def team_campaigns(team):
    """ADR-0133: {('google'|'facebook', campaign_id): code} for the campaigns CRM read for this Team's own Ads
    accounts. The code is how the campaign name starts ('VIETANH - …' -> 'VIETANH'), the rule Google and Facebook
    cost already follow. Kept ten minutes per Team: one POS read is hundreds of orders."""
    import time
    from datetime import timedelta
    from django.utils import timezone
    from .google_cost import unknown_code
    from .models import CampaignDay, GoogleAdsCampaignDay
    team = str(team or '')
    hit = _campaigns.get(team)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    since = timezone.localdate() - timedelta(days=CAMPAIGN_DAYS)
    found = {}
    rows = [('google', r) for r in GoogleAdsCampaignDay.objects.filter(account__connection__team_uuid=team, date__gte=since)
            .order_by('date').values_list('campaign_id', 'name')]
    rows += [('facebook', r) for r in CampaignDay.objects.filter(reset__account__connection__team_uuid=team, date__gte=since)
             .order_by('date').values_list('campaign_id', 'name')]
    for platform, (campaign_id, name) in rows:  # newest name last: a renamed campaign follows its new name
        code = unknown_code(name).upper()
        if CODE.fullmatch(code) and code not in NOT_A_CODE:
            found[(platform, str(campaign_id))] = code
        else:
            found.pop((platform, str(campaign_id)), None)
    _campaigns[team] = (time.monotonic() + CAMPAIGN_TTL, found)
    return found


def campaign_code(team, link):
    """ADR-0133 (user 04/12/2026: "Duyệt, cả đơn đã tính"): the Ads code of the campaign the order's link came from,
    when that campaign is one of the Team's own Google (gad_campaignid) or Facebook (campaign id in utm_campaign,
    campaign_id, utm_id; or the ad in utm_content, through the ad cache) campaigns. '' when the link names no such
    campaign, two campaigns, or the Team is not known: then the marketer and link rules decide as before."""
    if not team:
        return ''
    from urllib.parse import parse_qs, urlsplit
    try:
        query = parse_qs(urlsplit(str(link or '')).query, max_num_fields=100)
    except ValueError:
        return ''
    digits = lambda keys: {v.strip() for k in keys for v in query.get(k, []) if re.fullmatch(r'\d{1,40}', v.strip())}
    campaigns = team_campaigns(team)
    codes = {campaigns.get(('google', c)) for c in digits(('gad_campaignid',))}
    facebook = digits(('campaign_id', 'utm_id', 'utm_campaign'))
    if not facebook:
        from .models import WebcakeAdsIdentity
        for ad in digits(('ad_id', 'utm_content')):
            cached = WebcakeAdsIdentity.objects.filter(pk='ad:' + ad).values_list('evidence', flat=True).first() or {}
            if isinstance(cached.get('campaign_id'), str):
                facebook.add(cached['campaign_id'])
    codes |= {campaigns.get(('facebook', c)) for c in facebook}
    codes.discard(None)
    return codes.pop() if len(codes) == 1 else ''


def item_names(order):
    names = []
    for item in order.get('items') or []:
        if isinstance(item, dict):
            name = (item.get('variation_info') or {}).get('name') or item.get('name')
            if name and str(name).strip():
                names.append(str(name).strip()[:120])
    return names


# 03/12/2026 (user: "Sửa và tính lại"): Pancake POS gives the money of THB and MYR shops in 1/100. Checked order by
# order against the Thai and Malaysia accounting Sheets: ฿1099 came as 109900, ฿470 as 47000, RM55 as 5500. PHP shops
# (Trend) give whole pesos (₱660 as 660). Another currency is read as it comes until a Sheet shows otherwise.
MINOR_UNITS = {'THB': 100, 'MYR': 100}


def whole_units(value, currency):
    """The POS amount in whole units of the order currency. PHP and unknown currencies are returned unchanged, so the
    priced text of an order already counted stays byte for byte the same on a re-read."""
    scale = MINOR_UNITS.get(currency)
    if value is None or not scale:
        return value
    result = Decimal(str(value)) / scale
    return result.to_integral() if result == result.to_integral() else result.normalize()


def order_amount(order):
    for key in ('money_to_collect', 'total_price_after_sub_discount', 'cod'):
        value = order.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
            return value
    return None


def note_text(order):
    note = order.get('note')
    if isinstance(note, str):
        return note
    return ''


def note_fields(text):
    """Every `field: value` line of a POS note, in order. A line that is not `field:` continues the previous value
    (POS wraps long links). A trailing comma (POS joins fields with ',') is dropped."""
    fields, last = {}, None
    for raw in str(text or '').replace('\r', '').split('\n'):
        line = raw.strip()
        if not line:
            continue
        match = LINE.match(line)
        if match and not match.group(2).startswith('//'):  # 'https://…' is a value, not a field
            last = match.group(1).strip()
            if len(fields) >= MAX_FIELDS and last not in fields:
                last = None
                continue
            fields[last] = match.group(2).strip()
        elif last:
            fields[last] = fields[last] + line
    return {k: v[:-1].rstrip() if v.endswith(',') else v for k, v in fields.items()}


def takes_webcake(team):
    """ADR-0138 (user 04/12/2026, "CRM đọc từ POS"): a Team that turned off "only LadiPage" (no Webcake webhook, e.g.
    Malaysia) also counts the orders Webcake made in POS. Every other Team leaves them to the Webcake webhook."""
    from .models import PosConnection
    return bool(team) and PosConnection.objects.filter(team_uuid=team, only_ladipage=False).exists()


def is_webcake(order, fields):
    source = ' '.join(str(order.get(k) or '') for k in ('order_sources_name', 'order_sources', 'account_name')).lower()
    return 'webcake' in source or any(WEBCAKE_FIELD.match(k) for k in fields)


def created_at(order):
    """POS times are UTC ISO without a zone (Open API introduction)."""
    text = str(order.get('inserted_at') or '').strip()
    try:
        moment = datetime.fromisoformat(text.replace('Z', '+00:00'))
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=dt_timezone.utc)
    return moment


def to_delivery(order, shop_id, field_map=None, team=None):
    """(LadiPage-shaped delivery dict, None) or (None, reason). Nothing is sent anywhere."""
    system_id = str(order.get('system_id') or order.get('id') or '')
    if not re.fullmatch(r'\d{1,30}', system_id):
        return None, 'pos_invalid_order'
    fields = note_fields(note_text(order))
    webcake = is_webcake(order, fields)
    if webcake:
        if not takes_webcake(team):
            return None, 'pos_webcake_order'
        # ADR-0138: the bare Webcake form fields (radio_input_N) are not a price nor an Ads code; the COD amount prices it.
        fields = {k: v for k, v in fields.items() if not WEBCAKE_FIELD.match(k)}
    for target, source in (field_map or {}).items():
        if target in MAP_TARGETS and source in fields and fields.get(source) not in (None, ''):
            fields[target] = fields[source]
    link = fields.get('link') or order.get('link')
    if 'ads' not in fields:  # a form Ads field left empty stays empty (not revenue); none at all: the POS marketer
        # the Team's own campaign in the link (ADR-0133), else the POS marketer (ADR-0130), else the link
        code = campaign_code(team, link) or marketer_code(order) or utm_code(link)
        if code:
            fields['ads'] = code
    names = item_names(order)
    if not fields.get('product') and names:
        fields['product'] = names[0]
    # ADR-0138: a Webcake note carries the page link, whose query ("?fbclid=12…") is not a priced choice. LadiPage
    # orders keep the old rule so an order already counted reads back byte for byte the same.
    priced = any(isinstance(v, str) and re.search(r'=\s*\d', v) for k, v in fields.items()
                 if not (webcake and (k.lower() == 'link' or '://' in v)))
    currency = str(order.get('order_currency') or '').upper()
    amount = whole_units(order_amount(order), currency)
    if not priced and amount and re.fullmatch(r'[A-Z]{3}', currency):
        # Worded like the EDU priced choices ('Buy 2 "A" "B" = 1299 PHP + Free Shipping') so every Team price rule
        # (books_php_v1 included) reads it. The COD amount is what the customer pays: nothing is added for shipping.
        quantity = order.get('total_quantity') if isinstance(order.get('total_quantity'), int) and order['total_quantity'] > 0 else max(len(names), 1)
        titles = ' '.join('"' + n.replace('"', "'") + '"' for n in names) or '"POS"'
        fields['goi'] = f'Buy {quantity} {titles} = {amount:g} {currency} + Free Shipping'
    moment = created_at(order)
    if not link:
        return None, 'pos_missing_link'
    if moment is None:
        return None, 'pos_invalid_order'
    data = {k: v for k, v in fields.items() if k.lower() not in {'link', 'message_time', 'ladi_form_id'}}
    data.update({'link': str(link).strip(), 'message_time': moment.isoformat(), 'ladi_form_id': f'pos-{shop_id}'})
    phone = order.get('bill_phone_number') or (order.get('shipping_address') or {}).get('phone_number')
    name = order.get('bill_full_name') or (order.get('shipping_address') or {}).get('full_name')
    if phone:
        data['phone'] = str(phone)
    if name:
        data['name'] = str(name)
    return data, None


# ADR-0134 (user 04/12/2026): POS status 6 is "Đã hủy". Only CRM's own POS reader may send this status (webcake_webhook).
CANCELED = 'pos_canceled'
CANCELED_STATUS = 6


def to_payload(order, shop_id, field_map=None, team=None):
    """(Webcake-shaped payload ready for the receiving path, None) or (None, reason)."""
    data, reason = to_delivery(order, shop_id, field_map, team)
    if reason:
        return None, reason
    payload, error = ladipage.to_webcake(data)
    if error:
        return None, error
    payload['display_id'] = ladipage.order_number('pos', str(shop_id), str(order.get('system_id') or order.get('id')), '')
    if type(order.get('status')) is int and order['status'] == CANCELED_STATUS:
        payload['status'] = CANCELED
    return payload, None


def masked(phone):
    digits = re.sub(r'\D', '', str(phone or ''))
    return (digits[:4] + '•••' + digits[-3:]) if len(digits) >= 7 else ''


def preview_row(order, shop_id, field_map=None, team=None):
    """What the Leader checks before revenue counts. Never the customer name; the phone is masked."""
    payload, reason = to_payload(order, shop_id, field_map, team)
    row = {'shop_id': str(shop_id), 'order': str(order.get('id') or ''), 'time': (created_at(order) or '') and created_at(order).isoformat(),
           'reason': reason or ''}
    if payload is None:
        return row
    from .webcake_attribution import ads_code
    from .webcake_form_mapping import parse_combo, selected_fields
    code, _ = ads_code(payload)
    priced = None
    for _, value in selected_fields(payload):
        parsed = parse_combo(value) if isinstance(value, str) and '=' in value else None
        if parsed and parsed.get('amount') is not None:
            priced = parsed
            break
    key, _ = ladipage.page_key(payload.get('location'))
    try:  # the Facebook ad/campaign in the link: the reviewer is shown the person it points to (ADR-0098)
        from .webcake_order_attribution import ids
        ad_ref = bool(ids(payload))
    except Exception:
        ad_ref = False
    row.update({'page': key or '', 'ads': code or '', 'ad_ref': ad_ref, 'product': (priced or {}).get('combo') or payload.get('product') or '',
                'amount': str(priced['amount']) if priced else '', 'currency': (priced or {}).get('currency') or payload.get('currency') or '',
                'phone': masked(payload.get('phone_number'))})
    return row


def team_config(team):
    """The Team key's receiving configuration, exactly what the receiving URL builds for a LadiPage delivery."""
    from .models import WebcakeEmployeeConnection
    from .webcake_configuration_state import require_active
    from .webcake_test import config
    c = config()
    if not (c.get('report_webhook', {}).get('enabled') and c.get('dynamic_webhook_connections') is True):
        return None
    # The Team key is either the shared Team transport (pilot) or the Team's own connection without a person.
    pilots = [p for p in c.get('shared_ads_pilots', []) if p.get('enabled') is True and str(p.get('team_uuid')) == str(team)]
    if len(pilots) == 1:
        anchor = WebcakeEmployeeConnection.objects.filter(pk=pilots[0].get('anchor_connection')).first()
        if anchor:
            require_active(anchor, 'team')
            return {**c, '_shared_ads_pilot': pilots[0]}
    connection = WebcakeEmployeeConnection.objects.filter(team_uuid=team, employee_uuid__isnull=True, enabled=True).first()
    if not connection:
        return None
    require_active(connection, 'team')
    return {**c, '_connection_id': str(connection.pk)}


def team_start(config):
    """The moment the Team's CRM report starts (its receiving key's binding). Earlier days are the accounting Sheet's
    (Team -> Webcake cutover), so a POS read-back never adds orders before it."""
    from datetime import date, datetime, time
    from django.utils.dateparse import parse_datetime
    from .models import WebcakeEmployeeConnection
    from .webcake_test import ZONE
    pilot = config.get('_shared_ads_pilot')
    if pilot:  # the shared Team key: each person's report starts on the pilot's day (webcake_shared_ads)
        try:
            return datetime.combine(date.fromisoformat(str(pilot.get('new_employee_report_from'))), time.min, ZONE)
        except ValueError:
            return None
    connection = WebcakeEmployeeConnection.objects.filter(pk=config.get('_connection_id')).first() if config.get('_connection_id') else None
    start = ((connection.policy or {}).get('report_binding') or {}).get('new_orders_from') if connection else None
    return parse_datetime(start) if start else None


def ingest(config, payload, shop_id):
    """Write the order through the same path as a LadiPage delivery (pages, Ads code, repeats, blacklist, price)."""
    from .webcake_webhook import receive
    # pos_source: the newest POS version of an order not counted yet replaces the older one (02/12/2026).
    request = SimpleNamespace(headers={'X-Request-ID': f'pos-{shop_id}'[:64]}, data=payload, pos_source=True)
    return receive(request, config, payload)


def requeue_conflicts(actor=None):
    """One-off (02/12/2026): POS orders held at content_conflict before the fix take their newest POS version and are
    checked again. Orders with counted money or a reviewer's decision are left alone. Returns how many."""
    from django.db import transaction
    from django.utils import timezone
    from .models import Audit, WebcakeDeliveryEvidence, WebcakeWebhookInbox
    from .webcake_webhook import digest
    done = 0
    rows = WebcakeWebhookInbox.objects.filter(reason='content_conflict', last_trace_id__startswith='pos-').exclude(state='accepted')
    for pk in rows.values_list('pk', flat=True):
        with transaction.atomic():
            row = WebcakeWebhookInbox.objects.select_for_update().get(pk=pk)
            if row.state == 'accepted' or row.review_decision or row.reason != 'content_conflict':
                continue
            newest = WebcakeDeliveryEvidence.objects.filter(receipt=row).order_by('-received_at', '-pk').first()
            if newest is None:
                continue
            before = {'payload_hash': row.payload_hash, 'state': row.state, 'reason': row.reason}
            row.payload, row.payload_hash = newest.payload, digest(newest.payload)
            row.state, row.reason, row.next_attempt_at = 'pending', 'received', timezone.now()
            row.save(update_fields=['payload', 'payload_hash', 'state', 'reason', 'next_attempt_at'])
            Audit.objects.create(actor_uuid=actor or row.employee_uuid or row.team_uuid, action='webcake_webhook.pos_requeued',
                                 kind='webcake', object_uuid=row.pk, before=before, after={'payload_hash': row.payload_hash})
            done += 1
    return done
