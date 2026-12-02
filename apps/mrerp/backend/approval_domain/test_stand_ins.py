"""User 27/11/2026: a step nobody can decide for the creator gets a person the creator picks (anyone working, never
the creator); that person handles that step of that request, then the route follows Cài đặt as before."""
from datetime import timedelta

from django.utils import timezone

from dashboard_domain.models import Notification

from .models import OfficialRequest, RequestStandIn
from .tests import BASE, Base, png

R = OfficialRequest


class StandInTests(Base):
    def send(self, who, stand_in=None, **fields):
        self.as_(who)
        data = {'kind': 'other', 'due_date': (timezone.localdate() + timedelta(days=2)).isoformat(), 'level': 'high',
                'content': 'Gia hạn ChatGPT', 'files': [png()], **fields}
        if stand_in is not None:
            data['stand_in'] = str(stand_in)
        data = {k: v for k, v in data.items() if v is not None}
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f'{BASE}/requests/', data, format='multipart')

    def pk(self, name):
        return self.u(name).employee_profile.pk

    def test_form_lists_the_empty_step_and_who_can_be_picked(self):
        self.as_('other')  # Team Beta has no Leader
        r = self.client.get(f'{BASE}/form-options/')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual([m['key'] for m in r.data['missing_steps_by_kind']['other']], ['leader'])
        people = {p['uuid'] for p in r.data['stand_in_people']}
        self.assertIn(str(self.pk('hr')), people)
        self.assertNotIn(str(self.pk('other')), people)  # never the creator

    def test_empty_step_without_a_pick_is_refused_with_its_name(self):
        r = self.send('other')
        self.assertEqual(r.status_code, 400)
        self.assertIn('Chọn người xử lý', str(r.data))
        self.assertFalse(R.objects.exists())

    def test_picked_person_decides_that_step_then_the_route_goes_on_as_set(self):
        r = self.send('other', stand_in=self.pk('hr'))
        self.assertEqual(r.status_code, 201, r.data)
        item = R.objects.get()
        self.assertEqual(RequestStandIn.objects.get(request=item).employee_id, self.pk('hr'))
        self.assertTrue(Notification.objects.filter(recipient=self.u('hr').employee_profile, target_uuid=item.pk).exists())
        self.as_('hr')
        self.assertEqual(self.client.get(f'{BASE}/requests/{item.pk}/').status_code, 200)  # sees it
        approve = self.client.post(f'{BASE}/requests/{item.pk}/decide/', {'decision': 'approve', 'expected_version': item.version}, format='json')
        self.assertEqual(approve.status_code, 200, approve.data)
        item.refresh_from_db()
        self.assertEqual(item.current_key, 'treasurer')  # next step as in Cài đặt (Thủ quỹ / Kế toán thanh toán)
        self.as_('staff')  # someone not picked and not in the route cannot decide the Leader step of another request
        self.assertEqual(self.client.get(f'{BASE}/requests/{item.pk}/').status_code, 404)

    def test_self_inactive_or_unneeded_picks_are_refused(self):
        self.assertEqual(self.send('other', stand_in=self.pk('other')).status_code, 400)
        hr = self.u('hr')
        hr.is_active = False
        hr.save()
        self.assertEqual(self.send('other', stand_in=self.pk('hr')).status_code, 400)
        hr.is_active = True
        hr.save()
        # staff's Team has a Leader: no pick allowed for that step
        self.assertEqual(self.send('staff', stand_in=self.pk('hr')).status_code, 400)
        self.assertFalse(R.objects.exists())

    def test_purchase_without_item_groups_picks_the_buyer_and_purchase_head(self):
        self.as_('staff')
        steps = {m['key'] for m in self.client.get(f'{BASE}/form-options/').data['missing_steps_by_kind']['purchase']}
        self.assertIn('purchase_head', steps)
        refused = self.send('staff', kind='purchase', files=[])
        self.assertEqual(refused.status_code, 400)
        self.assertIn('Bộ phận mua', str(refused.data))  # names every empty step
        ok = self.send('staff', kind='purchase', files=[], stand_in=self.pk('hr'))  # one person for all of them
        self.assertEqual(ok.status_code, 201, ok.data)
        item = R.objects.get()
        self.assertEqual({s.key for s in item.stand_ins.all()}, {'purchase_head', 'buyer'})
        self.assertEqual({s.employee_id for s in item.stand_ins.all()}, {self.pk('hr')})

    def test_empty_item_group_box_from_the_form_is_not_an_error(self):
        # Prod 27/11: with no item group the form sent category="" and got "Must be a valid UUID."
        ok = self.send('staff', kind='purchase', files=[], category='', stand_in=self.pk('hr'))
        self.assertEqual(ok.status_code, 201, ok.data)
        self.assertIsNone(R.objects.get().category_id)
        self.assertEqual(self.send('staff', kind='purchase', files=[], category='không-phải-uuid', stand_in=self.pk('hr')).status_code, 400)

    def test_people_are_listed_by_employee_code(self):
        # User 28/11/2026: "nên sắp xếp theo mã nhân sự từ 1 đến n" (MRE2 before MRE10).
        from people_domain.models import Employee
        for code in ('MRE10', 'MRE2', 'MRE001'):
            Employee.objects.create(identity_user=self.make_user(code), employee_code=code, display_name='A ' + code, employment_status='official')
        self.as_('other')
        codes = [p['code'] for p in self.client.get(f'{BASE}/form-options/').data['stand_in_people']]
        picked = [c for c in codes if c in {'MRE10', 'MRE2', 'MRE001'}]
        self.assertEqual(picked, ['MRE001', 'MRE2', 'MRE10'])
        self.assertEqual(codes, sorted(codes, key=lambda c: [int(t) if t.isdigit() else t for t in __import__('re').split(r'(\d+)', c.upper())]))

    def make_user(self, name):
        from django.contrib.auth import get_user_model
        return get_user_model().objects.create_user(username=name.lower(), password='x')
