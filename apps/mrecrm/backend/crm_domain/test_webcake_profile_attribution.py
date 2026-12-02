"""ADR-0114 (user 28/11: "làm, trước tiên cứ để một cái nhận diện, sau đó HR có thể tạo tài khoản ERP sau"): the form
Ads code of a Webcake/LadiPage order names anyone with an ERP profile in the Team, with or without an ERP login
(DONGNT, MRE089, had a profile and no login: 7 orders waited). Someone who left keeps the orders placed up to the day
they left (ADR-0102 rule for costs); a later order waits for a reviewer."""
from uuid import uuid4
from .models import AdsCodeAlias, Order, WebcakeWebhookInbox
from django.test import TestCase
from . import test_webcake_order_attribution as _attribution, test_webcake_webhook as _webhook
from .webcake_webhook import digest


class ProfileAttributionTests(TestCase):
    send = _webhook.WebhookTests.send
    process = _webhook.WebhookTests.process
    receipt = _attribution.AttributionTests.receipt

    def setUp(self):
        _attribution.AttributionTests.setUp(self)
        self.team = self.c['report_webhook']['team_uuid']

    def at(self, display, radio, day):
        row = self.receipt(display, radio=radio, ad=False)
        row.payload['inserted_at'] = day + 'T03:00:00.000000'
        row.payload_hash = digest(row.payload); row.save()

    def test_profile_without_login_takes_its_orders(self):
        dong = {'uuid': str(uuid4()), 'team_uuid': self.team, 'name': 'Nguyễn Thành Đồng', 'code': 'MRE089', 'webcake_eligible': False}
        self.ctx['employees'].append(dong)
        AdsCodeAlias.objects.create(team_uuid=self.team, code='DONGNT', employee_uuid=dong['uuid'], created_by=uuid4())
        self.receipt(701, radio='DONGNT', ad=False); self.process()
        row = WebcakeWebhookInbox.objects.get(display_id='701')
        self.assertEqual(row.state, 'accepted', row.reason)
        self.assertEqual(str(Order.objects.get().employee_uuid), dong['uuid'])

    def test_person_who_left_keeps_orders_up_to_the_day_they_left(self):
        khanh = {'uuid': str(uuid4()), 'team_uuid': self.team, 'name': 'Đào Ngọc Khánh', 'code': 'MRE027',
                 'job_title': 'Ads Google', 'status': 'terminated', 'left_on': '2026-11-14'}
        self.ctx['former_employees'] = [khanh]
        AdsCodeAlias.objects.create(team_uuid=self.team, code='KHANHDN', employee_uuid=khanh['uuid'], created_by=uuid4())
        self.at(702, 'KHANHDN', '2026-11-14'); self.at(703, 'KHANHDN', '2026-11-15')
        self.process(); self.process()
        before = WebcakeWebhookInbox.objects.get(display_id='702')
        self.assertEqual(before.state, 'accepted', before.reason)
        self.assertEqual(str(Order.objects.get().employee_uuid), khanh['uuid'])
        after = WebcakeWebhookInbox.objects.get(display_id='703')
        self.assertEqual((after.state, after.reason), ('pending', 'employee_left_before_order'))

    def test_other_team_profile_is_never_used(self):
        stranger = {'uuid': str(uuid4()), 'team_uuid': str(uuid4()), 'name': 'Other Team', 'code': 'OTH1', 'webcake_eligible': True}
        self.ctx['employees'].append(stranger)
        self.ctx['former_employees'] = [{**stranger, 'code': 'OTH2', 'status': 'terminated', 'left_on': '2026-12-31'}]
        self.receipt(704, radio='OTH1', ad=False); self.receipt(705, radio='OTH2', ad=False); self.process(); self.process()
        self.assertFalse(Order.objects.exists())
        self.assertEqual(set(WebcakeWebhookInbox.objects.values_list('reason', flat=True)), {'radio_identity_unverified'})
