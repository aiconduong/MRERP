"""ADR-0111: LadiPage orders read from Pancake POS. POS is never called: pos_client is mocked (synthetic data)."""
import tempfile
from urllib.parse import urlencode
from datetime import timedelta, timezone as dt_timezone
from unittest.mock import patch
from uuid import uuid4

from django.test import override_settings
from django.utils import timezone

from . import pos_orders, sim_ladipage
from .models import Audit, PosConnection, PosKey, PosShop, WebcakeReportOrder, WebcakeWebhookInbox
from .webcake_sync import SyncError

KEY = 'pos_user_' + 'k' * 32
NOTE = ('address: 12 Main st,\nconfirm_phone: +639171000001,\ngoi: Buy 1 BOOK: THE ART OF BAKING = 699 PHP + 80 PHP Shipping COD,\n'
        'sach: THE ART OF BAKING,\nads: LINHTX,\nlink: https://sach.mrecom.store/combo-sach?\nutm_source=LINHTX-VIT-BAKING&fbclid=abc')


def pos_order(system_id, phone='09171000001', note=NOTE, minutes=1, **extra):
    at = (timezone.now() - timedelta(minutes=minutes)).astimezone(dt_timezone.utc).replace(tzinfo=None)
    return {'id': 200000 + system_id, 'system_id': system_id, 'inserted_at': at.isoformat(timespec='seconds'),
            'bill_full_name': 'Khách', 'bill_phone_number': phone, 'note': note, 'total_price': 0, 'status': 0, **extra}


class NoteTests(sim_ladipage.LadiPageSimulation):
    test_simulation = None

    def test_every_line_is_read_wrapped_link_joined_trailing_comma_dropped(self):
        fields = pos_orders.note_fields(NOTE)
        self.assertEqual(fields['ads'], 'LINHTX')
        self.assertEqual(fields['link'], 'https://sach.mrecom.store/combo-sach?utm_source=LINHTX-VIT-BAKING&fbclid=abc')
        self.assertTrue(fields['goi'].endswith('Shipping COD'))
        self.assertEqual(fields['address'], '12 Main st')

    def test_webcake_order_in_pos_is_left_out(self):
        note = 'radio_input_3: LUYENEDU,\nlink: https://www.hdglab1134.online/banhvaanh-luyen?fbclid=x'
        self.assertEqual(pos_orders.to_payload(pos_order(1, note=note), '1021')[1], 'pos_webcake_order')

    def test_same_page_as_ladipage_sent_directly_and_one_number_per_shop_order(self):
        a, _ = pos_orders.to_payload(pos_order(7), '1021')
        b, _ = pos_orders.to_payload(pos_order(7, minutes=5), '1021')
        c, _ = pos_orders.to_payload(pos_order(7), '2077')
        from . import ladipage
        direct, _ = ladipage.to_webcake({'link': sim_ladipage.PAGES['sach'], 'message_time': '01/01/2026 00:01:00', 'phone': '1'})
        self.assertEqual(a['page_id'], direct['page_id'])
        self.assertEqual(a['display_id'], b['display_id'])  # an edited or re-read order is the same order
        self.assertNotEqual(a['display_id'], c['display_id'])  # another shop's order 7 is another order
        self.assertEqual(len(a['display_id']), 19)

    def test_leader_mapped_fields(self):
        note = 'ma_mkt: TULT,\ngoi_hang: Buy 1 = 499 PHP + Free shipping,\nurl: https://sofa-xinh.ladi.site/sofa-mini'
        payload, reason = pos_orders.to_payload(pos_order(3, note=note), '1021', {'ads': 'ma_mkt', 'link': 'url'})
        self.assertIsNone(reason)
        self.assertEqual(payload['fields']['radio']['ads'], 'TULT')
        self.assertTrue(payload['location'].startswith('https://sofa-xinh.ladi.site/sofa-mini'))


class PosFlowTests(sim_ladipage.LadiPageSimulation):
    test_simulation = None

    def setUp(self):
        super().setUp()
        self.keys = tempfile.TemporaryDirectory(); self.addCleanup(self.keys.cleanup)
        override = override_settings(POS_KEYS_DIR=self.keys.name); override.enable(); self.addCleanup(override.disable)
        self.orders = {'1021': [], '2077': []}
        self.failing = set()
        patch('crm_domain.pos_client.shops', return_value=[{'shop_id': '1021', 'name': 'Shop PH'},
                                                            {'shop_id': '2077', 'name': 'Shop MY'}]).start()
        patch('crm_domain.pos_client.shop_currency', return_value='PHP').start()
        patch('crm_domain.pos_client.iter_orders', side_effect=self.fake_orders).start()
        self.ctx.update(role='leader', can_open_connections=True)
        self.env = patch.dict('os.environ', {'CRM_ENV': 'test', 'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}); self.env.start()

    def fake_orders(self, key, shop, start, end, max_pages=200):
        if shop in self.failing:
            raise SyncError('auth_required')
        return list(self.orders[shop])

    def api(self, method, path='', **data):
        url = '/api/v1/crm/webcake/manage/pos/' + path
        return getattr(self.client, method)(url, data if method == 'get' else data, format=None if method == 'get' else 'json')

    def connect(self, shops=('1021',), confirm=True):
        self.assertEqual(self.api('put', team_uuid=self.team, key=KEY).status_code, 200)
        from .pos_sync import discover
        while discover(timezone.now()):  # the worker lists the key's shops (crm-backend has no egress)
            pass
        # The Leader maps the product (book title) field: the repeat rule (same customer, product, day) needs it.
        r = self.api('patch', team_uuid=self.team, shops=[{'shop_id': s, 'enabled': s in shops} for s in ('1021', '2077')],
                     field_map={'product': 'sach'})
        self.assertEqual(r.status_code, 200, r.data)

    def tick(self, times=1):
        from .pos_sync import auto_pos
        for _ in range(times):
            PosShop.objects.update(last_started_at=None)
            while auto_pos():
                pass

    def test_key_is_never_returned_and_needs_leader_of_the_team(self):
        r = self.api('put', team_uuid=self.team, key=KEY)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data['listing'])  # saving never calls POS from crm-backend
        from .pos_sync import discover
        while discover(timezone.now()):
            pass
        r = self.api('get', team=self.team)
        self.assertEqual(sorted(s['shop_id'] for s in r.data['shops'] if s['enabled']), ['1021', '2077'])  # used at once
        self.assertTrue(r.data['confirmed_at'])
        self.assertFalse(r.data['listing'])
        self.assertNotIn(KEY, str(r.data))
        self.assertEqual(r.data['key_hint'], KEY[-4:])
        self.assertFalse(Audit.objects.filter(after__icontains=KEY).exists())
        self.ctx['role'] = 'ads'; self.ctx['write_teams'] = []
        self.assertEqual(self.api('get', team=self.team).status_code, 403)
        self.ctx['role'] = 'leader'; self.ctx['write_teams'] = self.ctx['teams']
        self.assertEqual(self.api('get', team=str(uuid4())).status_code, 403)

    def test_key_alone_lists_pages_and_counts_from_today(self):
        # User 28/11: "Điền API/token một phát là hiển thị ra hết" - no preview step, no confirm button.
        self.connect(confirm=False)
        self.orders['1021'] = [pos_order(1)]
        self.tick(); self.process()
        pages = [p for p in self.api('get', team=self.team).data['preview'] if p['order'] != 'skipped']
        self.assertEqual([(p['ads'], p['amount'], p['currency'], p['old']) for p in pages], [('LINHTX', '699', 'PHP', False)])
        self.assertNotIn('Khách', str(pages))
        self.assertIn('•••', pages[0]['phone'])
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)
        self.assertEqual(str(WebcakeReportOrder.objects.get().binding.employee_uuid), self.people['LINHTX']['uuid'])

    def test_reread_and_two_shops_never_count_twice(self):
        self.connect(shops=('1021', '2077'))
        self.orders['1021'] = [pos_order(1), pos_order(2, phone='09171000002')]
        self.orders['2077'] = [pos_order(9)]  # same customer, product and day in the other shop
        self.tick(2); self.process()
        accepted = WebcakeReportOrder.objects.filter(state='accepted')
        self.assertEqual(accepted.count(), 2)
        self.assertEqual(WebcakeWebhookInbox.objects.filter(reason='duplicate_auto_excluded').count(), 1)

    def test_ladipage_sent_directly_and_through_pos_is_one_order(self):
        from rest_framework.test import APIClient
        body = {'name': 'Khách', 'phone': '09171000001', 'ads': 'LINHTX', 'product': 'THE ART OF BAKING', 'goi': pos_orders.note_fields(NOTE)['goi'],
                'link': sim_ladipage.PAGES['sach'], 'message_time': f'{self.today:%d/%m/%Y} 00:01:00', 'ladi_form_id': 'FORMSACH'}
        r = APIClient().post(sim_ladipage.URL, body, format='json', HTTP_AUTHORIZATION=self.shared)
        self.assertIn(r.status_code, (200, 202), r.data)
        self.connect()
        self.orders['1021'] = [pos_order(1)]
        self.tick(); self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)

    def test_one_shop_failing_never_stops_the_other(self):
        self.connect(shops=('1021', '2077'))
        self.failing = {'2077'}
        self.orders['1021'] = [pos_order(1)]
        self.tick()
        self.assertEqual(PosShop.objects.get(pk='2077').last_error, 'auth_required')
        self.assertEqual(PosShop.objects.get(pk='1021').last_error, '')
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 1)

    def test_shop_of_another_team_is_refused_and_a_field_change_reads_pages_again(self):
        self.connect()
        PosShop.objects.filter(pk='2077').update(team_uuid=uuid4(), enabled=True)
        r = self.api('patch', team_uuid=self.team, shops=[{'shop_id': '2077', 'enabled': True}])
        self.assertEqual(r.status_code, 409)
        r = self.api('patch', team_uuid=self.team, field_map={'ads': 'ma_mkt'})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNotNone(PosConnection.objects.get().confirmed_at)  # counting goes on
        self.assertEqual(PosConnection.objects.get().preview, [])

    def test_order_without_a_known_ads_code_is_not_revenue(self):
        self.connect()
        self.orders['1021'] = [pos_order(1, note=NOTE.replace('ads: LINHTX', 'ads: '))]
        self.tick(); self.process()
        self.assertFalse(WebcakeReportOrder.objects.filter(state='accepted').exists())

    def test_ladipage_tile_shows_the_shop_and_pos_errors(self):
        self.connect(shops=('1021', '2077'))
        self.failing = {'2077'}
        self.orders['1021'] = [pos_order(1)]
        self.tick(); self.process()
        r = self.client.get('/api/v1/crm/webcake/manage/ladipage/', {'team': self.team})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['pos'], {'shops': 2, 'errors': 1})
        self.assertEqual({p['shop'] for p in r.data['pages'] if p['orders']}, {'Shop PH'})


def real_order(system_id, phone='09171000003', days_ago=0, utm='LINHTX - GREEN KITCHEN - Test 29/5 VD3 Scale 1', campaign='120245125852980278'):
    """Shape of the real EDU LadiPage orders read on dev 28/11 (synthetic values): no note fields, the page link is
    the order's own link, items at 0, the COD amount carries the price."""
    from urllib.parse import urlencode
    order = pos_order(system_id, phone=phone, note='')
    if days_ago:
        order['inserted_at'] = (timezone.now() - timedelta(days=days_ago)).astimezone(dt_timezone.utc).replace(tzinfo=None).isoformat(timespec='seconds')
    order.update({'link': sim_ladipage.PAGES['sach'] + '?' + urlencode({'utm_source': utm, 'utm_medium': 'paid', 'utm_campaign': campaign}),
                  'order_sources_name': '', 'ads_source': 'Facebook', 'order_currency': 'PHP', 'total_price': 0,
                  'money_to_collect': 1299, 'total_price_after_sub_discount': 1299,
                  'items': [{'quantity': 1, 'variation_info': {'name': 'THE ART OF BAKING', 'retail_price': 0}},
                            {'quantity': 1, 'variation_info': {'name': 'GREEN KITCHEN FOR HEALING', 'retail_price': 0}}]})
    return order


class RealShapeTests(sim_ladipage.LadiPageSimulation):
    test_simulation = None

    def test_ads_code_from_utm_and_price_from_cod_amount(self):
        row = pos_orders.preview_row(real_order(1), '1021')
        self.assertEqual((row['reason'], row['ads'], row['amount'], row['currency']), ('', 'LINHTX', '1299', 'PHP'))
        self.assertIn('THE ART OF BAKING', row['product'])

    def test_code_rules(self):
        self.assertEqual(pos_orders.utm_code('https://a.b/x?utm_source=THAOPV-VIT-MICROSOFT%20OFFICE'), 'THAOPV')
        self.assertEqual(pos_orders.utm_code('https://a.b/x?utm_source=LUYENEDU-VIT-CONTENT'), 'LUYENEDU')
        self.assertEqual(pos_orders.utm_code('https://a.b/x?utm_source=B%C3%81NH%20KO%20L%C3%92&utm_campaign=DATNT'), 'DATNT')
        self.assertEqual(pos_orders.utm_code('https://a.b/x?utm_source=%F0%9F%9B%AC2D%20SALE'), '')
        self.assertEqual(pos_orders.utm_code('https://a.b/x'), '')

    def test_note_and_leader_map_still_win(self):
        payload, _ = pos_orders.to_payload(real_order(2) | {'note': 'ma_mkt: TULT'}, '1021', {'ads': 'ma_mkt'})
        self.assertEqual(payload['fields']['radio']['ads'], 'TULT')


class OldOrderTests(PosFlowTests):
    """Only its own test: the inherited PosFlowTests tests run once, in PosFlowTests."""
    test_ladipage_tile_shows_the_shop_and_pos_errors = None
    test_order_without_a_known_ads_code_is_not_revenue = None
    test_shop_of_another_team_is_refused_and_a_field_change_reads_pages_again = None
    test_one_shop_failing_never_stops_the_other = None
    test_ladipage_sent_directly_and_through_pos_is_one_order = None
    test_reread_and_two_shops_never_count_twice = None
    test_key_alone_lists_pages_and_counts_from_today = None
    test_key_is_never_returned_and_needs_leader_of_the_team = None
    def test_old_order_sent_again_is_never_counted_nor_previewed(self):
        self.connect(confirm=False)
        webcake = pos_order(5, note='radio_input_3: LINHTX,\nlink: https://www.hdglab1134.online/banhvaanh?fbclid=x')
        self.orders['1021'] = [real_order(1, days_ago=120), real_order(2, phone='09171000009'), webcake]
        self.tick()
        preview = self.api('get', team=self.team).data['preview']
        shown = [p for p in preview if p['order'] != 'skipped']
        # One row per page: the new order wins over the old one of the same page.
        self.assertEqual([(p['ads'], p['old']) for p in shown], [('LINHTX', False)])
        summary = next(p for p in preview if p['order'] == 'skipped')
        self.assertEqual(summary['skipped'], {'pos_webcake_order': 1})
        self.tick(); self.process()
        accepted = WebcakeReportOrder.objects.filter(state='accepted')
        self.assertEqual(accepted.count(), 1)  # the 4-month-old order never reaches an old month
        self.assertFalse(WebcakeWebhookInbox.objects.filter(payload__display_id=pos_orders.to_payload(real_order(1, days_ago=120), '1021')[0]['display_id']).exists())


class PreviewPagesTests(PosFlowTests):
    """The Leader sees every LadiPage page of the shop, even one that only has old orders (shown, never counted)."""
    for _name in [n for n in dir(PosFlowTests) if n.startswith('test_')]:
        locals()[_name] = None

    def test_page_with_only_old_orders_is_shown_and_never_counted(self):
        self.connect(confirm=False)
        other = real_order(3, days_ago=40)
        other['link'] = other['link'].replace(sim_ladipage.PAGES['sach'], sim_ladipage.PAGES['den-ngu'])
        # User 01/12: the last 30 days are read back and count; older orders (here 50 and 60 days) only show their page.
        self.orders['1021'] = [real_order(1, days_ago=60), other, real_order(2, days_ago=50, phone='09171000008')]
        self.tick()
        shown = [p for p in self.api('get', team=self.team).data['preview'] if p['order'] != 'skipped']
        self.assertEqual(len(shown), 2)
        self.assertTrue(all(p['old'] for p in shown))
        self.assertEqual({p['ads'] for p in shown}, {'LINHTX'})
        tile = self.client.get('/api/v1/crm/webcake/manage/ladipage/', {'team': self.team}).data
        self.assertEqual(len(tile['pages']), 2)  # listed at once, before any order counted
        self.assertTrue(all(p['orders'] == 0 and p['pos']['old'] and p['shop'] == 'Shop PH' for p in tile['pages']))
        self.assertTrue(all(p['pos']['known'] for p in tile['pages']))  # LINHTX is a person of the Team
        self.tick(); self.process()
        self.assertFalse(WebcakeWebhookInbox.objects.exists())


class PageTodayTests(PosFlowTests):
    """User 28/11: the Webcake page table shows the day's orders and sales with the same money rule as LadiPage."""
    for _name in [n for n in dir(PosFlowTests) if n.startswith('test_')]:
        locals()[_name] = None

    def test_same_numbers_as_the_ladipage_table(self):
        from .page_today import today_by_page
        self.connect()
        self.orders['1021'] = [pos_order(1), pos_order(2, phone='09171000002')]
        self.tick(); self.process()
        tile = self.client.get('/api/v1/crm/webcake/manage/ladipage/', {'team': self.team}).data
        page = next(p for p in tile['pages'] if p['orders'])
        self.assertEqual(today_by_page(self.team, [page['page_id']]), {page['page_id']: {'orders': page['orders'], 'sales': page['sales']}})
        self.assertEqual(today_by_page(self.team, []), {})


KEY_B = 'pos_user_' + 'b' * 32
NOTE_B = NOTE.replace('ads: LINHTX', 'ads: BINHB').replace(sim_ladipage.PAGES['sach'], sim_ladipage.PAGES['sofa'])  # Team B's own page
from .pos_sync import discover  # noqa: E402


class MultiTeamPosTests(PosFlowTests):
    """User 01/12: each Team pastes its own POS key - no conflict, each reads its own shops, nothing counted twice.

    Team A (the simulation Team) and Team B each save a key. Key A reads shop 1021 and the shared shop 5000, key B
    reads 2077 and 5000. Synthetic data; pos_client mocked."""
    for _name in [n for n in dir(PosFlowTests) if n.startswith('test_')]:
        locals()[_name] = None

    def setUp(self):
        super().setUp()
        self.team_b = str(uuid4())
        team = {'uuid': self.team_b, 'name': 'Team B', 'code': 'TB'}
        for k in ('teams', 'write_teams', 'webcake_teams'):
            self.ctx[k].append(team)
        self.person_b = {'uuid': str(uuid4()), 'team_uuid': self.team_b, 'code': 'BINHB', 'name': 'Bình', 'webcake_eligible': True}
        self.ctx['employees'].append(self.person_b)
        r = self.client.post(self.base + 'team-configuration/', {'team_uuid': self.team_b}, format='json')
        self.assertIn(r.status_code, (200, 201), r.data)  # Team B's own receiving key (Webcake/LadiPage)
        names = {'1021': 'Shop A', '2077': 'Shop B', '5000': 'Kho chung'}
        reads = {KEY: ['1021', '5000'], KEY_B: ['2077', '5000']}
        patch('crm_domain.pos_client.shops', side_effect=lambda key: [{'shop_id': s, 'name': names[s]} for s in reads[key]]).start()
        self.orders = {'1021': [], '2077': [], '5000': []}

    def save_keys(self):
        for team, key in ((self.team, KEY), (self.team_b, KEY_B)):
            self.assertEqual(self.api('put', team_uuid=team, key=key).status_code, 200)
            while discover(timezone.now()):
                pass

    def test_each_team_reads_its_own_shops_and_a_shared_shop_belongs_to_one_team(self):
        from . import pos_client
        self.save_keys()
        self.assertNotEqual(pos_client.read_key(self.team), pos_client.read_key(self.team_b))  # one private file each
        owner = dict(PosShop.objects.values_list('shop_id', 'team_uuid'))
        self.assertEqual({k: str(v) for k, v in owner.items()}, {'1021': self.team, '5000': self.team, '2077': self.team_b})
        b = self.api('get', team=self.team_b).data
        self.assertIn('5000', b['taken_shops'])  # shown as "Thuộc Team khác", never read twice
        r = self.api('patch', team_uuid=self.team_b, shops=[{'shop_id': '5000', 'enabled': True}])
        self.assertEqual(r.status_code, 409)
        self.assertEqual(str(PosShop.objects.get(pk='5000').team_uuid), self.team)

    def test_orders_go_to_their_own_team_and_same_number_in_two_shops_is_two_orders(self):
        self.save_keys()
        self.orders['1021'] = [pos_order(7)]  # LINHTX, Team A
        self.orders['2077'] = [pos_order(7, phone='09171000077', note=NOTE_B)]  # same POS number, Team B's page
        self.orders['5000'] = [pos_order(8, phone='09171000088', note=NOTE.replace('ads: LINHTX', 'ads: BINHB'))]
        self.tick(); self.process()
        accepted = {(str(o.binding.team_uuid), str(o.binding.employee_uuid)) for o in WebcakeReportOrder.objects.filter(state='accepted')}
        self.assertEqual(accepted, {(self.team, self.people['LINHTX']['uuid']), (self.team_b, self.person_b['uuid'])})
        # The shared shop belongs to Team A: a Team B code there is never Team B revenue; it waits in Cần kiểm tra.
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 2)
        tile_a = self.client.get('/api/v1/crm/webcake/manage/ladipage/', {'team': self.team}).data
        tile_b = self.client.get('/api/v1/crm/webcake/manage/ladipage/', {'team': self.team_b}).data
        self.assertEqual((tile_a['pos']['shops'], tile_b['pos']['shops']), (2, 1))
        self.assertTrue(all(p['shop'] in ('Shop A', 'Kho chung', '') for p in tile_a['pages']))
        self.assertTrue(all(p['shop'] in ('Shop B', '') for p in tile_b['pages']))

    def test_one_team_key_failing_never_stops_the_other(self):
        self.save_keys()
        self.failing = {'1021', '5000'}  # Team A's key lost its shops
        self.orders['2077'] = [pos_order(9, phone='09171000099', note=NOTE_B)]
        self.tick(); self.process()
        self.assertEqual(PosShop.objects.get(pk='1021').last_error, 'auth_required')
        self.assertEqual(PosShop.objects.get(pk='2077').last_error, '')
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted', binding__team_uuid=self.team_b).count(), 1)

    def test_a_page_of_team_a_in_team_b_shop_is_held_never_counted_twice(self):
        # Same rule as Webcake: a page belongs to one Team; another Team's delivery for it waits as page_owner_conflict.
        from .models import WebcakeUnresolvedDelivery
        self.save_keys()
        self.orders['1021'] = [pos_order(1)]
        self.tick(); self.process()
        self.orders['2077'] = [pos_order(2, phone='09171000022', note=NOTE.replace('ads: LINHTX', 'ads: BINHB'))]  # Team A's page
        self.tick(); self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)
        self.assertEqual(list(WebcakeUnresolvedDelivery.objects.values_list('reason', flat=True)), ['page_owner_conflict'])

    def test_a_team_changing_its_key_never_touches_the_other(self):
        self.save_keys()
        self.assertEqual(self.api('put', team_uuid=self.team, key='pos_user_' + 'c' * 32).status_code, 200)
        b = PosConnection.objects.get(pk=self.team_b)
        self.assertEqual(b.key_revision, b.shops_revision)  # Team B is not re-listed
        from . import pos_client
        self.assertEqual(pos_client.read_key(self.team_b), KEY_B)


class PlatformTests(PosFlowTests):
    """ADR-0094 on POS orders: the click id the ad platform adds to the link decides Google or Meta, as for Webcake."""
    for _name in [n for n in dir(PosFlowTests) if n.startswith('test_')]:
        locals()[_name] = None

    def test_click_id_in_the_pos_link_sets_the_platform(self):
        self.connect()
        google = NOTE.replace('fbclid=abc', 'gclid=xyz')
        neither = NOTE.replace('&fbclid=abc', '')
        self.orders['1021'] = [pos_order(1), pos_order(2, phone='09171000002', note=google),
                               pos_order(3, phone='09171000003', note=neither)]
        self.tick()
        got = {r.display_id: r.platform for r in WebcakeWebhookInbox.objects.all()}
        want = {pos_orders.to_payload(pos_order(i), '1021')[0]['display_id']: p for i, p in ((1, 'facebook'), (2, 'google'), (3, ''))}
        self.assertEqual(got, want)  # '' = no click id: the person's job title decides (Ads Google -> GG)


KEY_2 = 'pos_user_' + '2' * 32


class MultiKeyTests(PosFlowTests):
    """User 01/12/2026: a Team pastes several POS account keys ("Thái 1", "Thái 2"); none overwrites another, a shop
    both keys see is read once, and the last 30 days are read back by themselves."""
    for _name in [n for n in dir(PosFlowTests) if n.startswith('test_')]:
        locals()[_name] = None

    def setUp(self):
        super().setUp()
        names = {'1021': 'Shop 1', '2077': 'Shop 2', '5000': 'Kho chung'}
        reads = {KEY: ['1021', '5000'], KEY_2: ['2077', '5000']}
        patch('crm_domain.pos_client.shops', side_effect=lambda key: [{'shop_id': s, 'name': names[s]} for s in reads[key]]).start()
        self.orders = {'1021': [], '2077': [], '5000': []}

    def two_keys(self):
        for key in (KEY, KEY_2):
            r = self.api('put', team_uuid=self.team, key=key)
            self.assertEqual(r.status_code, 200, r.data)
            while discover(timezone.now()):
                pass
        return self.api('get', team=self.team).data

    def test_two_keys_never_overwrite_and_a_shared_shop_is_read_once(self):
        from . import pos_client
        st = self.two_keys()
        self.assertEqual(len(st['keys']), 2)
        first, second = st['keys']
        self.assertEqual((pos_client.read_key(first['id']), pos_client.read_key(second['id'])), (KEY, KEY_2))
        self.assertEqual(first['id'], self.team)  # the first key keeps the file named after the Team
        by_shop = {s['shop_id']: s['key_id'] for s in st['shops']}
        self.assertEqual(by_shop, {'1021': first['id'], '5000': first['id'], '2077': second['id']})  # 5000: first key only
        self.orders['1021'] = [pos_order(1)]
        self.orders['2077'] = [pos_order(2, phone='09171000002', note=NOTE.replace(sim_ladipage.PAGES['sach'], sim_ladipage.PAGES['sofa']))]
        self.orders['5000'] = [pos_order(3, phone='09171000003')]
        self.tick(); self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 3)
        self.assertFalse(KEY in str(st) or KEY_2 in str(st))

    def test_a_shop_turned_on_again_is_read_with_a_key_that_sees_it(self):
        st = self.two_keys()
        self.assertEqual(self.api('patch', team_uuid=self.team, shops=[{'shop_id': '2077', 'enabled': False}]).status_code, 200)
        PosShop.objects.filter(pk='2077').update(key=None)  # e.g. a shop saved before 01/12 while off
        r = self.api('patch', team_uuid=self.team, shops=[{'shop_id': '2077', 'enabled': True}])
        self.assertEqual(next(s['key_id'] for s in r.data['shops'] if s['shop_id'] == '2077'), st['keys'][1]['id'])

    def test_same_key_twice_is_refused_and_a_key_can_be_replaced(self):
        st = self.two_keys()
        self.assertEqual(self.api('put', team_uuid=self.team, key=KEY_2).status_code, 400)  # already there
        new = 'pos_user_' + '9' * 32
        r = self.api('put', team_uuid=self.team, key=new, key_id=st['keys'][1]['id'])
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual([k['key_hint'] for k in r.data['keys']], [KEY[-4:], new[-4:]])  # replaced in place, still 2

    def test_removing_a_key_stops_its_shops_and_keeps_counted_orders(self):
        from . import pos_client
        st = self.two_keys()
        self.orders['2077'] = [pos_order(2, phone='09171000002', note=NOTE.replace(sim_ladipage.PAGES['sach'], sim_ladipage.PAGES['sofa']))]
        self.tick(); self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)
        second = st['keys'][1]['id']
        r = self.client.delete('/api/v1/crm/webcake/manage/pos/?' + urlencode({'team': self.team, 'key_id': second}))
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNone(pos_client.read_key(second))
        self.assertEqual([k['id'] for k in r.data['keys']], [self.team])
        self.assertIsNone(PosShop.objects.get(pk='2077').key_id)
        self.orders['2077'].append(pos_order(4, phone='09171000004', note=NOTE.replace(sim_ladipage.PAGES['sach'], sim_ladipage.PAGES['sofa'])))
        self.tick(); self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)  # nothing read, nothing lost

    def team_started(self, days_ago):
        """The day the Team's CRM report starts (the shared Team key's report day)."""
        from .webcake_test import ZONE
        day = (timezone.now() - timedelta(days=days_ago)).astimezone(ZONE).date().isoformat()
        for pilot in self.c.get('shared_ads_pilots', []):
            pilot['new_employee_report_from'] = day

    def test_last_30_days_are_read_back_older_orders_never(self):
        self.team_started(60)  # the Team has been on CRM for 2 months
        self.two_keys()
        self.orders['1021'] = [real_order(1, days_ago=20), real_order(2, days_ago=45, phone='09171000045')]
        self.tick(); self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)
        self.assertGreater(PosShop.objects.get(pk='1021').cursor_until, timezone.now() - timedelta(minutes=11))  # caught up

    def test_read_back_never_goes_before_the_team_started_on_crm(self):
        self.team_started(10)  # before that day the Team's revenue is the accounting Sheet's
        self.two_keys()
        self.orders['1021'] = [real_order(1, days_ago=5), real_order(2, days_ago=20, phone='09171000020')]
        self.tick(); self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 1)  # the older one is not even queued

    def test_a_key_saved_before_01_12_becomes_the_first_key(self):
        import importlib
        from django.apps import apps
        from . import pos_client
        pos_client.save_key(self.team, KEY)
        PosConnection.objects.create(team_uuid=self.team, key_hint=KEY[-4:], key_revision='r' * 64, shops_revision='r' * 64,
                                     key_saved_at=timezone.now(), confirmed_at=timezone.now(), shops_seen=['1021'])
        PosShop.objects.create(shop_id='1021', name='Shop 1', team_uuid=self.team, enabled=True, cursor_until=timezone.now())
        importlib.import_module('crm_domain.migrations.0061_pos_keys').first_keys(apps, None)
        key = PosKey.objects.get()
        self.assertEqual((str(key.pk), key.key_hint, pos_client.read_key(key.pk)), (self.team, KEY[-4:], KEY))
        shop = PosShop.objects.get(pk='1021')
        self.assertEqual((shop.key_id, shop.cursor_until), (key.pk, None))  # read again from 30 days back
        self.assertLess(key.counts_from, timezone.now() - timedelta(days=29))


class BusyShopTests(PosFlowTests):
    """01/12/2026 (Trend's POS): a window with more updates than one read allows is read in smaller windows."""
    for _name in [n for n in dir(PosFlowTests) if n.startswith('test_')]:
        locals()[_name] = None

    def test_page_limit_reads_smaller_windows_and_never_stops(self):
        from . import pos_sync
        pos_sync._STEPS.clear(); self.addCleanup(pos_sync._STEPS.clear)
        self.connect()
        windows, order = [], pos_order(1)

        def busy(key, shop, start, end, max_pages=200):
            windows.append(end - start)
            if end - start > 3 * 3600:
                raise SyncError('page_limit')
            return [order] if shop == '1021' else []
        patch('crm_domain.pos_client.iter_orders', side_effect=busy).start()
        self.tick(); self.process()
        shop = PosShop.objects.get(pk='1021')
        self.assertEqual(shop.last_error, '')
        self.assertGreater(shop.cursor_until, timezone.now() - timedelta(minutes=11))  # caught up anyway
        self.assertLessEqual(min(windows), 3 * 3600)
        failed = sum(1 for w in windows if w > 3 * 3600)
        self.assertLessEqual(failed, 2 + len(windows) / 5)  # the window that worked is reused: not one failed day read per step
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)


class CodeTableLabelTests(PosFlowTests):
    """01/12/2026 (Trend Ads): a code of the Team's Ads code table (SONDC, ĐAIGG…) is a person's code on the LadiPage
    table, never "không phải mã nhân sự"."""
    for _name in [n for n in dir(PosFlowTests) if n.startswith('test_')]:
        locals()[_name] = None

    def test_code_table_codes_are_known(self):
        from .models import AdsCodeAlias
        AdsCodeAlias.objects.create(team_uuid=self.team, code='ĐAIGG', employee_uuid=self.people['LINHTX']['uuid'], created_by=uuid4())
        self.connect()
        self.orders['1021'] = [real_order(1, days_ago=50, utm='ĐAIGG - VIT - TEST')]
        self.tick()
        page = next(p for p in self.client.get('/api/v1/crm/webcake/manage/ladipage/', {'team': self.team}).data['pages'] if p.get('pos'))
        self.assertEqual((page['pos']['ads'], page['pos']['known']), ('ĐAIGG', True))


class TeamReceiverTests(PosFlowTests):
    """01/12/2026 (Thái Lan): a Team that pastes a POS key before having its own receiving key gets one at once,
    so its POS orders can be written ("Team chưa có khóa nhận đơn" never blocks it)."""
    for _name in [n for n in dir(PosFlowTests) if n.startswith('test_')]:
        locals()[_name] = None

    def test_saving_a_pos_key_creates_the_team_receiving_key(self):
        team = str(uuid4())
        entry = {'uuid': team, 'name': 'Thái Lan', 'code': 'TH'}
        for k in ('teams', 'write_teams', 'webcake_teams'):
            self.ctx[k].append(entry)
        self.assertIsNone(pos_orders.team_config(team))
        self.assertEqual(self.api('put', team_uuid=team, key=KEY).status_code, 200)
        self.assertIsNotNone(pos_orders.team_config(team))
        self.assertTrue(Audit.objects.filter(action='webcake.team_api_created', after__team_uuid=team).exists())
        self.assertEqual(self.api('put', team_uuid=team, key=KEY_2).status_code, 200)  # a second key: no second receiver
        self.assertEqual(Audit.objects.filter(action='webcake.team_api_created', after__team_uuid=team).count(), 1)


class PageLimitEarlyTests(sim_ladipage.LadiPageSimulation):
    test_simulation = None

    def test_a_burst_at_the_smallest_window_is_read_whole(self):
        from . import pos_client
        pages = []

        def get(path, key, query=None):
            pages.append(query['page_number'])
            return {'success': True, 'data': [{'id': query['page_number']}], 'total_pages': pos_client.MAX_PAGES + 5}
        with patch.object(pos_client, '_get', side_effect=get):
            rows = list(pos_client.iter_orders(KEY, '1021', 0, 1, max_pages=None))
        self.assertEqual(len(rows), pos_client.MAX_PAGES + 5)

    def test_too_many_pages_is_known_from_the_first_page(self):
        from . import pos_client
        calls = []

        def get(path, key, query=None):
            calls.append(query['page_number'])
            return {'success': True, 'data': [{'id': 1}], 'total_pages': pos_client.MAX_PAGES + 50}
        with patch.object(pos_client, '_get', side_effect=get), self.assertRaises(SyncError) as raised:
            list(pos_client.iter_orders(KEY, '1021', 0, 1))
        self.assertEqual((str(raised.exception), calls), ('page_limit', [1]))  # one request, not 200


class ReadFromTeamStartTests(PosFlowTests):
    """01/12/2026: updates before the Team's CRM start are never read (they can only be orders that never count)."""
    for _name in [n for n in dir(PosFlowTests) if n.startswith('test_')]:
        locals()[_name] = None

    def test_first_window_starts_at_the_team_start(self):
        from .webcake_test import ZONE
        day = (timezone.now() - timedelta(days=3)).astimezone(ZONE).date()
        for pilot in self.c.get('shared_ads_pilots', []):
            pilot['new_employee_report_from'] = day.isoformat()
        starts = []
        patch('crm_domain.pos_client.iter_orders', side_effect=lambda key, shop, start, end, max_pages=200: starts.append(start) or []).start()
        self.connect()
        self.tick()
        from datetime import datetime, time as dtime
        team_start = datetime.combine(day, dtime.min, ZONE).timestamp()
        self.assertGreaterEqual(min(starts), team_start - 61)  # never weeks before (1 minute overlap allowed)


class FailedShopWaitsTests(PosFlowTests):
    """01/12/2026: a shop catching up that fails is not retried every second (POS would rate-limit CRM)."""
    for _name in [n for n in dir(PosFlowTests) if n.startswith('test_')]:
        locals()[_name] = None

    def test_a_failing_shop_waits_ten_minutes(self):
        from .pos_sync import auto_pos
        self.connect()
        calls = []

        def down(key, shop, start, end, max_pages=200):
            calls.append(shop)
            raise SyncError('upstream_unavailable')
        patch('crm_domain.pos_client.iter_orders', side_effect=down).start()
        PosShop.objects.update(last_started_at=None)
        for _ in range(5):
            auto_pos()
        self.assertEqual(calls.count('1021'), 1)


class PosOrderChangedTests(PosFlowTests):
    """02/12/2026 ("Sửa 2 lỗi đơn POS"): 723 Thái Lan POS orders were stuck at content_conflict: the first read had
    only the Ads code (package filled later), or the sale changed the package (Buy 1 -> Buy 2)."""
    BUY2 = NOTE.replace('goi: Buy 1 BOOK: THE ART OF BAKING = 699 PHP', 'goi: Buy 2 BOOK: THE ART OF BAKING = 1299 PHP')
    EMPTY = NOTE.replace('goi: Buy 1 BOOK: THE ART OF BAKING = 699 PHP + 80 PHP Shipping COD,\n', '').replace('sach: THE ART OF BAKING,\n', '')

    def read(self, note):
        self.orders['1021'] = [pos_order(1, note=note)]
        self.tick(); self.process()
        return WebcakeWebhookInbox.objects.get()

    def test_package_filled_in_later_is_counted(self):
        self.connect()
        first = self.read(self.EMPTY)
        self.assertNotEqual(first.state, 'accepted')
        row = self.read(NOTE)
        self.assertEqual((row.state, row.reason), ('accepted', 'form_submitted'))
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)
        self.assertTrue(Audit.objects.filter(action='webcake_webhook.pos_updated').exists())

    def test_changed_package_before_counting_uses_the_newest(self):
        self.connect()
        WebcakeWebhookInbox.objects.all().delete()
        with patch('crm_domain.webcake_webhook.process_pending'):
            self.orders['1021'] = [pos_order(1)]
            self.tick()  # received, not processed yet
        row = self.read(self.BUY2)
        self.assertEqual(row.state, 'accepted')
        self.assertIn('Buy 2', str(row.payload))
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)

    def test_counted_money_never_changes_silently(self):
        self.connect()
        self.read(NOTE)
        before = WebcakeReportOrder.objects.get(state='accepted')
        row = self.read(self.BUY2)
        self.assertEqual((row.state, row.reason), ('accepted', 'content_conflict'))
        self.assertIn('Buy 1', str(row.payload))
        self.assertEqual(WebcakeReportOrder.objects.get(state='accepted').pk, before.pk)

    def test_a_webhook_cannot_pretend_to_be_pos(self):
        from rest_framework.test import APIClient
        body = {'name': 'Khách', 'phone': '09171000001', 'ads': 'LINHTX', 'product': 'THE ART OF BAKING', 'goi': pos_orders.note_fields(NOTE)['goi'],
                'link': sim_ladipage.PAGES['sach'], 'message_time': f'{self.today:%d/%m/%Y} 00:01:00', 'ladi_form_id': 'FORMX'}
        c = APIClient()
        with patch('crm_domain.webcake_webhook.process_pending'):
            c.post(sim_ladipage.URL, body, format='json', HTTP_AUTHORIZATION=self.shared, HTTP_X_REQUEST_ID='pos-1021')
            c.post(sim_ladipage.URL, {**body, 'goi': pos_orders.note_fields(self.BUY2)['goi']}, format='json',
                   HTTP_AUTHORIZATION=self.shared, HTTP_X_REQUEST_ID='pos-1021')
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual(row.reason, 'content_conflict')
        self.assertFalse(Audit.objects.filter(action='webcake_webhook.pos_updated').exists())

    def test_requeue_old_stuck_orders(self):
        self.connect()
        first = self.read(self.EMPTY)
        # As before the fix: the newer POS version was kept only as evidence, the order stuck.
        from .models import WebcakeDeliveryEvidence
        from .webcake_webhook import digest
        newer = {**first.payload, 'fields': {'radio': {**(first.payload.get('fields') or {}).get('radio', {}), 'goi': 'x'}}}
        WebcakeDeliveryEvidence.objects.create(receipt=first, payload_hash=digest(newer), payload=newer)
        WebcakeWebhookInbox.objects.filter(pk=first.pk).update(reason='content_conflict', next_attempt_at=None)
        accepted = WebcakeWebhookInbox.objects.create(organization_id='o', page_id=uuid4(), display_id='9', team_uuid=first.team_uuid,
                                                      payload={}, payload_hash='h', state='accepted', reason='content_conflict',
                                                      last_trace_id='pos-1021', next_attempt_at=None, last_received_at=timezone.now())
        self.assertEqual(pos_orders.requeue_conflicts(), 1)
        row = WebcakeWebhookInbox.objects.get(pk=first.pk)
        self.assertEqual((row.state, row.reason, row.payload_hash), ('pending', 'received', digest(newer)))
        self.assertEqual(WebcakeWebhookInbox.objects.get(pk=accepted.pk).reason, 'content_conflict')
        self.assertEqual(pos_orders.requeue_conflicts(), 0)


class LongProductNameTests(PosFlowTests):
    """02/12/2026: 173 Thái Lan orders (several books, Thai + English titles) named more than 200 characters; every save
    failed on PostgreSQL (varchar 200) and they stayed at processing_retry. SQLite never checks the length, so the test
    checks it."""
    TITLE = 'คัมภีร์ PATTERN กระโปรงและเสื้อสตรีพื้นฐาน HANDBOOK FOR DRAFTING BASIC WOMEN’S SKIRTS AND TOPS ' * 3

    def test_order_with_a_product_name_over_200_characters_is_counted(self):
        from . import webcake_form_mapping
        real = webcake_form_mapping.normalize

        def long_name(*args, **kwargs):
            result = real(*args, **kwargs)
            if result.get('product'):
                result['product'] = self.TITLE  # as the Thái Lan mapping named it
            return result
        self.assertGreater(len(self.TITLE), 200)
        self.connect()
        self.orders['1021'] = [pos_order(1)]
        with patch.object(webcake_form_mapping, 'normalize', side_effect=long_name):
            self.tick(); self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual(row.state, 'accepted', row.reason)
        self.assertEqual(row.product, self.TITLE[:200])
        self.assertEqual(row.normalized['product'], self.TITLE)  # the full name stays for reports and mapping
        from .models import OrderLine
        self.assertTrue(all(len(p) <= 200 for p in OrderLine.objects.values_list('product', flat=True)))
