"""Hot-read, server-owned Team policies. No page IDs or credentials here."""
import hashlib
import json
import os
from pathlib import Path

from .currencies import FOREIGN


def team_policy(team_uuid):
    root = os.getenv('WEBCAKE_TEAM_CONFIG_DIR', '')
    if not root:
        return None
    try:
        directory = Path(root)
        index = json.loads((directory / 'index.json').read_text(encoding='utf-8-sig'))
        name = index['teams'].get(str(team_uuid))
        if name is None:
            return None
        if not isinstance(name, str) or Path(name).name != name or not name.endswith('.json'):
            raise ValueError()
        raw = (directory / name).read_bytes()
        if len(raw) > 32000:
            raise ValueError()
        policy = json.loads(raw.decode('utf-8-sig'))
        if (policy.get('team_uuid') != str(team_uuid) or policy.get('profile') != 'books_php_v1'
                or type(policy.get('version')) is not int or policy['version'] < 1
                or policy.get('default_currency') not in FOREIGN
                or not isinstance(policy.get('product_aliases', {}), dict)
                or any(not isinstance(k, str) or not isinstance(v, str) or not k.strip() or not v.strip()
                       for k, v in policy.get('product_aliases', {}).items())):
            raise ValueError()
        policy['config_hash'] = hashlib.sha256(raw).hexdigest()
        return policy
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        # Keep receiving durably; never fall back to the former VND policy.
        return {'profile': 'unavailable', 'error': 'team_mapping_unavailable'}


def default_policy(team_uuid, currency='PHP'):
    """25/11 (user: "Sửa cả 4"): a Team with no price file on the server reads order choices the same
    generic way as EDU (no product aliases). An unsure read is held as team_mapping_unavailable and retried
    (webcake_webhook). ADR-0108: any non-VND currency of the page (MYR, THB…), not only PHP; the currency
    comes from the order itself, never from the Team."""
    currency = currency if currency in FOREIGN else 'PHP'
    raw = b'default-books-php-v1' if currency == 'PHP' else f'default-books-{currency.lower()}-v1'.encode()
    return {'team_uuid': str(team_uuid), 'version': 1, 'profile': 'books_php_v1', 'default_currency': currency,
            'product_aliases': {}, 'default': True, 'config_hash': hashlib.sha256(raw).hexdigest()}


def policy_or_default(team_uuid, currency=''):
    """ADR-0108: one pricing rule for every path that reads an order (webhook, history, sweep, reconcile)."""
    policy = team_policy(team_uuid)
    if policy is None and currency in FOREIGN:
        return default_policy(team_uuid, currency)
    return policy


def normalize_books(payload, policy):
    import re
    from .webcake_form_mapping import normalize, selected_fields, text
    # Reuse bounded selected-value parsing, never scan page text/contact fields.
    selected = selected_fields(payload)
    choices = [(path, value) for path, value in selected
               if re.match(r'^\s*Buy\s+(?:\d+\s+Books?\b|\d+\s*:|\d+\s*["“]|Combo\s*[:(]?\s*\d+\s+Books?\b|Combo\s*\d+\s*:|Combo\s*[:(])', value, re.I)]
    if not choices:
        # ADR-0098: new EDU forms word the choice freely ('Combo "…" = 1199 PHP + Free Shipping',
        # 'Buy COMBO 2 ( 1 BOOK: "…" + … = 1559 PHP, Free shipping'). Exactly one selected value
        # with a clear PHP price and shipping is the purchase; anything less certain stays held.
        from .webcake_form_mapping import parse_combo
        priced = []
        for path, value in selected:
            parsed = parse_combo(value)
            if parsed and not parsed['ambiguous'] and parsed['currency'] in FOREIGN and parsed['shipping'] is not None:
                priced.append((path, value))
        if len(priced) == 1:
            choices = priced
    # Also 'Buy 1 "SKETCHUP LIBRARY USB" = …' and 'Buy COMBO 2: 1 BOOK: "…" + … = 1499 PHP …' (EDU forms, 16/11).
    # Non-book EDU products ("Buy 1: … USB = 1299 PHP + 80 PHP Shipping") count as sales
    # when explicitly selected and priced (product owner, 14/11); unpriced choices stay held.
    clean = dict(payload)
    clean['fields'] = {'radio': {str(i): value for i, (_, value) in enumerate(choices)}}
    currencies = {text(payload.get('currency')).upper()} - {''}
    currencies |= {text(v).upper() for path,v in selected if path.endswith('.currency') and text(v)}
    for path, value in selected:
        if path.endswith('.currency'):
            clean['fields']['radio']['currency'] = value
    clean.pop('combo', None)
    aliases = policy.get('product_aliases', {})
    products = set()
    raw_product = text(payload.get('product'))
    if raw_product.casefold() in aliases:
        products.add(aliases[raw_product.casefold()])
    if len(choices) == 1:
        label = choices[0][1].split('=', 1)[0]
        titles = [quoted or angled for quoted, angled in re.findall(r'["“]([^"”]+)["”]|<([^<>]+)>', label)
                  if (quoted or angled).strip()]
        if not titles:
            # 'Buy 1 <A> 1 <B>' next to a priced 'Combo 2 Books = 1199 PHP …': the books are named
            # in the other selected value (ADR-0098). Only explicit <…>/"…" titles count.
            titles = [quoted or angled for path, value in selected if (path, value) != choices[0]
                      for quoted, angled in re.findall(r'["“]([^"”]+)["”]|<([^<>]+)>', value) if (quoted or angled).strip()]
        if not titles:
            # EDU food pages (28/11): the product is its own selected field next to the priced option.
            titles = [value for path, value in selected if path.endswith('.product_name') and value.strip()]
        if titles:
            products.add(' | '.join(sorted({aliases.get(t.strip().casefold(), t.strip().upper()) for t in titles})))
        elif choices[0][1].casefold() in aliases:
            products.add(aliases[choices[0][1].casefold()])
    product = next(iter(products)) if len(products) == 1 else ''
    result = normalize(clean, {**policy, 'profile': '',
        'product_aliases': {product.casefold(): product} if product else {},
        'structured_price_meaning': ''}, _books=True)
    result.update(version='webcake-books-php-v1', config_hash=policy.get('config_hash', ''), product=product)
    if len(currencies) > 1:
        result.update(reason='currency_conflict', amount=None, shipping=None)
        return result
    if len(choices) == 1:
        result['selected_field'] = choices[0][0]
    # A selected, priced book combo is sufficient for sales. Its label is
    # descriptive, not a claim that we know the individual book identities.
    if (not products and len(choices) == 1 and result['currency'] in FOREIGN
            and result['amount'] is not None and result['shipping'] is not None
            and result.get('price_source') == 'selected_combo'):
        product = re.sub(r'\s+', ' ', choices[0][1].split('=', 1)[0]).strip()
        result.update(product=product, product_unidentified=True,
                      recognition_rule='edu-priced-selection-v2')
    if not choices:
        result.update(reason='book_selection_missing', amount=None, shipping=None)
        # ADR-0085: a purchase choice CRM cannot read yet is held, never dropped as "no product".
        if any(text(v) for p, v in selected if p.rsplit('.', 1)[-1] in {'radio_input_1', 'choice', 'product'}) or payload.get('variations'):
            result['selection_unread'] = True
    elif result.get('reason') not in {'currency_conflict', 'unsupported_currency', 'currency_unverified'}:
        result['reason'] = 'missing_product_mapping' if not product else 'price_needs_confirmation' if result['amount'] is None else ''
    return result
