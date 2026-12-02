"""ADR-0109: LadiPage form deliveries on the Webcake URL + Team key (AGENTS §7: allowed, wrong key, other scope,
redaction, invalid input)."""
from unittest.mock import patch
from urllib.parse import urlencode

from rest_framework.test import APIClient

from . import ladipage
from .models import WebcakeReportOrder, WebcakeWebhookInbox
from . import sim_ladipage as sim  # module import: the simulation itself is not collected here

PAGES, URL = sim.PAGES, sim.URL


class LadiPageReceiveTests(sim.LadiPageSimulation):
    test_simulation = None

    def test_allowed_order_goes_to_the_code_owner_of_that_page(self):
        self.assertEqual(self.ladipage('sofa', 'TULT', 'Buy 1 = 899 PHP + Free shipping', '09171000005', 5).status_code, 202)
        self.process()
        order = WebcakeReportOrder.objects.get(state='accepted')
        self.assertEqual((str(order.binding.employee_uuid), order.amount, order.currency), (self.people['TULT']['uuid'], 899, 'PHP'))
        self.assertEqual(order.source.details.get('source_platform'), 'ladipage')

    def test_wrong_or_missing_key_is_refused_and_nothing_is_stored(self):
        body = {'link': PAGES['sofa'], 'message_time': '26/11/2026 10:00:00', 'ladi_form_id': 'F', 'phone': '09171000001'}
        for header in ({}, {'HTTP_AUTHORIZATION': 'Bearer ' + 'wrong-key-' * 5}):
            with patch.dict('os.environ', {'CRM_ENV': 'test'}):
                self.assertEqual(APIClient().post(URL, body, format='json', **header).status_code, 401)
        self.assertFalse(WebcakeWebhookInbox.objects.exists())

    def test_resend_of_the_same_submission_counts_once_and_urlencoded_works(self):
        for form in ('form', 'form', 'json'):
            self.ladipage('den-ngu', 'LINHTX', 'Buy 2 = 1099 PHP + Free shipping', '09171000002', 2, form)
        self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 1)
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)

    def test_utm_links_are_one_page_and_platform_comes_from_the_click(self):
        self.ladipage('den-ngu', 'LINHTX', 'Buy 1 = 599 PHP + Free shipping', '09171000001', 1, utm='gclid=g1')
        self.ladipage('den-ngu', 'DUONG', 'Buy 1 = 599 PHP + Free shipping', '09171000003', 3, utm='fbclid=f1')
        rows = list(WebcakeWebhookInbox.objects.order_by('received_at'))
        self.assertEqual(len({r.page_id for r in rows}), 1)
        self.assertEqual([r.platform for r in rows], ['google', 'facebook'])

    def test_customer_fields_are_never_read_as_an_ads_code(self):
        r = self.ladipage('sofa', '', 'Buy 1 = 899 PHP + Free shipping', '09171000009', 9, name='TULT')
        self.assertEqual(r.status_code, 202)
        self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'ads_code_missing_excluded')

    def test_missing_link_is_rejected_with_a_code(self):
        with patch.dict('os.environ', {'CRM_ENV': 'test'}):
            r = APIClient().post(URL, {'ladi_form_id': 'F', 'phone': '09171000001', 'message_time': 'x'}, format='json',
                                 HTTP_AUTHORIZATION=self.shared)
        self.assertEqual(r.status_code, 400)
        self.assertIn('ladipage_missing_link', str(r.data))

    def test_ladipage_numbers_never_create_webcake_gaps(self):
        from datetime import timedelta
        from django.utils import timezone
        from .webcake_rejections import order_gaps
        for minute in (1, 2, 3):
            self.ladipage('sach', 'LINHTX', 'Buy 1 Book = 499 PHP + 80 PHP Shipping', f'0917100002{minute}', minute)
        now = timezone.now()
        gaps = order_gaps([WebcakeWebhookInbox.objects.first().organization_id], now - timedelta(hours=1), now + timedelta(hours=1))
        self.assertEqual(gaps['gaps'], [])


class AdapterTests(sim.LadiPageSimulation):
    test_simulation = None

    def test_order_number_is_stable_19_digits_and_time_is_read(self):
        a, _ = ladipage.to_webcake({'link': PAGES['sach'] + '?utm_source=x', 'message_time': '26/11/2026 10:05:00',
                                    'ladi_form_id': 'F1', 'phone': '0917 100 001', 'name': 'A'})
        b, _ = ladipage.to_webcake({'link': PAGES['sach'], 'message_time': '26/11/2026 10:05:00',
                                    'ladi_form_id': 'F1', 'phone': '0917100001', 'name': 'A'})
        self.assertEqual(a['display_id'], b['display_id'])
        self.assertEqual((len(a['display_id']), a['display_id'][0]), (19, '9'))
        self.assertEqual(a['page_id'], b['page_id'])
        self.assertTrue(a['inserted_at'].startswith('2026-11-26T10:05:00+07:00'))

    def test_currency_is_taken_from_the_priced_choice_only_when_clear(self):
        one, _ = ladipage.to_webcake({'link': PAGES['sofa'], 'ladi_form_id': 'F', 'goi': 'Buy 1 = RM59 + Free shipping'})
        two, _ = ladipage.to_webcake({'link': PAGES['sofa'], 'ladi_form_id': 'F', 'a': 'Buy 1 = RM59 + Free shipping',
                                      'b': 'Buy 2 = 999 PHP + Free shipping'})
        self.assertEqual(one.get('currency'), 'MYR')
        self.assertNotIn('currency', two)

    def test_shape_lists_names_never_values(self):
        names = ladipage.shape({'phone': '0917100001', 'name': 'Khách A', 'link': PAGES['sofa']})
        self.assertEqual(names, ['link', 'name', 'phone'])
        self.assertNotIn('0917100001', str(names))

    def test_webcake_delivery_is_never_taken_for_ladipage(self):
        self.assertFalse(ladipage.is_ladipage({'display_id': 57120, 'link': 'x', 'message_time': 'y'}))
        self.assertTrue(ladipage.is_ladipage({'ladi_form_id': 'F', 'link': PAGES['sofa']}))


class LadiPageTileTests(sim.LadiPageSimulation):
    """ADR-0109: the LadiPage tile of Cấu hình kết nối → Doanh số (orders and sales per page, per person)."""
    test_simulation = None
    path = '/api/v1/crm/webcake/manage/ladipage/'

    def fill(self):
        for page, ads, choice, phone, minute in [
                ('den-ngu', 'LINHTX', 'Buy 1 = 599 PHP + Free shipping', '09171000001', 1),
                ('den-ngu', 'LINHTX', 'Buy 2 = 1099 PHP + Free shipping', '09171000002', 2),
                ('den-ngu', 'DUONG', 'Buy 1 = 599 PHP + Free shipping', '09171000003', 3),
                ('sofa', 'TULT', 'Combo 3 = 1599 PHP + 80 PHP Shipping', '09171000004', 4)]:
            self.ladipage(page, ads, choice, phone, minute)
        self.process()

    def tile(self, **q):
        return self.client.get(self.path, {'team': self.team, 'date': str(self.today), **q})

    def test_orders_and_sales_per_page_per_person_with_rate_and_display(self):
        from decimal import Decimal
        self.fill()
        r = self.tile()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['orders'], 4)
        vnd = lambda php: format((Decimal(php) * 398 * Decimal('0.9')).quantize(Decimal('1')), 'f')
        pages = {p['host']: p for p in r.data['pages']}
        den = pages['denngu.mrecom.store']
        self.assertEqual((den['orders'], den['sales'], den['path'], den['state']), (3, vnd(2297), '/den-ngu-tre-em', 'active'))
        self.assertEqual({e['code']: (e['orders'], e['sales']) for e in den['people']},
                         {'LINHTX': (2, vnd(1698)), 'DUONG': (1, vnd(599))})
        self.assertEqual(pages['sofa-xinh.ladi.site']['people'][0]['sales'], vnd(1679))  # 1599 + 80 shipping
        self.assertEqual(r.data['sales'], vnd(2297 + 1679))
        for secret in ('0917100000', 'Khách', 'Số 1, Quận 1'):
            self.assertNotIn(secret, str(r.data))

    def test_ladipage_pages_never_join_the_webcake_tree_or_counts(self):
        self.fill()
        listing = self.client.get('/api/v1/crm/webcake/manage/')
        team = next(t for t in listing.data['teams'] if t['uuid'] == self.team)
        self.assertEqual(team['ladipage_pages'], 2)
        self.assertEqual(team['pages'], 0)
        pages = self.client.get('/api/v1/crm/webcake/manage/pages/', {'team': self.team})
        self.assertEqual(pages.data['count'], 0)

    def test_other_team_is_refused_and_bad_date_is_a_400(self):
        from uuid import uuid4
        self.assertEqual(self.tile(team=str(uuid4())).status_code, 403)
        self.assertEqual(self.tile(date='26/11').status_code, 400)

    def test_a_page_without_orders_for_three_days_is_quiet(self):
        from datetime import timedelta
        from django.utils import timezone
        from .models import WebcakeSourceOrder
        self.fill()
        WebcakeSourceOrder.objects.update(source_created_at=timezone.now() - timedelta(days=5))
        r = self.tile()
        self.assertEqual({p['state'] for p in r.data['pages']}, {'quiet'})


class OrderPlatformTests(sim.LadiPageSimulation):
    """28/11 (user): the orders table column "Nguồn" shows only "Ladipage" or "Webcake"."""
    test_simulation = None

    def test_order_payload_names_its_platform(self):
        from .views import payload
        self.ladipage('sofa', 'TULT', 'Buy 1 = 899 PHP + Free shipping', '09171000005', 5)
        self.process()
        order = WebcakeReportOrder.objects.get(state='accepted').order
        self.assertEqual(payload(order, {'role': 'ceo'})['source_platform'], 'Ladipage')
        source = order.webcake_report.source
        source.details.pop('source_platform'); source.save()
        order = type(order).objects.get(pk=order.pk)
        self.assertEqual(payload(order, {'role': 'ceo'})['source_platform'], 'Webcake')
