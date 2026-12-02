"""Report sales include merchandise and known shipping; native prices stay intact."""
from decimal import Decimal, InvalidOperation

SALES_POLICY = 'goods-plus-shipping-v1'
FX = {'currency': 'PHP', 'target': 'VND', 'rate': '398',
      'source': 'user_confirmed', 'checked_on': '2026-11-07', 'provisional': False}
USD_DEFAULT = '26250'  # GG unit's USD/VND box until a Leader/CEO sets it (plan approved 20/11/2026)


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


def other_rates(rows, month):
    """ADR-0108: each extra currency keeps the latest box set on or before the month (same carry-over as PHP)."""
    found = {}
    for row in rows.filter(month__lte=month).order_by('month'):
        for currency, value in (row.rates or {}).items():
            found[currency] = str(value)
    return found


def rate_config(team, month, unit=''):
    from .models import SalesExchangeRate
    rows = SalesExchangeRate.objects.filter(team_uuid=team, unit=unit or '')
    whole_rows = SalesExchangeRate.objects.filter(team_uuid=team, unit='')
    row = rows.filter(month=month).first()
    # User-confirmed 17/11/2026: the rate follows the box the CEO/accountant last set;
    # a new month keeps the latest earlier month's rate until someone changes it.
    carried = None if row else rows.filter(month__lt=month).order_by('-month').first()
    # User 20/11/2026: the unit's USD/VND box (Google costs). Its own carry-over; 26250 until first set.
    # ADR-0108: a unit without its own USD box uses the whole Team's, like the PhP/VND box below.
    usd = rows.filter(month__lte=month, usd_rate__isnull=False).order_by('-month').first()
    if usd is None and unit:
        usd = whole_rows.filter(month__lte=month, usd_rate__isnull=False).order_by('-month').first()
    usd_part = {'usd_rate': str(usd.usd_rate) if usd else USD_DEFAULT, 'usd_default': usd is None,
                'usd_carried_from': usd.month if usd and usd.month != month else None}
    # ADR-0108: one table of every currency's rate to VND; a currency nobody set is absent (never guessed).
    extra = {**(other_rates(whole_rows, month) if unit else {}), **other_rates(rows, month)}
    if unit and not row and not carried:
        # User 20/11/2026: a unit (FB / GG) has its own box; until it is first set it shows the Team's.
        whole = rate_config(team, month)
        return {**whole, 'version': 0, 'unit': unit, **usd_part,
                'rates': {**extra, 'VND': '1', 'PHP': whole['rate'], 'USD': usd_part['usd_rate']}}
    source = row or carried
    php = str(source.rate) if source else FX['rate']
    return {**FX, 'rate': php,
            'version': row.version if row else 0, 'month': month, 'unit': unit or '',
            'carried_from': carried.month if carried else None,
            'checked_on': source.updated_at.date().isoformat() if source else FX['checked_on'], **usd_part,
            'rates': {**extra, 'VND': '1', 'PHP': php, 'USD': usd_part['usd_rate']}}


def vnd(amount, currency, rate=None):
    """`rate` is a rate_config() result (any currency) or, as before, the PHP/VND rate itself."""
    if amount is None:
        return None
    if currency == 'VND':
        return amount
    if isinstance(rate, dict):
        table = rate.get('rates', rate)
        return amount * Decimal(str(table[currency])) if table.get(currency) not in (None, '') else None
    if currency == 'PHP':
        return amount * Decimal(rate if rate is not None else FX['rate'])
    return None


def team_currencies(team):
    """ADR-0108: currencies the Team really uses (its ad accounts and its orders), so the rate box asks for each."""
    from datetime import timedelta
    from django.utils import timezone
    from .currencies import FOREIGN
    from .models import CampaignAccount, GoogleAdsAccount, WebcakeWebhookInbox
    found = set(CampaignAccount.objects.filter(connection__team_uuid=team, available=True).values_list('currency', flat=True))
    found |= set(GoogleAdsAccount.objects.filter(connection__team_uuid=team, manager=False).values_list('currency', flat=True))
    since = timezone.now() - timedelta(days=62)
    found |= set(WebcakeWebhookInbox.objects.filter(team_uuid=team, received_at__gte=since)
                 .values_list('normalized__currency', flat=True).distinct())
    return sorted(c for c in found if c in FOREIGN)
