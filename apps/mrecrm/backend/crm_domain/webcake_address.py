"""Readable customer address from a Webcake payload, without rewriting evidence.

Webcake sends the street as free text in ``fields.address`` and the area as
Pancake geo codes (``province_id``/``district_id``/``commune_id``). Names come
from a stored table (``geo/ph.json``, built by ``scripts/fetch_ph_geo.py``), so
reading an order never calls out. Unknown codes are left out, never shown raw.
"""
import json
from functools import lru_cache
from pathlib import Path

TABLE = Path(__file__).with_name('geo') / 'ph.json'
LEVELS = ('commune', 'district', 'province')


@lru_cache(maxsize=1)
def areas():
    try:
        data = json.loads(TABLE.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}
    return {level: data.get(level) or {} for level in LEVELS}


def _text(value, limit):
    return ' '.join(value.split())[:limit] if isinstance(value, str) else ''


def customer_address(payload):
    """``{'line': street, 'area': 'Barangay, City, Province'}`` or ``None``."""
    payload = payload if isinstance(payload, dict) else {}
    fields = payload.get('fields') if isinstance(payload.get('fields'), dict) else {}
    line = _text(fields.get('address'), 300) or _text(payload.get('address'), 300)
    table = areas()
    names = []
    for level in LEVELS:
        code = fields.get(f'{level}_id')
        name = table.get(level, {}).get(code) if isinstance(code, str) else None
        if name and name not in names:
            names.append(name)
    if not line and not names:
        return None
    return {'line': line, 'area': ', '.join(names)}


def address_text(payload):
    """One line for ``Order.customer_address``: street, then Barangay, City, Province; '' when Webcake sent none."""
    address = customer_address(payload)
    return ', '.join(part for part in (address['line'], address['area']) if part)[:500] if address else ''
