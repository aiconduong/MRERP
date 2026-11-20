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


def rate_config(team, month, unit=''):
    from .models import SalesExchangeRate
    rows = SalesExchangeRate.objects.filter(team_uuid=team, unit=unit or '')
    row = rows.filter(month=month).first()
    # User-confirmed 17/11/2026: the rate follows the box the CEO/accountant last set;
    # a new month keeps the latest earlier month's rate until someone changes it.
    carried = None if row else rows.filter(month__lt=month).order_by('-month').first()
    if unit and not row and not carried:
        # User 20/11/2026: a unit (FB / GG) has its own box; until it is first set it shows the Team's.
        return {**rate_config(team, month), 'version': 0, 'unit': unit}
    source = row or carried
    return {**FX, 'rate': str(source.rate) if source else FX['rate'],
            'version': row.version if row else 0, 'month': month, 'unit': unit or '',
            'carried_from': carried.month if carried else None,
            'checked_on': source.updated_at.date().isoformat() if source else FX['checked_on']}


def vnd(amount, currency, rate=None):
    if amount is None:
        return None
    if currency == 'VND':
        return amount
    if currency == 'PHP':
        return amount * Decimal(rate if rate is not None else FX['rate'])
    return None
