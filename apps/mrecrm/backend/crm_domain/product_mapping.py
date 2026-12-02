"""Team-scoped reporting references; never modifies sales, deduplication or money."""
import re
import unicodedata

VERSION = 'product-reference-v4'
UNKNOWN = 'Chưa xác định sản phẩm'
PLACEHOLDERS = {'', 'product', 'undefined', 'null', 'none'}


class Catalog(list):
    """Build one exact-match index per report, not per campaign trace."""
    def __init__(self, rows):
        # Collapse only reversible encoding variants, not similar product names.
        # Keep source rows untouched and preserve old UUID filters through redirects.
        groups = {}
        for source in rows:
            row = dict(source, aliases=list(source['aliases']))
            groups.setdefault(key(repair_encoding(row['name'])), []).append(row)
        canonical = []
        self.redirects = {}
        for variants in groups.values():
            clean = [r for r in variants if repair_encoding(r['name']) == r['name']]
            if len(variants) > 1 and len(clean) != 1:
                canonical.extend(variants)  # Ambiguous identities remain ambiguous.
                continue
            target = dict((clean or variants)[0])
            target['name'] = repair_encoding(target['name'])
            target['aliases'] = list(dict.fromkeys(
                value for row in variants for value in [row['name'], *row['aliases']]))
            for row in variants:
                self.redirects[str(row['uuid'])] = str(target['uuid'])
            canonical.append(target)
        super().__init__(canonical)
        self.by_key = {}
        for row in self:
            for value in {key(repair_encoding(v)) for v in [row['name'], *row['aliases']]}:
                if value:
                    self.by_key.setdefault(value, []).append(row)


def repair_encoding(value):
    """One strictly reversible UTF-8 misdecode; no lossy replacement or transliteration."""
    if not isinstance(value, str) or not any(c in value for c in ('Ã', 'Â', 'â', 'ð')):
        return value
    for encoding in ('cp1252', 'latin1'):
        try:
            fixed = value.encode(encoding).decode('utf-8')
            if (fixed != value and fixed.encode('utf-8').decode(encoding) == value
                    and sum(fixed.count(c) for c in ('Ã', 'Â', 'â', 'ð'))
                    < sum(value.count(c) for c in ('Ã', 'Â', 'â', 'ð'))
                    and not any(ord(c) < 32 for c in fixed)):
                return fixed
        except (UnicodeEncodeError, UnicodeDecodeError):
            continue
    return value


def key(value):
    if not isinstance(value, str):
        return ''
    return ' '.join(unicodedata.normalize('NFKC', value).replace('–', '-').replace('—', '-').split()).casefold()


def campaign_body(name):
    match = re.fullmatch(r'[^\s-]+\s*-\s*(?:VIT|TEST)\s*-\s*(.+)', name.strip(), re.I)
    return match[1].strip() if match else ''


def suffix_known(value):
    """Only a fully recognized suffix is removable. Unknown words remain unresolved."""
    value = key(value).strip(' -')
    # [AD...] is the existing verified product boundary, independent of later notes.
    if re.match(r'^\[ad[a-z0-9]+\](?:$|[\s-])', value):
        return True
    if not re.search(r'\d/\d|\b(?:edu\s*\d+|test|scale|vd\d+|v\d+|bản sao|camp nhân)\b', value):
        return False
    tokens = r'(?:\d{1,2}/\d{1,2}(?:/\d{2,4})?|edu\s*\d+|bài\s*\d+|p\s*\d+|đh\s*\d+|camp\s*\d+|nhóm\s*\d+|test|scale|vd\d+|v\d+|bản sao|camp nhân|\d+)'
    return bool(value and re.fullmatch(tokens + r'(?:[\s-]+' + tokens + r')*', value))


def campaign_candidate(name):
    """Conservative catalogue discovery; no fuzzy matching, no suffix guessing."""
    body = campaign_body(name)
    if not body:
        return ''
    boundary = re.search(r'\s*-\s*\[AD[a-z0-9]+\](?:$|[\s-])', body, re.I)
    if boundary:
        return ' '.join(body[:boundary.start()].split())
    # Check boundaries from the left, but only remove a fully understood tail.
    for boundary in re.finditer(r'\s*-\s*', body):
        if suffix_known(body[boundary.end():]):
            return ' '.join(body[:boundary.start()].split())
    return ' '.join(body.split()) if not any(c in body for c in '-[]') else ''


def sheet_segment(name):
    """Accounting Sheet rule (user-confirmed 17/11/2026): the product is the third '-' segment."""
    parts = str(name or '').split('-')
    return ' '.join(parts[2].split()) if len(parts) >= 3 else ''


def load_catalog(team):
    """One product report read used to build this index five times (~0.2 s, 26/11/2026). Inside one report read
    (one database snapshot) it is built once; callers only read it. Outside a report read it is always fresh."""
    from .models import ProductReference
    from .request_memo import remember
    return remember(('product-catalog', str(team)), lambda: Catalog(
        ProductReference.objects.filter(team_uuid=team).values('uuid', 'name', 'name_key', 'aliases', 'version')))


def result(reason, product=None, source=''):
    return {'product_uuid': str(product['uuid']) if product else None,
            'name': product['name'] if product else UNKNOWN, 'reason': reason,
            'source': source, 'mapping_version': VERSION,
            'catalog_version': product['version'] if product else None}


def lookup(value, catalog):
    if not isinstance(catalog, Catalog):
        catalog = Catalog(catalog)
    target = key(repair_encoding(value))
    matches = catalog.by_key.get(target, []) if isinstance(catalog, Catalog) else [p for p in catalog if target and target in {key(p['name']), *(key(a) for a in p['aliases'])}]
    return result('matched', matches[0]) if len(matches) == 1 else result('ambiguous_alias' if matches else 'unknown_product')


def resolve_campaign(name, catalog):
    body = campaign_body(name)
    if not body:
        return result('invalid_campaign_format')
    exact = lookup(body, catalog)
    if exact['reason'] != 'unknown_product':
        return {**exact, 'source': 'campaign_exact'}
    # Same as the accounting Sheet: NAME-VIT-PRODUCT-anything. Catalogue match only.
    segment = sheet_segment(name)
    if segment:
        sheet = lookup(segment, catalog)
        if sheet['reason'] == 'matched':
            return {**sheet, 'source': 'campaign_sheet_segment'}
    # Prod 01/12/2026 (Trend): product names with hyphens (HEAVY-DUTY …) break the segment rule. A catalog name
    # at the start of the body, followed by '-' or the end, names the product; the longest name wins.
    start = catalog_prefix(body, catalog)
    if start:
        return {**lookup(start, catalog), 'source': 'campaign_catalog_prefix'}
    candidate = campaign_candidate(name)
    if candidate:
        return {**lookup(candidate, catalog), 'source': 'campaign_suffix'}
    return result('unrecognized_campaign_suffix')


def catalog_prefix(body, catalog):
    """The longest catalog name or alias (as a key) that the campaign body starts with, then '-' or the end."""
    text = key(repair_encoding(body))
    names = getattr(catalog, 'prefix_keys', None)
    if names is None:
        names = sorted({k for p in catalog for k in (key(p['name']), *(key(a) for a in p.get('aliases', []))) if k},
                       key=len, reverse=True)
        if isinstance(catalog, Catalog):
            catalog.prefix_keys = names
    for k in names:
        if text.startswith(k) and (len(text) == len(k) or re.match(r'\s*-', text[len(k):])):
            return k
    return ''


def webcake_evidence(payload):
    from .webcake_form_mapping import selected_fields
    values = selected_fields(payload)
    explicit = [('product', payload.get('product'))] + [(p, v) for p, v in values if p.endswith('.product')]
    explicit = [(p, v) for p, v in explicit if key(v) not in PLACEHOLDERS]
    choices = [(p, v) for p, v in values if PURCHASE.match(v)]
    return explicit, choices


def product_name_fields(payload):
    """Distinct `product_name` values of the form (Trend pages), placeholders left out."""
    from .webcake_form_mapping import selected_fields
    seen = {}
    for path, value in selected_fields(payload):
        if path.endswith('.product_name') and key(value) not in PLACEHOLDERS:
            seen.setdefault(key(value), (path, ' '.join(value.split())))
    return list(seen.values())


def form_product_names(payload):
    """The form's own product name (Trend `product_name`) when nothing else names the product: a catalog
    candidate (user 01/12/2026: "Tự thêm vào danh mục"). Never an offer or combo title."""
    explicit, choices = webcake_evidence(payload)
    named = product_name_fields(payload)
    return [named[0][1]] if not explicit and not choices and len(named) == 1 else []


# "Buy 1: X" (non-book items such as a USB) is a single purchase like "Buy 1 Book: X".
PURCHASE = re.compile(r'^\s*Buy\s+(?:\d+\s+Books?\b|Combo\b|1\s*:)', re.I)


def purchase_titles(value):
    """Return (single purchase, explicit titles). Never choose a combo's first book."""
    label = value.split('=', 1)[0].strip()
    single = re.match(r'^\s*Buy\s+1(?:\s+Book\b\s*:?|\s*:)\s*(.*)$', label, re.I)
    quoted = [v.strip() for v in re.findall(r'["“]([^"”]+)["”]', label) if v.strip()]
    if single:
        tail = single[1].strip()
        if len(quoted) == 1 and tail.strip('"“” ') == quoted[0]:
            return True, quoted
        if not quoted and tail and not re.search(r'\s\+\s|\b(?:combo|\d+\s+books?)\b', tail, re.I):
            return True, [tail]
    return False, quoted


def product_candidates(payload):
    """Discover full purchase titles only; a field ID alone cannot create a product."""
    _, choices = webcake_evidence(payload)
    if len(choices) != 1:
        return []
    _, titles = purchase_titles(choices[0][1])
    return titles


def resolve_webcake(payload, catalog):
    explicit, choices = webcake_evidence(payload)
    from .webcake_form_mapping import selected_fields
    # Verified book-form field, used only with a purchase and a known catalog title.
    # A value containing another Buy choice is not an explicit product field.
    radio = [(p, v) for p, v in selected_fields(payload)
             if p.endswith('.radio_input_2') and key(v) not in PLACEHOLDERS and not PURCHASE.match(v)]
    if choices:
        explicit += radio
    if len(choices) > 1:
        return result('multiple_selections')
    single, titles = purchase_titles(choices[0][1]) if choices else (False, [])
    if explicit:
        matches = [lookup(v, catalog) for _, v in explicit]
        if any(m['reason'] != 'matched' for m in matches):
            return result('explicit_product_unmapped')
        if len({m['product_uuid'] for m in matches}) != 1:
            return result('conflicting_product_fields')
        # Explicit form product is the primary reporting product. Purchase labels
        # describe offers/bundles and can use different book titles; they are only
        # a fallback, never an automatically inferred alias or a primary override.
        return {**matches[0], 'source': explicit[0][0]}
    if not choices:
        # Prod 01/12/2026: Trend forms name the product in fields.radio.product_name ("Buy 1 Can…" is only the
        # offer). Read it only here, when no product field and no "Buy …" choice decided the product.
        named = product_name_fields(payload)
        if len(named) == 1:
            return {**lookup(named[0][1], catalog), 'source': named[0][0]}
        return result('missing_selection' if not named else 'conflicting_product_fields')
    if len(choices) != 1:
        return result('multiple_selections')
    path, _ = choices[0]
    if not single or len(titles) != 1:
        return result('combo_primary_unknown', source=path)
    return {**lookup(titles[0], catalog), 'source': path}
