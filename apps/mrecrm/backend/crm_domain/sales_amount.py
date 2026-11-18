"""Report sales include merchandise and known shipping; native prices stay intact."""
from decimal import Decimal, InvalidOperation

SALES_POLICY = 'goods-plus-shipping-v1'
FX = {'currency': 'PHP', 'target': 'VND', 'rate': '398',
      'source': 'user_confirmed', 'checked_on': '2026-11-07', 'provisional': False}


def money(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        result = Decimal(str(value))
        return result if result.is_finite() and result >= 0 else None
    except (InvalidOperation, ValueError, TypeError):
        return None


def sales_amount(amount, shipping):
    """Known subtotal + completeness, never disguise unknown shipping as confirmed zero."""
    goods, ship = money(amount), money(shipping)
    if goods is None:
        return None, False
    return goods + (ship if ship is not None else Decimal(0)), ship is not None


def webcake_shipping(details):
    normalized = details.get('normalized')
    if isinstance(normalized, dict) and normalized.get('version'):
        return money(normalized.get('shipping'))
    return money(details.get('shipping_fee'))


def rate_config(team, month):
    from .models import SalesExchangeRate
    row = SalesExchangeRate.objects.filter(team_uuid=team, month=month).first()
    return {**FX, 'rate': str(row.rate) if row else FX['rate'],
            'version': row.version if row else 0, 'month': month,
            'checked_on': row.updated_at.date().isoformat() if row else FX['checked_on']}


def vnd(amount, currency, rate=None):
    if amount is None:
        return None
    if currency == 'VND':
        return amount
    if currency == 'PHP':
        return amount * Decimal(rate if rate is not None else FX['rate'])
    return None
