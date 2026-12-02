"""User 28/11: the Webcake page table shows each page's orders and sales of the day, like the LadiPage table
(ADR-0109). Same money rules as the LadiPage tile and the report: accepted orders only, goods + shipping, the
Team's month rate box, the company's 90 % sales display. Never a customer name or phone.
"""
from collections import defaultdict
from decimal import Decimal

from django.utils import timezone

from .models import WebcakeReportOrder
from .webcake_test import ZONE

DISPLAY = Decimal('0.9')  # ADR-0075


def today_by_page(team, page_ids, day=None):
    """{page_id: {'orders': n, 'sales': '123' | None}} for the VN day; pages without an order are left out."""
    from .sales_amount import rate_config, sales_amount, vnd, webcake_shipping
    if not page_ids:
        return {}
    day = day or timezone.now().astimezone(ZONE).date()
    rate = rate_config(team, str(day)[:7])
    cells = defaultdict(lambda: [0, Decimal(0), False])  # page -> orders, VND, any unknown amount
    rows = (WebcakeReportOrder.objects.filter(binding__page_id__in=page_ids,
                                              state='accepted', source__known_test=False, date=day)
            .values('binding__page_id', 'amount', 'currency', 'source__details__normalized__version',
                    'source__details__normalized__shipping', 'source__details__shipping_fee'))
    for row in rows:
        shipping = webcake_shipping({'normalized': {'version': row['source__details__normalized__version'],
                                                    'shipping': row['source__details__normalized__shipping']},
                                     'shipping_fee': row['source__details__shipping_fee']})
        native, _ = sales_amount(row['amount'], shipping)
        money = vnd(native, row['currency'], rate)
        cell = cells[str(row['binding__page_id'])]
        cell[0] += 1
        if money is None:
            cell[2] = True
        else:
            cell[1] += money
    return {page: {'orders': count, 'sales': None if unknown and not money else format((money * DISPLAY).quantize(Decimal('1')), 'f')}
            for page, (count, money, unknown) in cells.items()}
