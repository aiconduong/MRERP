"""ADR-0139: "Page theo nhân sự" — hand-added pages, per-person lists and the page holder for code-less orders."""
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.test import SimpleTestCase
from django.utils import timezone

from . import sim_ladipage
from .models import Audit, StaffPage, StaffPageHidden, WebcakeReportOrder, WebcakeWebhookInbox
from .staff_pages import page_key

URL = '/api/v1/crm/webcake/manage/staff-pages/'
SACH = 'sach.mrecom.store/combo-sach'
BOOK = 'Buy 1 Book = 499 PHP + 80 PHP Shipping'


class PageKeyTests(SimpleTestCase):
    def test_one_key_for_the_ways_a_link_is_written(self):
        for link in ('https://www.Sach.mrecom.store/combo-sach/?utm_source=fb#x', 'sach.mrecom.store/combo-sach',
                     'http://sach.mrecom.store//combo-sach/'):
            self.assertEqual(page_key(link), SACH)
        self.assertEqual(page_key('shop.vn'), 'shop.vn')
        for bad in ('', 'khong phai link', 'https://localhost/x', 'javascript:alert(1)'):
            self.assertEqual(page_key(bad), '')


class StaffPageTests(sim_ladipage.LadiPageSimulation):
    test_simulation = None

    def setUp(self):
        super().setUp()
        self.ctx.update(role='leader', can_open_connections=True)
        self.duong, self.tult, self.linh = (self.people[c]['uuid'] for c in ('DUONG', 'TULT', 'LINHTX'))

    def hold(self, person, since=None, key=SACH):
        return StaffPage.objects.create(team_uuid=self.team, employee_uuid=person, kind='ladipage', page_key=key,
                                        held_since=since or timezone.now() - timedelta(days=2), created_by=uuid4())

    def send(self, ads, phone, minute=1):
        r = self.ladipage('sach', ads, BOOK, phone, minute)
        self.assertLess(r.status_code, 300, r.content)

    def api(self, method, **data):
        if method == 'get':
            return self.client.get(URL, data)
        return getattr(self.client, method)(URL, {'team': self.team, **data}, format='json')

    def as_staff(self, person):
        self.ctx.update(role='ads', team_read_access=False, employee_uuid=person, write_teams=[])

    # Attribution ---------------------------------------------------------------------------------------------------
    def test_code_less_order_goes_to_the_page_holder_and_a_code_still_wins(self):
        self.hold(self.duong)
        self.send('', '09171000101', 1)
        self.send('LINHTX', '09171000102', 2)
        self.process()
        people = sorted(str(r.binding.employee_uuid) for r in WebcakeReportOrder.objects.filter(state='accepted'))
        self.assertEqual(people, sorted([self.duong, self.linh]))
        row = WebcakeWebhookInbox.objects.get(normalized_phone__endswith='101')
        self.assertEqual(row.attribution.get('evidence', row.attribution).get('page_holder', self.duong), self.duong)

    def test_order_before_the_page_was_added_and_a_page_nobody_holds_keep_the_old_rule(self):
        self.hold(self.duong, since=timezone.now() + timedelta(hours=1))  # orders of today are older
        self.send('', '09171000103', 3)
        self.process()
        self.assertFalse(WebcakeReportOrder.objects.filter(state='accepted').exists())
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'ads_code_missing_excluded')

    def test_holder_who_left_the_team_takes_nothing(self):
        self.hold(str(uuid4()))  # not a person of the Team any more
        self.send('', '09171000104', 4)
        self.process()
        self.assertFalse(WebcakeReportOrder.objects.filter(state='accepted').exists())

    # Screen --------------------------------------------------------------------------------------------------------
    def test_leader_lists_pages_under_everyone_with_orders_and_adds_moves_and_removes(self):
        self.send('DUONG', '09171000105', 5)
        self.send('TULT', '09171000106', 6)
        self.process()
        data = self.api('get', team=self.team).data
        self.assertTrue(data['can_manage'])
        sach = next(p for p in data['pages'] if p['key'] == SACH)
        self.assertEqual(set(sach['people']), {self.duong, self.tult})  # "Dưới tất cả họ"
        self.assertEqual((sach['stats'][self.duong]['orders'], sach['manual'], sach['holder']), (1, False, None))
        self.assertNotIn('Khách', str(data))
        r = self.api('post', employee=self.linh, kind='ladipage', link='https://www.sach.mrecom.store/combo-sach?x=1')
        self.assertEqual(r.status_code, 201, r.data)
        sach = next(p for p in r.data['pages'] if p['key'] == SACH)
        self.assertEqual((sach['holder'], set(sach['people'])), (self.linh, {self.duong, self.tult, self.linh}))
        r = self.api('post', employee=self.tult, kind='ladipage', link=SACH)
        self.assertEqual(r.status_code, 400)
        self.assertIn('Linh', str(r.data))  # held by someone else: refused with the holder's name
        staff_page = StaffPage.objects.get()
        r = self.api('patch', uuid=str(staff_page.uuid), employee=self.tult)
        self.assertEqual(r.status_code, 200, r.data)
        staff_page.refresh_from_db()
        self.assertEqual(str(staff_page.employee_uuid), self.tult)
        r = self.api('delete', employee=self.duong, key=SACH)
        self.assertEqual(r.status_code, 200, r.data)
        sach = next(p for p in r.data['pages'] if p['key'] == SACH)
        self.assertNotIn(self.duong, sach['people'])
        self.assertTrue(StaffPageHidden.objects.filter(employee_uuid=self.duong, page_key=SACH).exists())
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 2)  # orders never change
        self.assertEqual(set(Audit.objects.filter(kind='staff_page').values_list('action', flat=True)),
                         {'staff_page.added', 'staff_page.changed', 'staff_page.hidden'})

    def test_staff_see_and_change_only_their_own_list(self):
        self.send('DUONG', '09171000107', 7)
        self.send('TULT', '09171000108', 8)
        self.process()
        self.hold(self.duong, key='other.mrecom.store/x')
        self.as_staff(self.tult)
        data = self.api('get', team=self.team).data
        self.assertFalse(data['can_manage'])
        self.assertEqual([p['uuid'] for p in data['people']], [self.tult])
        self.assertEqual([p['key'] for p in data['pages']], [SACH])
        self.assertEqual(list(data['pages'][0]['stats']), [self.tult])  # never another person's numbers
        self.assertEqual(self.api('post', employee=self.duong, link='new.mrecom.store/a').status_code, 403)
        self.assertEqual(self.api('delete', employee=self.duong, key=SACH).status_code, 403)
        r = self.api('post', employee=self.tult, kind='webcake', link='other.mrecom.store/x')
        self.assertEqual(r.status_code, 400)  # held by Dương
        r = self.api('post', employee=self.tult, kind='webcake', link='new.mrecom.store/a')
        self.assertEqual(r.status_code, 201, r.data)
        mine = StaffPage.objects.get(employee_uuid=self.tult)
        self.assertEqual(self.api('patch', uuid=str(mine.uuid), employee=self.duong).status_code, 403)  # only a Leader moves
        theirs = StaffPage.objects.get(employee_uuid=self.duong)
        self.assertEqual(self.api('patch', uuid=str(theirs.uuid), link='x.mrecom.store/y').status_code, 403)

    def test_other_team_bad_month_and_accountant_are_refused(self):
        self.assertEqual(self.api('get', team=str(uuid4())).status_code, 403)
        self.assertEqual(self.api('get', team=self.team, month='2026-13').status_code, 400)
        self.ctx.update(role='accountant')
        self.assertEqual(self.api('get', team=self.team).status_code, 403)


from . import test_pos  # noqa: E402  (module import: its own tests are not collected twice)


class PosStaffPageTests(test_pos.PosFlowTests):
    """A POS (LadiPage via Pancake) order with no code anywhere goes to the page holder; a nickname still comes first."""

    def test_code_less_pos_order_goes_to_the_page_holder(self):
        StaffPage.objects.create(team_uuid=self.team, employee_uuid=self.people['TULT']['uuid'], kind='ladipage',
                                 page_key=SACH, held_since=timezone.now() - timedelta(days=2), created_by=uuid4())
        self.connect()
        self.orders['1021'] = [test_pos.real_order(1, utm='', campaign='x'),
                               test_pos.real_order(2, phone='09171000011', utm='187👘77 - Kem', campaign='x')]
        self.tick(); self.process()
        keys = sorted(WebcakeReportOrder.objects.filter(state='accepted').values_list('binding__attribution_key', flat=True))
        self.assertEqual(keys, sorted(['employee:' + self.people['TULT']['uuid'], 'code:187']))


for _name in [n for n in dir(test_pos.PosFlowTests) if n.startswith('test_')]:
    setattr(PosStaffPageTests, _name, None)
