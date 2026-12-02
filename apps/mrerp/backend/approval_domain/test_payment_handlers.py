"""User 01/12/2026: "ở yêu cầu đề nghị thanh toán thay vì chỉ chọn 1 người để xử lý, hãy cho chọn y hệt như trong phần
cài đặt này; leader thì là leader của người đó (trường hợp leader là người tạo yêu cầu thì bỏ qua); cho chọn hết tất cả
y như trong ảnh và y như ô trống thể hiện ngoại trừ leader và CEO"."""
import json
from datetime import timedelta

from django.utils import timezone

from .models import OfficialRequest, RequestStandIn
from . import tests as base
from .tests import BASE, png

R = OfficialRequest


class PaymentHandlerTests(base.PurchasePaymentTests):
    def pk(self, name):
        return str(self.u(name).employee_profile.pk)

    def pay(self, who="staff", handlers=None):
        self.as_(who)
        data = {"kind": "payment", "amount": 1500000, "due_date": (timezone.localdate() + timedelta(days=1)).isoformat(),
                "level": "high", "content": "Thanh toán mực in", "files": [png()]}
        if handlers is not None:
            data["handlers"] = json.dumps(handlers)
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f"{BASE}/requests/", data, format="multipart")

    def rows(self, who="staff"):
        self.as_(who)
        r = self.client.get(f"{BASE}/form-options/")
        self.assertEqual(r.status_code, 200, r.data)
        return {row["row"]: row for row in r.data["payment_rows"]}

    def test_form_shows_every_position_as_in_settings_except_leader_and_ceo(self):
        rows = self.rows()
        self.assertEqual(list(rows), ["purchase_head", "payment_acc", "general_acc", "chief", "assistant", "cashier"])
        self.assertEqual([p["code"] for p in rows["purchase_head"]["people"]], ["TPM01"])
        self.assertEqual([p["code"] for p in rows["chief"]["people"]], ["KTT01"])
        self.assertEqual([p["code"] for p in rows["cashier"]["people"]], ["TQ01"])
        self.assertEqual((rows["assistant"]["most"], rows["cashier"]["most"], rows["chief"]["most"]), (5, 2, 1))

    def test_picked_people_handle_their_positions_of_this_request_only(self):
        r = self.pay(handlers={"purchase_head": [self.pk("hoa")], "cashier": [self.pk("tq"), self.pk("tq2")],
                               "chief": [self.pk("tl")], "payment_acc": [self.pk("tl")]})
        self.assertEqual(r.status_code, 201, r.data)
        item = R.objects.get(pk=r.data["uuid"])
        picked = sorted((s.key, s.employee.employee_code) for s in RequestStandIn.objects.filter(request=item))
        self.assertEqual(picked, [("cashier", "TQ01"), ("cashier", "TQ02"), ("chief", "TL01"), ("lock", "TL01"), ("purchase_head", "HOA01")])
        uuid = r.data["uuid"]
        self.assertEqual(self.act("leader", uuid).status_code, 200)
        self.assertIn(self.act("tpm", uuid).status_code, {403, 404})  # Trưởng bộ phận mua of Cài đặt is not on this request
        self.assertEqual(self.act("hoa", uuid).status_code, 200)
        self.assertEqual(self.act("tl", uuid).status_code, 200)    # payment accountant: same as Cài đặt
        self.assertEqual(self.act("ktth", uuid).status_code, 200)
        self.assertEqual(self.act("tl", uuid).status_code, 200)    # picked for Kế toán trưởng
        self.assertEqual(self.act("kt", uuid).status_code, 200)
        self.assertEqual(self.act("ceo", uuid).status_code, 200)
        self.assertEqual(self.act("tq2", uuid, voucher_no="PC-01").status_code, 200)  # either picked Thủ quỹ
        item.refresh_from_db()
        self.assertEqual(item.current_key, "lock")
        self.assertEqual(self.act("tl", uuid, confirm_lock=True).status_code, 200)
        item.refresh_from_db()
        self.assertEqual(item.status, R.Status.APPROVED)
        # A later request with no picks follows Cài đặt again.
        other = self.pay()
        self.assertEqual(other.status_code, 201, other.data)
        self.assertFalse(RequestStandIn.objects.filter(request_id=other.data["uuid"]).exists())

    def test_keeping_the_settings_people_stores_nothing(self):
        rows = self.rows()
        same = {row: [p["uuid"] for p in r["people"]] for row, r in rows.items()}
        r = self.pay(handlers=same)
        self.assertEqual(r.status_code, 201, r.data)
        self.assertFalse(RequestStandIn.objects.exists())

    def test_bad_picks_are_refused(self):
        cases = [{"cashier": [self.pk("staff")]},                       # the creator
                 {"chief": [self.pk("tq"), self.pk("tq2")]},              # one person only
                 {"cashier": [self.pk("tq"), self.pk("tq2"), self.pk("hoa")]},  # two Thủ quỹ at most
                 {"ceo": [self.pk("hoa")]},                               # CEO is fixed
                 {"leader": [self.pk("hoa")]},                            # the creator's Leader decides
                 {"chief": ["not-a-uuid"]}]
        for handlers in cases:
            with self.subTest(handlers=handlers):
                self.assertEqual(self.pay(handlers=handlers).status_code, 400)
        self.assertFalse(R.objects.exists())

    def test_a_leader_creating_skips_the_leader_and_a_team_without_leader_picks_one(self):
        r = self.pay("leader", handlers={})
        self.assertEqual(r.status_code, 201, r.data)
        self.assertNotEqual(R.objects.get(pk=r.data["uuid"]).current_key, "leader")
        self.assertIn("leader", self.rows("other"))  # Team Beta has no Leader
        refused = self.pay("other", handlers={})
        self.assertEqual(refused.status_code, 400)
        self.assertIn("Leader", str(refused.data))
        ok = self.pay("other", handlers={"leader": [self.pk("hoa")]})
        self.assertEqual(ok.status_code, 201, ok.data)
        self.assertEqual(self.act("hoa", ok.data["uuid"]).status_code, 200)

    def test_an_empty_position_must_be_filled(self):
        from .models import ApprovalPosition
        ApprovalPosition.objects.filter(position="general_accountant").delete()
        self.assertEqual(self.rows()["general_acc"]["people"], [])
        refused = self.pay(handlers={})
        self.assertEqual(refused.status_code, 400)
        self.assertIn("Kế toán tổng hợp", str(refused.data))
        self.assertEqual(self.pay(handlers={"general_acc": [self.pk("hoa")]}).status_code, 201)


# Only the tests above run here; the inherited purchase/payment tests run in tests.py.
for _name in dir(base.PurchasePaymentTests):
    if _name.startswith("test_") and _name not in PaymentHandlerTests.__dict__:
        setattr(PaymentHandlerTests, _name, None)
