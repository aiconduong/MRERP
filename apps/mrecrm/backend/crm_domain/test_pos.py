"""ADR-0111: LadiPage orders read from Pancake POS. POS is never called: pos_client is mocked (synthetic data)."""
import copy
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
        # ADR-0127: a nickname (not a code) is read as the order's code: '🛬2D SALE' -> '2D'.
        self.assertEqual(pos_orders.utm_code('https://a.b/x?utm_source=%F0%9F%9B%AC2D%20SALE'), '2D')
        self.assertEqual(pos_orders.utm_code('https://a.b/x'), '')

    def test_nickname_rules(self):
        """ADR-0127 (03/12/2026): nicknames read on the Thai and Malaysia links."""
        from urllib.parse import quote
        for source, code in [('187👘77', '187'), ('🌀may', 'MAY'), ('4Dtu01', '4DTU01'), ('H1', 'H1'), ('⚠️50 xịt', '50'),
                             ('2113', '2113'), ('Nhóm quảng cáo Doanh số', 'NHÓM'), ('TIENHOC-VIT-x', 'TIENHOC'),
                             ('x', ''), ('🍎', ''), ('', '')]:
            self.assertEqual(pos_orders.utm_code('https://a.b/x?utm_source=' + quote(source)), code, source)
        # A code in utm_campaign still wins over a nickname in utm_source (unchanged rule).
        self.assertEqual(pos_orders.utm_code('https://a.b/x?utm_source=187&utm_campaign=DATNT'), 'DATNT')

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


def cod_order(system_id, currency, amount, phone='09171000005'):
    """Real Thai/Malaysia POS shape (03/12/2026): no price in the note, the COD amount in the shop currency."""
    order = real_order(system_id, phone=phone)
    order.update({'order_currency': currency, 'money_to_collect': amount, 'total_price_after_sub_discount': amount})
    return order


class PosMinorUnitTests(sim_ladipage.LadiPageSimulation):
    """03/12/2026 ("Sửa và tính lại"): THB and MYR POS shops give money in 1/100. Checked against the accounting
    Sheets: ฿1099 came as 109900, ฿470 as 47000, RM55 as 5500. PHP shops (Trend) give whole pesos."""
    test_simulation = None

    def test_thb_and_myr_are_read_in_whole_units_php_unchanged(self):
        for currency, raw, shown in [('THB', 47000, '470'), ('THB', 109950, '1099.5'), ('MYR', 5500, '55'),
                                     ('MYR', 6000.0, '60'), ('PHP', 1299, '1299')]:
            row = pos_orders.preview_row(cod_order(1, currency, raw), '1021')
            self.assertEqual((row['amount'], row['currency']), (shown, currency), (currency, raw))
            payload, _ = pos_orders.to_payload(cod_order(1, currency, raw), '1021')
            self.assertTrue(payload['fields']['radio']['goi'].endswith(f'= {shown} {currency} + Free Shipping'))


class FixPosMinorUnitsTests(PosFlowTests):
    """The one-off correction of the orders read before the fix: every place that keeps the money, once."""
    test_ladipage_tile_shows_the_shop_and_pos_errors = None
    test_order_without_a_known_ads_code_is_not_revenue = None
    test_shop_of_another_team_is_refused_and_a_field_change_reads_pages_again = None
    test_one_shop_failing_never_stops_the_other = None
    test_ladipage_sent_directly_and_through_pos_is_one_order = None
    test_reread_and_two_shops_never_count_twice = None
    test_key_alone_lists_pages_and_counts_from_today = None
    test_key_is_never_returned_and_needs_leader_of_the_team = None

    def setUp(self):
        super().setUp()
        from .management.commands import fix_pos_minor_units as command
        self.command = command
        self.addCleanup(setattr, command, 'OLD_READER_UNTIL', command.OLD_READER_UNTIL)

    def old_read(self):
        """A read by the reader before the fix (money in 1/100), which is then stopped."""
        with patch('crm_domain.pos_orders.MINOR_UNITS', {}):
            self.tick(); self.process()
        self.command.OLD_READER_UNTIL = timezone.now()

    def run_fix(self, *args):
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        call_command('fix_pos_minor_units', '--team', self.team, '--from', str(self.today), *args, stdout=out)
        return out.getvalue()

    def test_counted_thb_order_is_corrected_everywhere_once_and_a_reread_is_not_a_conflict(self):
        from .models import WebcakeSourceOrder
        self.connect()
        self.orders['1021'] = [cod_order(1, 'THB', 47000), cod_order(2, 'PHP', 1299, phone='09171000006')]
        self.old_read()
        thb = WebcakeReportOrder.objects.get(currency='THB')
        self.assertEqual((thb.state, thb.amount), ('accepted', 47000))
        dry = self.run_fix()
        self.assertIn('1 đơn', dry)
        self.assertEqual(WebcakeReportOrder.objects.get(pk=thb.pk).amount, 47000)  # dry run writes nothing
        self.run_fix('--commit')
        report = WebcakeReportOrder.objects.get(pk=thb.pk)
        self.assertEqual((report.state, report.amount, report.revision), ('accepted', 470, thb.revision + 1))
        source = WebcakeSourceOrder.objects.get(pk=report.source_id)
        self.assertEqual(str(source.details['normalized']['amount']), '470')
        row = WebcakeWebhookInbox.objects.get(normalized__currency='THB')
        self.assertTrue(row.payload['fields']['radio']['goi'].endswith('= 470 THB + Free Shipping'))
        self.assertEqual(str(row.normalized['amount']), '470')
        self.assertEqual(WebcakeReportOrder.objects.get(currency='PHP').amount, 1299)  # PHP never touched
        self.run_fix('--commit')
        self.assertEqual(WebcakeReportOrder.objects.get(pk=thb.pk).amount, 470)  # a second run changes nothing
        self.tick(); self.process()  # the fixed reader reads the same order again
        row.refresh_from_db()
        self.assertEqual((row.state, row.reason), ('accepted', 'form_submitted'))
        self.assertEqual(WebcakeReportOrder.objects.get(pk=thb.pk).amount, 470)

    def test_closed_month_is_refused(self):
        from django.core.management import CommandError, call_command
        with self.assertRaises(CommandError):
            call_command('fix_pos_minor_units', '--team', self.team, '--from', '2020-01-01')

    def test_closed_month_runs_only_with_the_approval_flag(self):
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()  # 03/12/2026 (user: "Sửa cả tháng 11")
        call_command('fix_pos_minor_units', '--team', self.team, '--from', '2020-01-01', '--allow-closed-month', stdout=out)
        self.assertIn('Tổng: 0 đơn', out.getvalue())

    def test_conflict_made_only_by_the_whole_unit_reread_is_cleared_a_real_change_stays(self):
        """Malaysia 28–30/11: the fixed reader read counted orders again in whole units before they were corrected and
        marked them content_conflict. Once the order equals the newest POS read it is no conflict; a sale that changed
        the package on POS (฿470 -> ฿940) still is, and its counted money is not changed silently."""
        self.connect()
        kept = cod_order(1, 'THB', 47000)  # built once: inserted_at is in seconds, a rebuild may land in the next second
        self.orders['1021'] = [kept, cod_order(3, 'THB', 47000, phone='09171000007')]
        self.old_read()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted', amount=47000).count(), 2)
        self.orders['1021'] = [copy.deepcopy(kept), cod_order(3, 'THB', 94000, phone='09171000007')]
        self.tick(); self.process()  # the fixed reader, before the correction ran
        rows = list(WebcakeWebhookInbox.objects.filter(normalized__currency='THB').order_by('pk'))
        self.assertEqual([(r.state, r.reason) for r in rows], [('accepted', 'content_conflict')] * 2)
        self.assertIn('1 đơn bỏ "nội dung khác"', self.run_fix())
        self.run_fix('--commit')
        newest = lambda r: r.deliveries.order_by('-pk').first().payload['fields']['radio']['goi']
        changed, same = sorted((WebcakeWebhookInbox.objects.get(pk=r.pk) for r in rows), key=lambda r: '= 470 ' in newest(r))
        self.assertIn('= 940 THB', newest(changed))
        self.assertEqual((same.state, same.reason), ('accepted', 'form_submitted'))
        self.assertEqual((changed.state, changed.reason), ('accepted', 'content_conflict'))
        self.assertEqual(sorted(WebcakeReportOrder.objects.values_list('amount', flat=True)), [470, 470])
        self.tick(); self.process()  # reading again changes nothing
        self.assertEqual(WebcakeWebhookInbox.objects.get(pk=same.pk).reason, 'form_submitted')
    def test_an_order_read_after_the_fix_is_never_divided_again(self):
        """03/12 Thai dry run: orders read by the fixed reader (฿66 as '= 66 THB') matched the text and would have been
        divided a second time. Only a payload read by the old reader is corrected."""
        self.connect()
        self.old_read()  # nothing yet: the reader before the fix stops here
        self.orders['1021'] = [cod_order(1, 'THB', 47000)]
        self.tick(); self.process()
        self.assertEqual(WebcakeReportOrder.objects.get().amount, 470)
        self.assertIn('Tổng: 0 đơn', self.run_fix('--commit'))
        self.assertEqual(WebcakeReportOrder.objects.get().amount, 470)


class NicknameTests(PosFlowTests):
    """ADR-0127 (user 03/12/2026: "theo cả bảng biệt danh"): a nickname on the link counts the order for the Team under
    "Nhân sự mới · NICKNAME"; orders dropped before the rule are checked again once, this month only."""
    test_ladipage_tile_shows_the_shop_and_pos_errors = None
    test_order_without_a_known_ads_code_is_not_revenue = None
    test_shop_of_another_team_is_refused_and_a_field_change_reads_pages_again = None
    test_one_shop_failing_never_stops_the_other = None
    test_ladipage_sent_directly_and_through_pos_is_one_order = None
    test_reread_and_two_shops_never_count_twice = None
    test_key_alone_lists_pages_and_counts_from_today = None
    test_key_is_never_returned_and_needs_leader_of_the_team = None

    def run_cmd(self, *args, start=None):
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        call_command('apply_utm_nicknames', '--team', self.team, '--from', start or str(self.today), *args, stdout=out)
        return out.getvalue()

    def test_dropped_order_with_a_nickname_counts_under_it_once_and_a_new_one_at_once(self):
        self.connect()
        self.orders['1021'] = [real_order(1, utm='187👘77 - Kem', campaign='x'),
                               real_order(2, phone='09171000011', utm='', campaign='x')]
        with patch('crm_domain.pos_orders.nickname', return_value=''):  # as before the rule
            self.tick(); self.process()
        # in the orders' own order (a UUID pk is random)
        rows = [WebcakeWebhookInbox.objects.get(display_id=pos_orders.to_payload(o, '1021')[0]['display_id']) for o in self.orders['1021']]
        self.assertEqual([(r.state, r.reason) for r in rows], [('excluded', 'ads_code_missing_excluded')] * 2)
        self.assertIn('Tổng: 1 đơn (chạy thử', self.run_cmd())
        self.assertEqual(WebcakeWebhookInbox.objects.filter(state='excluded').count(), 2)  # dry run writes nothing
        self.assertIn('Đã đưa 1 đơn', self.run_cmd('--commit'))
        self.process()
        report = WebcakeReportOrder.objects.get()
        self.assertEqual((report.state, report.binding.attribution_key), ('accepted', 'code:187'))
        no_link_name = WebcakeWebhookInbox.objects.get(pk=rows[1].pk)
        self.assertEqual(no_link_name.reason, 'ads_code_missing_excluded')  # a link with no nickname stays dropped
        self.assertIn('Tổng: 0 đơn', self.run_cmd('--commit'))  # once
        self.tick(); self.process()  # the POS reader reads the same order again: no change, no conflict
        self.assertEqual(WebcakeWebhookInbox.objects.get(pk=rows[0].pk).reason, report.reason)
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)
        self.orders['1021'].append(real_order(3, phone='09171000012', utm='🌀may', campaign='x'))
        self.tick(); self.process()  # a new order with a nickname counts at once
        self.assertEqual(sorted(WebcakeReportOrder.objects.filter(state='accepted').values_list('binding__attribution_key', flat=True)),
                         ['code:187', 'code:MAY'])

    def test_closed_month_is_refused(self):
        from django.core.management import CommandError
        with self.assertRaises(CommandError):
            self.run_cmd(start='2020-01-01')


class MarketerRuleTests(sim_ladipage.LadiPageSimulation):
    """ADR-0130 (user 03/12/2026: "Làm đi", "không xóa setting hiện tại, coi như là thêm 1 lớp filter"): the Thai Sheet
    takes the person from the POS order's marketer (the Ads person POS assigned), not from the link. A code written in
    the marketer's name (TATDAT in 'Nguyễn Tất Đạt TATDAT ADS GG THÁI LAN') is the order's Ads code; the form's own Ads
    field still comes first and the link rule stays when the marketer name has no code."""
    test_simulation = None

    def test_code_in_the_marketer_name(self):
        for name, code in [('Nguyễn Tất Đạt TATDAT ADS GG THÁI LAN', 'TATDAT'), ('BHANH -  FB ADS THÁI LAN', 'BHANH'),
                           ('TIENHOC FB ADS THÁI LAN ', 'TIENHOC'), ('Công Mạnh MANHLC ADS FB THÁI LAN', 'MANHLC'),
                           ('DLINH FB Ads Thái', 'DLINH'), ('THANHPV', 'THANHPV'), ('Công TRANCONG ADS GG THÁI LAN', 'TRANCONG'),
                           ('Hưng Minh', ''), ('Trần Thị Nguyện', ''), ('Adam Stepien ', ''), ('B Nguyễn Huy Dương', ''),
                           ('DavidVanh', ''), ('Đại ĐAIGG ADS', 'ĐAIGG'),('ADS FB THÁI LAN', ''), ('TATDAT TRANHUY ADS', ''), ('', '')]:
            self.assertEqual(pos_orders.marketer_code({'marketer': {'id': 'm', 'name': name}}), code, name)
        self.assertEqual(pos_orders.marketer_code({}), '')
        self.assertEqual(pos_orders.marketer_code({'marketer': 'TATDAT'}), '')  # not the POS shape: ignored

    def test_marketer_comes_after_the_form_and_before_the_link(self):
        m = {'marketer': {'id': 'm', 'name': 'Nguyễn Tất Đạt TATDAT ADS GG THÁI LAN'}}
        payload, _ = pos_orders.to_payload(real_order(1, utm='SS2', campaign='x') | m, '1021')
        self.assertEqual(payload['fields']['radio']['ads'], 'TATDAT')
        payload, _ = pos_orders.to_payload(real_order(2) | {'note': 'ma_mkt: TULT'} | m, '1021', {'ads': 'ma_mkt'})
        self.assertEqual(payload['fields']['radio']['ads'], 'TULT')  # the form's Ads field still decides
        payload, _ = pos_orders.to_payload(real_order(3, utm='187👘77', campaign='x') | {'marketer': {'name': 'Hưng Minh'}}, '1021')
        self.assertEqual(payload['fields']['radio']['ads'], '187')  # no code in the marketer: the link rule, unchanged
        payload, _ = pos_orders.to_payload(real_order(4, utm='', campaign='x') | m, '1021')
        self.assertEqual(payload['fields']['radio']['ads'], 'TATDAT')  # a link with no code at all


class MarketerFlowTests(PosFlowTests):
    """ADR-0130: what changes for orders CRM already has when the marketer rule starts."""
    test_ladipage_tile_shows_the_shop_and_pos_errors = None
    test_order_without_a_known_ads_code_is_not_revenue = None
    test_shop_of_another_team_is_refused_and_a_field_change_reads_pages_again = None
    test_one_shop_failing_never_stops_the_other = None
    test_ladipage_sent_directly_and_through_pos_is_one_order = None
    test_reread_and_two_shops_never_count_twice = None
    test_key_alone_lists_pages_and_counts_from_today = None
    test_key_is_never_returned_and_needs_leader_of_the_team = None
    M = {'marketer': {'id': 'm', 'name': 'Nguyễn Tất Đạt TATDAT ADS GG THÁI LAN'}}

    def run_cmd(self, *args, start=None):
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        call_command('apply_pos_marketers', '--team', self.team, '--from', start or str(self.today), *args, stdout=out)
        return out.getvalue()

    def test_counted_order_read_again_keeps_its_person_and_is_never_a_conflict(self):
        self.connect()
        self.orders['1021'] = [real_order(1, utm='SS2', campaign='x') | self.M]
        with patch('crm_domain.pos_orders.marketer_code', return_value=''):  # as before the rule
            self.tick(); self.process()
        before = WebcakeReportOrder.objects.get(state='accepted')
        self.assertEqual(before.binding.attribution_key, 'code:SS2')
        self.tick(); self.process()  # the POS reader reads it again with the rule on
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual((row.state, row.reason), ('accepted', before.reason))
        self.assertEqual(row.payload['fields']['radio']['ads'], 'SS2')
        after = WebcakeReportOrder.objects.get(state='accepted')
        self.assertEqual((after.pk, after.binding_id, after.revision), (before.pk, before.binding_id, before.revision))

    def test_counted_order_with_another_change_is_still_a_conflict(self):
        self.connect()
        self.orders['1021'] = [real_order(1, utm='SS2', campaign='x') | self.M]
        with patch('crm_domain.pos_orders.marketer_code', return_value=''):
            self.tick(); self.process()
        self.orders['1021'] = [real_order(1, utm='SS2', campaign='x') | self.M | {'money_to_collect': 2599}]
        self.tick(); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'content_conflict')

    def test_dropped_order_is_checked_again_new_orders_at_once(self):
        self.connect()
        self.orders['1021'] = [real_order(1, utm='', campaign='x') | self.M]
        with patch('crm_domain.pos_orders.marketer_code', return_value=''):
            self.tick(); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'ads_code_missing_excluded')
        out = self.run_cmd()
        self.assertIn('Tổng: 1 đơn', out); self.assertIn('chạy thử', out)
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'ads_code_missing_excluded')  # dry run writes nothing
        self.assertIn('Đã đọc lại 1 đơn', self.run_cmd('--commit'))
        self.process()
        self.assertEqual(WebcakeReportOrder.objects.get(state='accepted').binding.attribution_key, 'code:TATDAT')
        self.assertIn('Tổng: 0 đơn', self.run_cmd())  # once
        self.orders['1021'].append(real_order(2, phone='09171000021', utm='TEST1', campaign='x') | self.M)
        self.tick(); self.process()
        self.assertEqual(sorted(WebcakeReportOrder.objects.filter(state='accepted').values_list('binding__attribution_key', flat=True)),
                         ['code:TATDAT', 'code:TATDAT'])

    def test_counted_orders_are_only_listed(self):
        self.connect()
        self.orders['1021'] = [real_order(1, utm='SS2', campaign='x') | self.M]
        with patch('crm_domain.pos_orders.marketer_code', return_value=''):
            self.tick(); self.process()
        out = self.run_cmd('--commit')
        self.assertIn('Đã tính, chưa đổi: SS2 → TATDAT 1', out)
        self.assertEqual(WebcakeReportOrder.objects.get(state='accepted').binding.attribution_key, 'code:SS2')

    def test_closed_month_is_refused(self):
        from django.core.management import CommandError
        with self.assertRaises(CommandError):
            self.run_cmd(start='2020-01-01')


class CampaignFlowTests(PosFlowTests):
    """ADR-0133: the Team's own Google/Facebook campaign in the link names the order's person, before the POS marketer."""
    test_ladipage_tile_shows_the_shop_and_pos_errors = None
    test_order_without_a_known_ads_code_is_not_revenue = None
    test_shop_of_another_team_is_refused_and_a_field_change_reads_pages_again = None
    test_one_shop_failing_never_stops_the_other = None
    test_ladipage_sent_directly_and_through_pos_is_one_order = None
    test_reread_and_two_shops_never_count_twice = None
    test_key_alone_lists_pages_and_counts_from_today = None
    test_key_is_never_returned_and_needs_leader_of_the_team = None
    M = {'marketer': {'id': 'm', 'name': 'Nguyễn Tất Đạt TATDAT ADS GG THÁI LAN'}}

    def setUp(self):
        super().setUp()
        from .models import GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection
        pos_orders._campaigns.clear(); self.addCleanup(pos_orders._campaigns.clear)
        self.google = GoogleAdsConnection.objects.create(team_uuid=self.team, source_id='gteam-pos0133abcd', source_revision='r' * 64, mcc_id='1234567890')
        account = GoogleAdsAccount.objects.create(connection=self.google, customer_id='3333333333', name='MRE', currency='USD', timezone='Asia/Bangkok')
        for cid, name in (('777', 'LINHTX - GG - BOOKS - C1'), ('888', 'VIETANH - GG - MY - C2'), ('999', 'Search brand')):
            GoogleAdsCampaignDay.objects.create(account=account, campaign_id=cid, name=name, status='ENABLED', date=self.today,
                                                cost_micros=1_000_000, currency='USD', source_revision='r' * 64, fetched_at=timezone.now())

    def order(self, n, campaign_id, utm='SS2', **extra):
        order = real_order(n, phone=f'0917100{n:04d}', utm=utm, campaign='x') | self.M | extra
        order['link'] += '&gad_campaignid=' + campaign_id
        return order

    def run_cmd(self, *args):
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        with patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
            call_command('apply_pos_campaigns', '--team', self.team, '--from', str(self.today), *args, stdout=out)
        return out.getvalue()

    def test_campaign_code_reads_only_the_teams_own_campaigns(self):
        link = sim_ladipage.PAGES['sach'] + '?gad_campaignid='
        self.assertEqual(pos_orders.campaign_code(self.team, link + '777'), 'LINHTX')
        self.assertEqual(pos_orders.campaign_code(self.team, link + '999'), '')  # a name with no code
        self.assertEqual(pos_orders.campaign_code(self.team, link + '123'), '')  # not read by CRM
        self.assertEqual(pos_orders.campaign_code(str(uuid4()), link + '777'), '')  # another Team's campaign
        self.assertEqual(pos_orders.campaign_code(None, link + '777'), '')
        self.assertEqual(pos_orders.campaign_code(self.team, link + '777&gad_campaignid=888'), '')  # two campaigns

    def test_facebook_campaign_and_ad_in_the_link(self):
        from .models import CampaignAccount, CampaignConnection, CampaignDay, CampaignReset, WebcakeAdsIdentity
        fb = CampaignConnection.objects.create(team_uuid=self.team)
        account = CampaignAccount.objects.create(connection=fb, account_id='act_1', name='FB', currency='USD', timezone='Asia/Bangkok')
        reset = CampaignReset.objects.create(account=account, revision=1, actor_uuid=uuid4(), date_from=self.today, date_to=self.today,
                                             status='done', currency='USD', timezone='Asia/Bangkok')
        CampaignDay.objects.create(reset=reset, campaign_id='120001', name='DUONG - FB - C1', source_status='ACTIVE',
                                   date=self.today, spend=1, basis='name')
        WebcakeAdsIdentity.objects.create(key='ad:5550', evidence={'campaign_id': '120001'}, expires_at=timezone.now())
        page = sim_ladipage.PAGES['sach'] + '?'
        self.assertEqual(pos_orders.campaign_code(self.team, page + 'utm_campaign=120001'), 'DUONG')
        self.assertEqual(pos_orders.campaign_code(self.team, page + 'utm_campaign=SS2&utm_content=5550'), 'DUONG')

    def test_new_order_follows_the_campaign_before_the_marketer_and_the_form_still_first(self):
        self.connect()
        self.orders['1021'] = [self.order(1, '777'), self.order(2, '123'), self.order(3, '888')]
        self.tick(); self.process()
        keys = sorted(WebcakeReportOrder.objects.filter(state='accepted').values_list('binding__attribution_key', flat=True))
        self.assertEqual(keys, sorted(['employee:' + self.people['LINHTX']['uuid'], 'code:TATDAT', 'code:VIETANH']))
        self.assertEqual(pos_orders.to_delivery(self.order(4, '777', note='ads: DUONG'), '1021', team=self.team)[0]['ads'], 'DUONG')

    def count_before_the_rule(self, *orders):
        self.connect()
        self.orders['1021'] = list(orders)
        with patch('crm_domain.pos_orders.campaign_code', return_value=''):  # as before the rule
            self.tick(); self.process()
        self.assertEqual(set(WebcakeReportOrder.objects.values_list('binding__attribution_key', flat=True)), {'code:TATDAT'})

    def test_counted_orders_move_to_the_campaigns_person_once_with_an_audit(self):
        from .models import Order
        self.count_before_the_rule(self.order(1, '777'), self.order(2, '888'))
        before = {r.pk: (r.amount, r.date, r.revision) for r in WebcakeReportOrder.objects.all()}
        self.tick(); self.process()  # the POS reader with the rule on keeps counted orders where they are
        self.assertEqual(set(WebcakeWebhookInbox.objects.values_list('state', flat=True)), {'accepted'})
        self.assertNotIn('content_conflict', set(WebcakeWebhookInbox.objects.values_list('reason', flat=True)))
        out = self.run_cmd()
        self.assertIn('TATDAT → LINHTX 1', out); self.assertIn('TATDAT → VIETANH 1', out); self.assertIn('chạy thử', out)
        self.assertEqual(set(WebcakeReportOrder.objects.values_list('binding__attribution_key', flat=True)), {'code:TATDAT'})
        self.assertIn('đã chuyển 2 đơn', self.run_cmd('--commit'))
        after = {r.binding.attribution_key: r for r in WebcakeReportOrder.objects.all()}
        linh = after['employee:' + self.people['LINHTX']['uuid']]
        self.assertEqual((linh.amount, linh.date, linh.revision), (before[linh.pk][0], before[linh.pk][1], before[linh.pk][2] + 1))
        self.assertEqual(Order.objects.get(pk=linh.order_id).employee_name, 'Linh')
        self.assertEqual(Order.objects.get(pk=after['code:VIETANH'].order_id).employee_name, 'Chưa nhận diện · VIETANH')
        self.assertEqual(Audit.objects.filter(action='pos_campaign.moved').count(), 2)
        self.assertIn('0 đơn chuyển người', self.run_cmd('--commit'))  # once
        self.tick(); self.process()  # read again: same order, nothing moves back
        self.assertEqual(set(r.binding.attribution_key for r in WebcakeReportOrder.objects.all()), set(after))
        self.assertNotIn('content_conflict', set(WebcakeWebhookInbox.objects.values_list('reason', flat=True)))

    def test_code_held_through_the_teams_code_table_moves_to_that_person(self):
        from .models import AdsCodeAlias, Order
        AdsCodeAlias.objects.create(team_uuid=self.team, code='VIETANH', employee_uuid=self.people['DUONG']['uuid'], created_by=uuid4())
        self.count_before_the_rule(self.order(2, '888'))
        self.assertIn('đã chuyển 1 đơn', self.run_cmd('--commit'))
        report = WebcakeReportOrder.objects.get()
        self.assertEqual(report.binding.attribution_key, 'employee:' + self.people['DUONG']['uuid'])
        self.assertEqual(Order.objects.get(pk=report.order_id).employee_name, 'Dương')

    def test_counted_order_with_another_change_or_a_review_is_never_moved(self):
        self.count_before_the_rule(self.order(1, '777'), self.order(2, '888'))
        second = pos_orders.to_payload(self.order(2, '888'), '1021')[0]['display_id']
        WebcakeWebhookInbox.objects.filter(display_id=second).update(review_decision='include')
        self.orders['1021'][0] = self.order(1, '777', money_to_collect=2599)
        out = self.run_cmd('--commit')
        self.assertIn('đơn có thay đổi khác nên giữ nguyên: TATDAT → LINHTX 1', out)
        self.assertIn('Người duyệt đã quyết, giữ nguyên: 1 đơn', out)
        self.assertEqual(set(WebcakeReportOrder.objects.values_list('binding__attribution_key', flat=True)), {'code:TATDAT'})
        self.assertFalse(Audit.objects.filter(action='pos_campaign.moved').exists())

    def test_closed_month_is_refused(self):
        from django.core.management import CommandError, call_command
        with self.assertRaises(CommandError):
            call_command('apply_pos_campaigns', '--team', self.team, '--from', '2020-01-01')


class PosCanceledTests(PosFlowTests):
    """ADR-0134 (user 04/12/2026, "Đồng ý, làm đi"): an order canceled on POS is no revenue and needs no review; an order
    still new on POS (no price yet) keeps waiting and counts by itself once the sale sets the price. Counted money never
    changes silently."""
    test_ladipage_tile_shows_the_shop_and_pos_errors = None
    test_order_without_a_known_ads_code_is_not_revenue = None
    test_shop_of_another_team_is_refused_and_a_field_change_reads_pages_again = None
    test_one_shop_failing_never_stops_the_other = None
    test_ladipage_sent_directly_and_through_pos_is_one_order = None
    test_reread_and_two_shops_never_count_twice = None
    test_key_alone_lists_pages_and_counts_from_today = None
    test_key_is_never_returned_and_needs_leader_of_the_team = None
    def order(self, status, priced=True):
        # Like the held Thái Lan/Malaysia orders: while the sale has not set the price, POS money is 0.
        return real_order(1) | {'status': status, **({} if priced else {'money_to_collect': 0, 'total_price_after_sub_discount': 0})}

    def read(self, status, priced=True):
        self.orders['1021'] = [self.order(status, priced)]
        self.tick(); self.process()
        return WebcakeWebhookInbox.objects.get()

    def held(self):
        """A priceless order read, held as the Thái Lan/Malaysia ones are (EDU's book rule would drop it instead)."""
        waiting = self.read(0, priced=False)
        self.assertNotEqual(waiting.state, 'accepted')
        self.assertNotEqual(waiting.reason, 'pos_canceled')
        WebcakeWebhookInbox.objects.update(state='pending', reason='currency_unverified', next_attempt_at=None)
        return WebcakeWebhookInbox.objects.get()

    def test_canceled_order_is_excluded_without_review(self):
        self.connect()
        row = self.read(6)
        self.assertEqual((row.state, row.reason), ('excluded', 'pos_canceled'))
        self.assertFalse(WebcakeReportOrder.objects.filter(state='accepted').exists())
        self.assertTrue(Audit.objects.filter(action='webcake_webhook.decision', after__reason='pos_canceled').exists())

    def test_order_waiting_for_a_price_stays_then_canceled_is_excluded(self):
        self.connect()
        self.held()
        row = self.read(6, priced=False)
        self.assertEqual((row.state, row.reason), ('excluded', 'pos_canceled'))

    def test_order_waiting_for_a_price_counts_once_priced(self):
        self.connect()
        self.held()
        self.assertEqual(self.read(1).state, 'accepted')

    def test_counted_order_canceled_later_is_left_alone(self):
        self.connect()
        self.assertEqual(self.read(0).state, 'accepted')
        before = WebcakeReportOrder.objects.get(state='accepted')
        row = self.read(6)
        self.assertEqual(row.state, 'accepted')
        self.assertEqual(WebcakeReportOrder.objects.get(state='accepted').pk, before.pk)

    def test_a_webhook_cannot_send_the_pos_canceled_status(self):
        from .webcake_webhook import receive
        from types import SimpleNamespace
        self.connect()
        payload, _ = pos_orders.to_payload(self.order(6), '1021', team=self.team)
        self.assertEqual(payload['status'], pos_orders.CANCELED)
        config = pos_orders.team_config(self.team)
        receive(SimpleNamespace(headers={'X-Request-ID': 'pos-1021'}, data=payload), config, payload)
        self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertNotEqual(row.reason, 'pos_canceled')
        self.assertNotEqual(row.payload.get('status'), pos_orders.CANCELED)

    def run_cmd(self, *args):
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        call_command('apply_pos_canceled', '--team', self.team, '--from', str(self.today), *args, stdout=out)
        return out.getvalue()

    def test_command_excludes_held_orders_canceled_since(self):
        self.connect()
        self.held()
        self.orders['1021'] = [self.order(6, priced=False)]
        with patch('crm_domain.webcake_webhook.process_pending'):
            out = self.run_cmd()
        self.assertIn('Đã hủy trên POS: 1', out)
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'currency_unverified')  # dry run writes nothing
        self.run_cmd('--commit'); self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual((row.state, row.reason), ('excluded', 'pos_canceled'))
        self.assertIn('Đã hủy trên POS: 0', self.run_cmd())


class PosUpdateTests(CampaignFlowTests):
    """ADR-0137: a counted POS order the sale changed on POS afterwards is counted again from its newest version."""
    test_campaign_code_reads_only_the_teams_own_campaigns = None
    test_facebook_campaign_and_ad_in_the_link = None
    test_new_order_follows_the_campaign_before_the_marketer_and_the_form_still_first = None
    test_counted_orders_move_to_the_campaigns_person_once_with_an_audit = None
    test_counted_order_with_another_change_or_a_review_is_never_moved = None
    test_code_held_through_the_teams_code_table_moves_to_that_person = None

    def run_cmd(self, *args):
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        with patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
            call_command('apply_pos_updates', '--team', self.team, '--from', str(self.today), *args, stdout=out)
        return out.getvalue()

    def changed(self, order, **extra):
        return dict(order) | extra  # the same POS order (same creation time), edited by the sale

    def test_upsold_order_is_counted_again_with_the_new_price_and_person(self):
        from .models import Order
        first = self.order(1, '777')
        self.count_before_the_rule(first)
        before = WebcakeReportOrder.objects.get()
        self.orders['1021'] = [self.changed(first, money_to_collect=2599)]  # the sale upsold it on POS
        self.tick(); self.process()  # the POS reader alone never changes counted money
        self.assertEqual((WebcakeReportOrder.objects.get().amount, WebcakeReportOrder.objects.get().pk), (before.amount, before.pk))
        out = self.run_cmd()
        self.assertIn('đổi gói/tiền: 1 đơn', out); self.assertIn('chạy thử', out)
        self.assertIn('Đã đưa 1 đơn', self.run_cmd('--commit'))
        self.process()
        after = WebcakeReportOrder.objects.get(state='accepted')
        self.assertEqual(after.binding.attribution_key, 'employee:' + self.people['LINHTX']['uuid'])
        self.assertEqual(after.date, before.date)
        self.assertNotEqual(after.amount, before.amount)
        self.assertEqual(Order.objects.get(pk=after.order_id).employee_name, 'Linh')
        self.assertEqual(Order.objects.count(), 1)
        audit = Audit.objects.get(action='pos_counted.recounted')
        self.assertEqual(audit.before['amount'], str(before.amount))
        self.assertIn('Tổng: 0 đơn', self.run_cmd())  # once

    def test_canceled_after_counting_is_excluded(self):
        from .models import Order
        first = self.order(1, '777')
        self.count_before_the_rule(first)
        self.orders['1021'] = [self.changed(first, status=pos_orders.CANCELED_STATUS)]
        self.assertIn('đã hủy trên POS: 1 đơn', self.run_cmd('--commit'))
        self.process()
        self.assertEqual((WebcakeWebhookInbox.objects.get().state, WebcakeWebhookInbox.objects.get().reason), ('excluded', 'pos_canceled'))
        self.assertFalse(WebcakeReportOrder.objects.filter(state='accepted').exists())
        self.assertFalse(Order.objects.exists())

    def test_same_person_needs_all_and_a_review_is_kept(self):
        one, two = self.order(1, '123'), self.order(2, '777')  # 123: no campaign, stays TATDAT
        self.count_before_the_rule(one, two)
        self.orders['1021'] = [self.changed(one, money_to_collect=2599), self.changed(two, money_to_collect=2599)]
        second = pos_orders.to_payload(two, '1021')[0]['display_id']
        WebcakeWebhookInbox.objects.filter(display_id=second).update(review_decision='include')
        out = self.run_cmd('--commit')
        self.assertIn('Giữ nguyên (cùng người (cần --all)): 1 đơn', out)
        self.assertIn('Giữ nguyên (người duyệt đã quyết): 1 đơn', out)
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 2)
        self.assertIn('Đã đưa 1 đơn', self.run_cmd('--all', '--commit'))


class PosWebcakeOrdersTests(PosFlowTests):
    """ADR-0138 (user 04/12/2026, "CRM đọc từ POS"): a Team that receives no Webcake webhook (Malaysia:
    smartlivingmy.store, homewarehub.my) turns off "only LadiPage" and its POS reader also takes the orders Webcake
    made in POS. Other Teams keep leaving them out: their Webcake orders come by webhook and must not count twice."""
    test_ladipage_tile_shows_the_shop_and_pos_errors = None
    test_order_without_a_known_ads_code_is_not_revenue = None
    test_shop_of_another_team_is_refused_and_a_field_change_reads_pages_again = None
    test_one_shop_failing_never_stops_the_other = None
    test_ladipage_sent_directly_and_through_pos_is_one_order = None
    test_reread_and_two_shops_never_count_twice = None
    test_key_alone_lists_pages_and_counts_from_today = None
    test_key_is_never_returned_and_needs_leader_of_the_team = None

    def order(self, status=0):
        # Shape of the Malaysia Webcake orders read on prod 04/12 (synthetic values): generic Webcake form fields in
        # the note, the choice worded "=> 45RM", the COD amount carries the price (0 once canceled).
        o = real_order(1) | {'order_sources_name': 'Webcake', 'status': status,
                             'note': 'radio_input_1: Beli 1 jar (1kg) => 45RM + 5RM Penghantaran COD,\nradio_input_2: SAUCE,\nIP: 1.2.3.4'}
        return o if status != 6 else o | {'money_to_collect': 0, 'total_price_after_sub_discount': 0}

    def read(self, status=0):
        self.orders['1021'] = [self.order(status)]
        self.tick(); self.process()
        return WebcakeWebhookInbox.objects.first()

    def take_webcake(self):
        r = self.api('patch', team_uuid=self.team, only_ladipage=False)
        self.assertEqual(r.status_code, 200, r.data)

    def test_left_out_while_the_team_takes_only_ladipage(self):
        self.connect()
        self.assertIsNone(self.read())
        self.assertEqual(pos_orders.to_payload(self.order(), '1021', team=self.team)[1], 'pos_webcake_order')

    def test_counted_by_the_cod_amount_once_the_team_takes_webcake_orders(self):
        self.connect(); self.take_webcake()
        row = self.read()
        self.assertEqual(row.state, 'accepted')
        report = WebcakeReportOrder.objects.get(state='accepted')
        self.assertEqual(report.amount, 1299)
        radio = row.payload['fields']['radio']
        self.assertFalse(any(k.startswith('radio_input_') for k in radio))  # the bare Webcake choice is not a price
        self.assertTrue(Audit.objects.filter(action='pos.settings', after__only_ladipage=False).exists())

    def test_link_in_the_note_with_a_number_parameter_is_not_a_price(self):
        # Prod 04/12: the Webcake note carries the page link, whose query ("?fbclid=12...") matched the priced-text
        # rule, so 24 Malaysia orders with a COD amount waited for a price that was never coming.
        self.connect(); self.take_webcake()
        o = self.order()
        o['note'] += '\nlink: https://smartlivingmy.store/?utm_source=LINHTX&fbclid=12ab&utm_id=120245'
        self.orders['1021'] = [o]
        self.tick(); self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual((row.state, row.reason), ('accepted', 'form_submitted'))
        self.assertEqual(WebcakeReportOrder.objects.get(state='accepted').amount, 1299)

    def test_canceled_webcake_order_is_excluded(self):
        self.connect(); self.take_webcake()
        row = self.read(6)
        self.assertEqual((row.state, row.reason), ('excluded', 'pos_canceled'))

    def run_cmd(self, *args):
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        call_command('apply_pos_webcake', '--team', self.team, '--from', str(self.today), *args, stdout=out)
        return out.getvalue()

    def test_command_reads_back_only_the_orders_crm_never_received(self):
        self.connect()
        self.read()  # left out while only LadiPage counts
        self.take_webcake()
        self.orders['1021'] = [self.order(), real_order(2, phone='09171000009')]
        with patch('crm_domain.webcake_webhook.process_pending'):
            out = self.run_cmd()
        self.assertIn('CRM chưa có: 1', out)
        self.assertFalse(WebcakeWebhookInbox.objects.exists())  # dry run writes nothing
        self.run_cmd('--commit'); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().state, 'accepted')
        self.assertIn('CRM chưa có: 0', self.run_cmd())
