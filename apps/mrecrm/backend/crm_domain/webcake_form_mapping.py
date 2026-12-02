"""Versioned normalization of selected Webcake fields; never scrape a page.

No field ID implies a business meaning. Unknown products remain unresolved.
All amounts are strings in the persisted result and Decimal during arithmetic.
"""
import json
import re
from decimal import Decimal, InvalidOperation

VERSION = 'webcake-selected-v1'
PLACEHOLDERS = {'product', 'currency', 'combo', 'undefined', 'null', 'none'}


def text(value):
    return value.strip() if isinstance(value, str) and value.strip().casefold() not in PLACEHOLDERS else ''


def validate_fields(value):
    """Bound depth, leaves and bytes before storage; fields may contain PII."""
    if not isinstance(value, (dict, list)) or len(json.dumps(value, ensure_ascii=False).encode()) > 8000:
        raise ValueError('invalid_extended_fields')
    count = 0
    def visit(node, depth=0):
        nonlocal count
        count += 1
        if depth > 5 or count > 150:
            raise ValueError('invalid_extended_fields')
        if isinstance(node, dict):
            for k, v in node.items():
                if not isinstance(k, str) or len(k) > 100: raise ValueError('invalid_extended_fields')
                visit(v, depth+1)
        elif isinstance(node, list):
            for v in node: visit(v, depth+1)
        elif node is not None and (not isinstance(node, (str, int, float, bool)) or len(str(node)) > 1500):
            raise ValueError('invalid_extended_fields')
    visit(value)


def money(value):
    if value is None or value == '' or isinstance(value, bool): return None
    try:
        n = Decimal(str(value))
        return n if n.is_finite() and 0 <= n < Decimal('1e16') and n == n.quantize(Decimal('.01')) else None
    except (InvalidOperation, ValueError, TypeError): return None


# ADR-0108: every currency of currencies.UNITS (RM, MYR, ฿, THB, S$…), not only PHP/USD/VND.
_TOKEN = re.compile(r'(?<![\w.,])(?P<n>\d+(?:[.,]\d+)*)\s*(?P<u>k|nghìn|ngàn|vnd|vnđ|đồng|đ|php|pesos?|myr|ringgit|rm|thb|baht|sgd|s\$|idr|rp|eur|gbp|usd|₱|฿|€|£|\$)(?!\w)', re.I)


def token_amount(match):
    n, unit = match['n'], match['u'].casefold()
    if unit in {'k', 'nghìn', 'ngàn'}:
        if not re.fullmatch(r'\d+(?:[.,]\d{1,2})?', n): return None
        return money(Decimal(n.replace(',', '.')) * 1000)
    if re.fullmatch(r'\d{1,3}(?:[.,]\d{3})+', n): n = n.replace('.', '').replace(',', '')
    elif ',' in n: n = n.replace(',', '.')
    return money(n)


def parse_combo(value):
    s = text(value)
    # An amount alone or a size label is not a selected purchase.
    # 'Buy 1 PCS: 550 PHP + …' (EDU food pages, 28/11): a colon right before the amount stands for '='.
    colon = '=' not in s and re.search(r':\s*(?:[₱$฿]\s*)?\d', s)
    if not (re.search(r'(?:\bgiá\b|=)', s, re.I) or colon): return None
    # A book title may itself contain numbers/prices. Only parse the price tail.
    price_text = s.split('=', 1)[1] if '=' in s else s[colon.start() + 1:] if colon else s
    # "₱1,699" / "$12": read a leading currency symbol as the amount's unit.
    price_text = re.sub(r'(?<![A-Za-z])(S\$|RM|Rp|₱|฿|€|£|\$)\s*(\d+(?:[.,]\d+)*)(?![\d\w])', r'\2 \1', price_text)
    # A trailing payment method is not part of the price or shipping label.
    price_text = re.sub(r'\s*[•·|]\s*cash\s+on\s+delivery\.?\s*$', '', price_text, flags=re.I)
    # A selling note after the price is not a price: '(Only 325 PHP/PC)', '- BEST PRICE', '✅ (275PHP/BAG)'.
    price_text = re.split(r'\s*\(|\s+-\s+|\s*[✅✔🔥🎁💎🥉]', price_text, maxsplit=1)[0]
    tokens = list(_TOKEN.finditer(price_text))
    if not tokens: return None
    invalid = re.search(r'\b(?:từ|đến|hoặc|cũ|còn|giảm|was|now|or)\b|[-–]\s*\d', s, re.I)
    from .currencies import FOREIGN, unit_currency
    currency = {unit_currency(t['u']) for t in tokens}
    # A currency named anywhere in the choice (also outside the price tail) must agree with the price.
    if re.search(r'(?<![Ss])\$', s): currency.add('USD')
    for code in FOREIGN:
        if re.search(rf'\b{code}\b', s, re.I): currency.add(code)
    if '₱' in s: currency.add('PHP')
    if '฿' in s: currency.add('THB')
    # 'Free Ship COD', 'Free fee ship', 'Free shiping' (EDU food pages, 28/11).
    free = bool(re.search(r'miễn\s*(?:phí\s*)?ship|free\s*(?:fee\s*)?ship(?:p?ing)?\b|freeship', s, re.I))
    amounts = [token_amount(t) for t in tokens]
    # Only one merchandise amount, with an optional explicitly labelled ship ('Shipping Fee', 'fee ship').
    ship_label = r'\s*(?:phí\s*|fee\s*)?(?:ship|shipping)(?:\s*fee)?(?:\s+COD)?\s*[).]*\s*'
    ship_token = len(tokens) == 2 and bool(re.fullmatch(ship_label, price_text[tokens[1].end():], re.I))
    # '= 469 PHP + 80 Shipping COD': the ship amount carries no unit; it is in the price's currency.
    bare_ship = len(tokens) == 1 and re.fullmatch(r'\s*\+\s*(\d{1,4})' + ship_label, price_text[tokens[0].end():], re.I)
    ambiguous = bool(invalid or len(currency) != 1 or any(n is None for n in amounts)
        or len(tokens) > 2 or (len(tokens) == 2 and not ship_token)
        or (free and (ship_token or bare_ship or re.search(r'\d\s*(?:[a-z₱$]{1,3}\s*)?(?:fee\s*)?ship', price_text, re.I))))
    return {'combo':s, 'currency':next(iter(currency)) if len(currency)==1 else '',
        'amount':None if ambiguous else str(amounts[0]),
        'shipping':None if ambiguous else str(amounts[1]) if ship_token else bare_ship[1] if bare_ship else '0' if free else None,
        'ambiguous':ambiguous}


def selected_fields(payload):
    fields = payload.get('fields') or {}
    result = []
    # Verified provider groups contain selected values, not all form options.
    if isinstance(fields, dict):
        for group in ('radio', 'checkbox', 'select'):
            values = fields.get(group, {})
            if not isinstance(values, dict): continue
            for key, value in values.items():
                for item in value if isinstance(value, list) else [value]:
                    if isinstance(item, str): result.append((f'fields.{group}.{key}', item))
        for key, value in fields.items():
            if key in {'product','currency'} or key.startswith(('select_', 'radio_input_', 'checkbox_')):
                for item in value if isinstance(value, list) else [value]:
                    if isinstance(item, str): result.append((f'fields.{key}', item))
    if text(payload.get('combo')): result.append(('combo', payload['combo']))
    return result


def normalize(payload, policy, _books=False):
    if policy.get('profile') == 'books_php_v1' and not _books:
        from .webcake_team_mapping import normalize_books
        return normalize_books(payload, policy)
    result = {'version':VERSION, 'rule_version':policy.get('version', 1),
        'raw_amount':payload.get('total_price'), 'raw_shipping':payload.get('shipping_fee'),
        'amount':None, 'shipping':None, 'currency':'', 'product':'', 'combo':'',
        'selected_field':'', 'price_source':'unknown', 'warnings':[], 'attributes':[]}
    if policy.get('error'):
        return {**result, 'reason': policy['error']}
    candidates = []
    for path, value in selected_fields(payload):
        parsed = parse_combo(value)
        if parsed: candidates.append((path, parsed))
        else: result['attributes'].append({'field':path, 'value':value})
    currencies = {text(payload.get('currency')).upper()} - {''}
    currencies |= {text(value).upper() for path,value in selected_fields(payload) if path.endswith('.currency') and text(value)}
    if len(currencies)>1:
        result['reason']='currency_conflict';return result
    explicit = next(iter(currencies), '')
    combo_currency = candidates[0][1]['currency'] if len(candidates)==1 else ''
    result['currency'] = explicit or combo_currency or policy.get('default_currency','')
    if explicit and combo_currency and explicit != combo_currency:
        result['reason'] = 'currency_conflict'; return result
    from .currencies import FOREIGN
    if not (result['currency'] in FOREIGN if _books else result['currency'] == 'VND'):
        result['reason'] = 'unsupported_currency' if result['currency'] else 'currency_unverified'; return result
    # Only confirmed aliases (or a confirmed structured source field) identify
    # a product across pages. Generic nouns and page titles never become keys.
    raw_product = text(payload.get('product'))
    aliases = policy.get('product_aliases', {})
    identified = {aliases[v.casefold()] for v in [raw_product]+[text(v) for _,v in selected_fields(payload)] if v and v.casefold() in aliases}
    if len(identified)==1: result['product'] = identified.pop()
    elif len(identified)>1: result['warnings'].append('multiple_products_selected')
    if len(candidates) == 1:
        path, combo = candidates[0]
        result.update(selected_field=path, combo=combo['combo'])
        if not combo['ambiguous']:
            result.update(amount=combo['amount'], shipping=combo['shipping'], price_source='selected_combo')
        else: result['warnings'].append('ambiguous_combo_price')
    elif len(candidates)>1: result['warnings'].append('multiple_combos_selected')
    else:
        amount, ship = money(payload.get('total_price')), money(payload.get('shipping_fee'))
        meaning = policy.get('structured_price_meaning')
        if amount is not None and (meaning == 'merchandise' or (meaning == 'zero_shipping_only' and ship == 0)):
            result.update(amount=str(amount), shipping=str(ship) if ship is not None else None, price_source='structured')
        elif amount is not None and meaning == 'includes_shipping' and ship is not None and amount >= ship:
            result.update(amount=str(amount-ship), shipping=str(ship), price_source='structured')
    if result['price_source'] == 'selected_combo':
        raw, ship = money(payload.get('total_price')), money(payload.get('shipping_fee'))
        meaning = policy.get('structured_price_meaning')
        if raw is not None:
            comparable = raw if meaning == 'merchandise' or (meaning == 'zero_shipping_only' and ship == 0) else raw-ship if meaning == 'includes_shipping' and ship is not None and raw >= ship else None
            result['raw_difference'] = str(Decimal(result['amount'])-raw)
            result['difference'] = str(Decimal(result['amount'])-comparable) if comparable is not None else None
            if raw != Decimal(result['amount']): result['warnings'].append('source_price_difference')
        if ship is not None and result['shipping'] is not None and ship != Decimal(result['shipping']):
            result['warnings'].append('source_shipping_difference')
    result['reason'] = 'missing_product_mapping' if not result['product'] else 'price_needs_confirmation' if result['amount'] is None else ''
    return result
