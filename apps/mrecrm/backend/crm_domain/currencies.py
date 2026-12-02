"""ADR-0108 (26/11, user: every Team the same): the one list of currencies a Team may sell or advertise in.

A Team's currency is an input (its pages and ad accounts say it); a rate to VND is an input too (the month's
rate box). Code never branches on one Team's currency.
"""
from .combo_price_v1 import CURRENCIES

FOREIGN = tuple(c for c in CURRENCIES if c != 'VND')

# Price text units -> currency. Longest first so 'S$' is never read as '$'.
UNITS = {
    'php': 'PHP', '₱': 'PHP', 'peso': 'PHP', 'pesos': 'PHP',
    'myr': 'MYR', 'rm': 'MYR', 'ringgit': 'MYR',
    'thb': 'THB', '฿': 'THB', 'baht': 'THB',
    'sgd': 'SGD', 's$': 'SGD',
    'idr': 'IDR', 'rp': 'IDR',
    'eur': 'EUR', '€': 'EUR',
    'gbp': 'GBP', '£': 'GBP',
    'usd': 'USD', '$': 'USD',
    'vnd': 'VND', 'vnđ': 'VND', 'đồng': 'VND', 'đ': 'VND',
}
SYMBOLS = ('S$', 'RM', 'Rp', '₱', '฿', '€', '£', '$')


def unit_currency(unit):
    return UNITS.get(unit.casefold(), 'VND' if unit.casefold() in {'k', 'nghìn', 'ngàn'} else '')
