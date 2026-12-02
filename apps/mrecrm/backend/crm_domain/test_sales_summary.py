"""sales_summary must give the same figures while reading only the columns it needs (orders list speed)."""
from collections import defaultdict
from datetime import date, datetime, timezone as dt_timezone
from decimal import Decimal
from uuid import uuid4

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from .combo_pricing import sales_summary
from .models import (CompanyOrderSource, ImportBatch, Order, OrderLine, WebcakeReportBinding, WebcakeReportOrder,
                     WebcakeSourceOrder)
from .sales_amount import sales_amount, webcake_shipping


def reference(qs):
    """The implementation before 23/11/2026, kept verbatim as the expected behaviour."""
    buckets = {k: {} for k in ('total', 'employee', 'employee_day', 'team', 'date', 'product')}
    for o in qs.order_by().select_related('company_source', 'webcake_report__source').prefetch_related('lines').iterator(chunk_size=500):
        source = getattr(o, 'company_source', None)
        p = source.pricing if source else {}
        if hasattr(o, 'webcake_report'):
            p = {'amount': o.webcake_report.amount, 'currency': o.webcake_report.currency, 'shipping': webcake_shipping(o.webcake_report.source.details)}
        products = sorted({l.product for l in o.lines.all()})
        dimensions = {'total': ('all', 'Tất cả'), 'employee': (str(o.employee_uuid), o.employee_name or 'Chưa phân công'),
                      'employee_day': (f'{o.date}:{o.employee_uuid}', o.employee_name or 'Chưa phân công'),
                      'team': (str(o.team_uuid), o.team_name), 'date': (str(o.date), str(o.date)),
                      'product': (' / '.join(products), ' / '.join(products) or 'Chưa có sản phẩm')}
        for kind, (key, label) in dimensions.items():
            b = buckets[kind].setdefault(key, {'key': key, 'name': label, 'count': 0, 'priced_count': 0, 'currencies': defaultdict(Decimal)})
            if kind == 'employee_day':
                b.update(date=str(o.date), employee_uuid=str(o.employee_uuid) if o.employee_uuid else None)
            b['count'] += 1
            if p.get('amount') is not None and p.get('currency'):
                total, complete = sales_amount(p['amount'], p.get('shipping'))
                b['priced_count'] += int(complete)
                b['currencies'][p['currency']] += total
    buckets['employee_day'] = dict(sorted(buckets['employee_day'].items(), reverse=True))
    return {kind: [{**b, 'currencies': {c: format(v, 'f') for c, v in b['currencies'].items()}} for b in values.values()] for kind, values in buckets.items()}


def comparable(summary):
    """Bucket order follows the unordered database scan except employee_day, which is sorted on purpose."""
    return {kind: rows if kind == 'employee_day' else sorted(rows, key=lambda b: b['key']) for kind, rows in summary.items()}


class SalesSummaryTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.team, cls.other_team = uuid4(), uuid4()
        cls.ana, cls.binh = uuid4(), uuid4()
        now = timezone.now()
        cls.batch = ImportBatch.objects.create(kind='company_orders', actor_uuid=uuid4(), filename='x.xlsx', storage_key='k', sha256='0' * 64, expires_at=now)
        cls.binding = WebcakeReportBinding.objects.create(organization_id='org', page_id=uuid4(), employee_uuid=cls.ana, team_uuid=cls.team,
                                                          employee_code='NV1', date_from=date(2026, 10, 1), new_orders_from=now, price_mode='source', currency='PHP')
        n = iter(range(1, 100))

        def order(day, employee=None, name='', team=None, products=()):
            o = Order.objects.create(code=f'O{next(n)}', team_uuid=team or cls.team, team_name='Team A' if not team else 'Team B',
                                     employee_uuid=employee, employee_name=name, date=day, source='x', processing='', delivery='', payment='')
            for i, product in enumerate(products):
                OrderLine.objects.create(order=o, code=f'L{i}', product=product)
            return o

        def company(o, pricing):
            CompanyOrderSource.objects.create(pricing=pricing, fingerprint=uuid4().hex, duplicate_key='d', batch=cls.batch, row_number=1,
                                              team_uuid=o.team_uuid, employee_uuid=o.employee_uuid or uuid4(), date=o.date,
                                              row={'big': 'x' * 2000}, state='imported', order=o)

        def webcake(o, amount, currency, details):
            at = datetime(2026, 10, 1, tzinfo=dt_timezone.utc)
            src = WebcakeSourceOrder.objects.create(organization_id='org', source_id=uuid4(), source_created_at=at, source_updated_at=at,
                                                    last_seen_at=at, details={**details, 'padding': 'y' * 2000})
            WebcakeReportOrder.objects.create(order=o, source=src, binding=cls.binding, date=o.date, state='reported', reason='',
                                              amount=amount, currency=currency, business_hash='h')

        d1, d2 = date(2026, 10, 1), date(2026, 10, 2)
        company(order(d1, cls.ana, 'Ana', products=['Sách A']), {'amount': '799', 'currency': 'PHP', 'shipping': '80'})
        company(order(d1, cls.ana, 'Ana', products=['Sách B', 'Sách A', 'Sách A2']), {'amount': '1299', 'currency': 'PHP', 'shipping': '0'})
        company(order(d2, cls.binh, 'Bình'), {})  # no price, no product
        company(order(d2, cls.binh, 'Bình', products=['Sách A']), {'amount': '10', 'currency': 'USD'})  # unknown shipping
        webcake(order(d1, cls.ana, 'Ana', products=['Sách B']), Decimal('500'), 'PHP', {'normalized': {'version': 2, 'shipping': '50'}, 'shipping_fee': '999'})
        webcake(order(d2, cls.ana, 'Ana', products=['Sách B']), Decimal('20'), 'USD', {'shipping_fee': '3.5'})
        webcake(order(d2, cls.binh, 'Bình'), Decimal('200'), 'PHP', {'normalized': {'shipping': '7'}})  # unversioned: falls back to shipping_fee
        webcake(order(d2, cls.binh, 'Bình'), None, 'PHP', {'shipping_fee': '10'})
        webcake(order(d2, None, ''), Decimal('100'), '', {'shipping_fee': '0'})  # no currency: not counted as sales
        order(d1, None, '', team=cls.other_team, products=['Sách C'])  # no source at all

    def test_same_figures_as_before(self):
        qs = Order.objects.all()
        self.assertEqual(comparable(sales_summary(qs)), comparable(reference(qs)))
        team_only = Order.objects.filter(team_uuid=self.team)
        self.assertEqual(comparable(sales_summary(team_only)), comparable(reference(team_only)))
        # The orders list may hand over a distinct, filtered queryset (product/search filters).
        filtered = Order.objects.filter(lines__product__icontains='Sách').distinct()
        self.assertEqual(comparable(sales_summary(filtered)), comparable(reference(filtered)))

    def test_known_totals(self):
        total = sales_summary(Order.objects.all())['total'][0]
        self.assertEqual(total['count'], 10)
        # 879 + 1299 + 550 + 200 PHP; 10 + 23.5 USD. Unknown shipping counts the goods but is not "complete".
        self.assertEqual({k: Decimal(v) for k, v in total['currencies'].items()}, {'PHP': Decimal('2928'), 'USD': Decimal('33.5')})
        self.assertEqual(total['priced_count'], 4)
        products = {b['key']: b['count'] for b in sales_summary(Order.objects.all())['product']}
        self.assertEqual(products['Sách A / Sách A2 / Sách B'], 1)
        self.assertEqual(products[''], 4)

    def test_reads_only_needed_columns(self):
        with CaptureQueriesContext(connection) as queries:
            sales_summary(Order.objects.all())
        sql = ' '.join(q['sql'] for q in queries.captured_queries)
        self.assertLessEqual(len(queries.captured_queries), 3)
        # The large JSON columns (Webcake source details, company source row) must not be selected whole;
        # extracting a single key from `details` is fine.
        self.assertNotRegex(sql, r'"crm_domain_webcakesourceorder"\."details"(\s*,\s*"|\s+(AS|FROM)\b)')
        self.assertNotIn('"crm_domain_companyordersource"."row"', sql)
