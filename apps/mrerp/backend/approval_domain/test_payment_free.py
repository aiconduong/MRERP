"""ADR-0117 (user 28/11/2026): "xóa cái lỗi này đi và để người dùng tự do hơn" — a payment request no longer needs an
approved chủ trương. When one is picked, the ADR-0100 checks still apply (own, approved, paid once, within amount)."""
from datetime import timedelta

from django.utils import timezone

from .models import OfficialRequest
from .tests import BASE, Base, png

R = OfficialRequest


class PaymentWithoutPurchaseTests(Base):
    def pay(self, who='staff', **fields):
        self.as_(who)
        missing = self.client.get(f'{BASE}/form-options/').data['missing_steps_by_kind']['payment']
        helper = self.u('hr').employee_profile.pk
        data = {'kind': 'payment', 'amount': 1500000, 'due_date': (timezone.localdate() + timedelta(days=2)).isoformat(),
                'level': 'high', 'content': 'Thanh toán quảng cáo TikTok', 'files': [png()],
                **({'stand_in': str(helper)} if missing else {}), **fields}
        data = {k: v for k, v in data.items() if v is not None}
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f'{BASE}/requests/', data, format='multipart')

    def test_payment_goes_without_a_purchase(self):
        r = self.pay()
        self.assertEqual(r.status_code, 201, r.data)
        item = R.objects.get(pk=r.data['uuid'])
        self.assertIsNone(item.parent_id)
        self.assertEqual(item.amount, 1500000)
        self.assertIsNone(r.data['parent'])

    def test_empty_purchase_box_is_the_same_as_none(self):
        self.assertEqual(self.pay(parent='').status_code, 201)

    def test_amount_and_invoice_still_required(self):
        self.assertEqual(self.pay(amount=None).status_code, 400)
        self.assertEqual(self.pay(files=[]).status_code, 400)
        self.assertFalse(R.objects.exists())

    def test_a_picked_purchase_is_still_checked(self):
        import uuid
        r = self.pay(parent=str(uuid.uuid4()))  # not the creator's approved chủ trương
        self.assertEqual(r.status_code, 400)
        self.assertIn('parent', r.data['errors'])
