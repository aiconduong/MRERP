"""Team-scoped reporting references; never modifies sales, deduplication or money."""
import re
import unicodedata

VERSION = 'product-reference-v1'
UNKNOWN = 'Chưa xác định sản phẩm'
PLACEHOLDERS = {'', 'product', 'undefined', 'null', 'none'}


class Catalog(list):
    """Build one exact-match index per report, not per campaign trace."""
    def __init__(self, rows):
        super().__init__(rows)
        self.by_key = {}
        for row in self:
            for value in {key(row['name']), *(key(a) for a in row['aliases'])}:
                if value:
                    self.by_key.setdefault(value, []).append(row)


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
    if not re.search(r'\d/\d|\b(?:test|scale|vd\d+|v\d+|bản sao|camp nhân)\b', value):
        return False
    tokens = r'(?:\d{1,2}/\d{1,2}(?:/\d{2,4})?|test|scale|vd\d+|v\d+|bản sao|camp nhân|\d+)'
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


def load_catalog(team):
    from .models import ProductReference
    return Catalog(ProductReference.objects.filter(team_uuid=team).values('uuid', 'name', 'name_key', 'aliases', 'version'))


def result(reason, product=None, source=''):
    return {'product_uuid': str(product['uuid']) if product else None,
            'name': product['name'] if product else UNKNOWN, 'reason': reason,
            'source': source, 'mapping_version': VERSION,
            'catalog_version': product['version'] if product else None}


def lookup(value, catalog):
    target = key(value)
    matches = catalog.by_key.get(target, []) if isinstance(catalog, Catalog) else [p for p in catalog if target and target in {key(p['name']), *(key(a) for a in p['aliases'])}]
    return result('matched', matches[0]) if len(matches) == 1 else result('ambiguous_alias' if matches else 'unknown_product')


def resolve_campaign(name, catalog):
    body = campaign_body(name)
    if not body:
        return result('invalid_campaign_format')
    exact = lookup(body, catalog)
    if exact['reason'] != 'unknown_product':
        return {**exact, 'source': 'campaign_exact'}
    candidate = campaign_candidate(name)
    if candidate:
        return {**lookup(candidate, catalog), 'source': 'campaign_suffix'}
    return result('unrecognized_campaign_suffix')


def webcake_evidence(payload):
    from .webcake_form_mapping import selected_fields
    values = selected_fields(payload)
    explicit = [('product', payload.get('product'))] + [(p, v) for p, v in values if p.endswith('.product')]
    explicit = [(p, v) for p, v in explicit if key(v) not in PLACEHOLDERS]
    choices = [(p, v) for p, v in values if re.match(r'^\s*Buy\s+(?:\d+\s+Books?\b|Combo\s+\d+\s+Books?\b)', v, re.I)]
    return explicit, choices


def resolve_webcake(payload, catalog):
    explicit, choices = webcake_evidence(payload)
    # A separately sent product is the reporting product, not the contents of a combo.
    if explicit:
        matches = [lookup(v, catalog) for _, v in explicit]
        if any(m['reason'] != 'matched' for m in matches):
            return result('explicit_product_unmapped')
        if len({m['product_uuid'] for m in matches}) != 1:
            return result('conflicting_product_fields')
        return {**matches[0], 'source': explicit[0][0]}
    if len(choices) != 1:
        return result('missing_selection' if not choices else 'multiple_selections')
    path, combo = choices[0]
    label = combo.split('=', 1)[0]
    # Even one quoted title in a 2-book combo does not prove a primary product.
    count = re.match(r'^\s*Buy\s+(?:Combo\s+)?(\d+)\s+Books?', label, re.I)
    titles = re.findall(r'["“]([^"”]+)["”]', label)
    if not count or int(count[1]) != 1 or len(titles) != 1:
        return result('combo_primary_unknown', source=path)
    return {**lookup(titles[0], catalog), 'source': path}
