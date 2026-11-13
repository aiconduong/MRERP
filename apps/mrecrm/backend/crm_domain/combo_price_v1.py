"""Frozen v1 extraction rules, also used by migration 0018."""
import re
from decimal import Decimal, InvalidOperation

CURRENCIES = ('PHP', 'VND', 'USD', 'THB', 'MYR', 'SGD', 'EUR', 'GBP', 'IDR')


def amount(text):
    if re.fullmatch(r'\d{1,3}([.,]\d{3})+', text):
        text = text.replace(',', '').replace('.', '')
    elif re.fullmatch(r'\d{1,3}(,\d{3})+\.\d{1,2}', text):
        text = text.replace(',', '')
    elif not re.fullmatch(r'\d+(\.\d{1,2})?', text):
        raise ValueError('Ambiguous amount')
    value = Decimal(text)
    if value < 0 or value >= Decimal('10000000000000000'):
        raise ValueError('Amount outside range')
    return format(value.quantize(Decimal('.01')), 'f')


def extract(package):
    unknown = {'amount': None, 'currency': None, 'shipping': None, 'source': 'unresolved'}
    if not isinstance(package, str) or package.count('=') != 1:
        return unknown
    tail = package.split('=', 1)[1].strip()
    match = re.fullmatch(r'([\d.,]+)\s*('+'|'.join(CURRENCIES)+r')(?:\s*([+,])\s*(?:(free\s+shipping)(?:\s+COD)?|([\d.,]+)\s*('+'|'.join(CURRENCIES)+r')\s+shipping(?:\s+COD)?))?\s*', tail, re.I)
    if not match:
        return unknown
    try:
        currency = match[2].upper()
        if match[6] and match[6].upper() != currency:
            return unknown
        return {'amount': amount(match[1]), 'currency': currency,
                'shipping': '0.00' if match[4] else amount(match[5]) if match[5] else None,
                'source': 'package_v1'}
    except (ValueError, InvalidOperation):
        return unknown
