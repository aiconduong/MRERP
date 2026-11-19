"""ADR-0093 Yêu cầu chính thức: flow, authorization (allowed / missing capability / out of scope / invalid account),
archive, settings, delegation, files and reminders."""
import io
import tempfile
import zipfile
from datetime import datetime, timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from dashboard_domain.models import Notification
from leave_domain.models import PublicHoliday
from people_domain.models import AuditEvent, Employee, Team

from . import services
from .models import ApprovalPosition, CeoDelegation, OfficialRequest, RequestDecision
from .tasks import emit_reminders_now
from .worktime import add_working_minutes, working_minutes

U = get_user_model()
R = OfficialRequest
BASE = "/api/v1/approvals"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
TZ = timezone.get_current_timezone()


def png(name="hoa-don.png"):
    return SimpleUploadedFile(name, PNG, content_type="image/png")


def local(*args):
    return timezone.make_aware(datetime(*args), TZ)


class Base(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_demo", password="Test-Only-1234!", verbosity=0)
        staff_group = Group.objects.get(name="People Staff")

        def make(username, code, team=None, job_title=""):
            user = U.objects.create_user(username=username, password="x")
            user.groups.set([staff_group])
            Employee.objects.create(identity_user=user, employee_code=code, display_name=code, team=team, employment_status="official", job_title=job_title)
            return user

        alpha = Team.objects.get(code="ALPHA")
        cls.tq = make("tq.demo", "TQ01")
        cls.tl = make("tl.demo", "TL01", job_title="Kế toán")      # Kế toán thanh toán
        cls.ktt = make("ktt.demo", "KTT01", job_title="Kế toán")   # Kế toán trưởng
        cls.kt = make("kt.demo", "KT01")                            # Trợ lý (duyệt thay CEO)
        cls.tq2 = make("tq2.demo", "TQ02")
        cls.ngoc = make("ngoc.demo", "NG01", alpha)
        cls.admin = make("admin.demo", "MRE0")
        cls.admin.is_superuser = True
        cls.admin.save()
        for user, position in [(cls.tq, "treasurer"), (cls.tl, "payment_accountant"), (cls.ktt, "chief_accountant"), (cls.kt, "ceo_assistant")]:
            ApprovalPosition.objects.create(position=position, employee=user.employee_profile)

    def setUp(self):
        self.media = tempfile.TemporaryDirectory()
        self.override = override_settings(MEDIA_ROOT=self.media.name)
        self.override.enable()

    def tearDown(self):
        self.override.disable()
        self.media.cleanup()

    def u(self, name):
        return U.objects.get(username=f"{name}.demo")

    def as_(self, name):
        self.client.force_authenticate(self.u(name))

    def create(self, who="staff", **fields):
        self.as_(who)
        data = {"kind": "payment_request", "group": "resource", "resource_type": "chatgpt", "quantity": 3, "amount": 1500000,
                "due_date": (timezone.localdate() + timedelta(days=2)).isoformat(), "level": "high", "content": "Gia hạn ChatGPT"}
        data.update(fields)
        files = data.pop("files", [png()])
        data = {k: v for k, v in data.items() if v is not None}
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f"{BASE}/requests/", {**data, "files": files}, format="multipart")

    def decide(self, who, uuid, decision="approve", note=""):
        self.as_(who)
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f"{BASE}/requests/{uuid}/decide/", {"decision": decision, "note": note}, format="json")


class FlowTests(Base):
    def test_full_chain_and_notifications(self):
        response = self.create()
        self.assertEqual(response.status_code, 201, response.data)
        uuid = response.data["uuid"]
        self.assertEqual((response.data["current_step"], response.data["title"], response.data["code"]), (0, "ChatGPT × 3", "YC-0001"))
        # New request reaches the whole chain (ERP bell).
        notified = set(Notification.objects.filter(kind="approval", target_uuid=uuid).values_list("recipient__employee_code", flat=True))
        self.assertTrue({"LDR01", "TQ01", "TL01", "CEO01", "KTT01"} <= notified)
        for who, step in [("leader", 1), ("tq", 2), ("ceo", 3)]:
            r = self.decide(who, uuid)
            self.assertEqual((r.status_code, r.data["current_step"]), (200, step), r.data)
        r = self.decide("ktt", uuid)
        self.assertEqual(r.data["status"], "approved")
        self.assertTrue(AuditEvent.objects.filter(action="approval.request.created").exists())

    def test_payment_approval_needs_only_amount_and_evidence(self):
        r = self.create(kind="payment_approval", group="need", resource_type=None, quantity=None, amount=350000, due_date=None, level=None, content="")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertIsNone(r.data["due_date"])
        bad = self.create(kind="payment_request", group="need", resource_type=None, quantity=None, due_date=None, content="")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("due_date", bad.data["errors"])

    def test_evidence_required_and_validated(self):
        self.assertEqual(self.create(files=[]).status_code, 400)
        html = SimpleUploadedFile("x.pdf", b"<html>", content_type="application/pdf")
        self.assertEqual(self.create(files=[html]).status_code, 400)
        with mock.patch.object(services, "MAX_FILE_SIZE", 10):
            self.assertEqual(self.create().status_code, 400)
        self.assertEqual(R.objects.count(), 0)

    def test_one_decision_per_person_and_round(self):
        uuid = self.create().data["uuid"]
        self.assertEqual(self.decide("leader", uuid, "reject", "Thiếu báo giá").status_code, 200)
        self.assertEqual(self.decide("leader", uuid, "approve").status_code, 409)
        self.assertEqual(self.decide("leader", uuid, "reject").status_code, 400)  # reason required (validated first)

    def test_reject_resubmit_returns_to_the_rejecting_step(self):
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid)
        self.assertEqual(self.decide("tq", uuid, "reject", "Báo giá chưa VAT").data["status"], "rejected")
        self.as_("staff")
        r = self.client.post(f"{BASE}/requests/{uuid}/resubmit/", {"note": "Đã thay báo giá", "files": [png("vat.png")]}, format="multipart")
        self.assertEqual((r.status_code, r.data["round"], r.data["current_step"], r.data["status"]), (200, 2, 1, "in_review"), r.data)
        self.assertEqual(r.data["file_count"], 2)
        # The treasurer decides again in the new round; the Leader is not asked again.
        self.assertEqual(self.decide("tq", uuid).data["current_step"], 2)
        self.assertEqual(RequestDecision.objects.filter(request_id=uuid, step=0, action="approve").count(), 1)

    def test_only_creator_resubmits_or_cancels(self):
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid, "reject", "Không cần")
        self.as_("leader")
        self.assertEqual(self.client.post(f"{BASE}/requests/{uuid}/resubmit/", {"note": "x"}, format="multipart").status_code, 403)
        self.assertEqual(self.client.post(f"{BASE}/requests/{uuid}/cancel/", {}, format="json").status_code, 403)
        self.as_("staff")
        r = self.client.post(f"{BASE}/requests/{uuid}/cancel/", {}, format="json")
        self.assertEqual(r.data["status"], "cancelled")
        self.assertEqual(self.client.post(f"{BASE}/requests/{uuid}/cancel/", {}, format="json").status_code, 409)

    def test_assistant_substitutes_treasurer(self):
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid)
        r = self.decide("tl", uuid)
        self.assertEqual(r.data["current_step"], 2)
        self.assertEqual(RequestDecision.objects.get(request_id=uuid, step=1).via, "assistant")
        # The treasurer can no longer decide that step.
        self.assertEqual(self.decide("tq", uuid).status_code, 403)

    def test_ceo_delegation_today_only_and_no_two_steps(self):
        self.as_("ceo")
        self.assertEqual(self.client.post(f"{BASE}/settings/delegation/", {"delegate_uuid": str(self.u("tq").employee_profile.pk)}, format="json").status_code, 200)
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid)
        # Treasurer holds today's delegation, so the treasurer step goes to the assistant.
        self.assertEqual(self.decide("tq", uuid).status_code, 403)
        self.decide("tl", uuid)
        r = self.decide("tq", uuid)
        self.assertEqual(r.data["current_step"], 3)
        decision = RequestDecision.objects.get(request_id=uuid, step=2)
        self.assertEqual((decision.via, decision.delegation_day), ("delegation", timezone.localdate()))
        # Tomorrow the delegation no longer applies.
        uuid2 = self.create().data["uuid"]
        self.decide("leader", uuid2)
        self.decide("tl", uuid2)
        with mock.patch("approval_domain.access.timezone.localdate", return_value=timezone.localdate() + timedelta(days=1)):
            self.assertEqual(self.decide("tq", uuid2).status_code, 403)

    def test_nobody_approves_two_steps(self):
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid)
        self.decide("tl", uuid)
        self.as_("ceo")
        self.client.post(f"{BASE}/settings/delegation/", {"delegate_uuid": str(self.u("tl").employee_profile.pk)}, format="json")
        self.assertEqual(self.decide("tl", uuid).status_code, 403)
        self.assertEqual(self.decide("ceo", uuid).status_code, 200)

    def test_skips_and_route_errors(self):
        leader = self.create("leader")
        self.assertEqual((leader.status_code, leader.data["current_step"]), (201, 1), leader.data)
        no_team = self.create("kt")  # anyone may create; no Team skips the Leader step
        self.assertEqual((no_team.status_code, no_team.data["current_step"]), (201, 1), no_team.data)
        beta = self.create("other")  # Team BETA has no Leader.
        self.assertEqual(beta.status_code, 400)
        self.assertIn("route", beta.data["errors"])

    def test_ceo_and_admin_requests_skip_leader_and_ceo(self):
        for who in ("ceo", "admin"):
            uuid = self.create(who).data["uuid"]
            self.assertEqual(self.decide("tq", uuid).data["current_step"], 3, who)  # step 2 (CEO) skipped
            skipped = set(RequestDecision.objects.filter(request_id=uuid, action="skip").values_list("step", flat=True))
            self.assertEqual(skipped, {0, 2})

    def test_assistant_approves_the_ceo_step_and_is_named(self):
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid)
        self.decide("tq", uuid)
        r = self.decide("kt", uuid)  # Trợ lý, no delegation needed
        self.assertEqual(r.data["current_step"], 3)
        d = RequestDecision.objects.get(request_id=uuid, step=2)
        self.assertEqual((d.via, d.actor.employee_code), ("ceo_assistant", "KT01"))
        self.assertEqual(self.decide("ceo", uuid).status_code, 403)  # the CEO step is already decided

    def test_two_treasurers_either_can_check(self):
        self.as_("ceo")
        body = {"treasurers": [str(self.u("tq").employee_profile.pk), str(self.u("tq2").employee_profile.pk)],
                "payment_accountant": str(self.u("tl").employee_profile.pk), "chief_accountant": str(self.u("ktt").employee_profile.pk), "assistants": []}
        self.assertEqual(self.client.put(f"{BASE}/settings/positions/", body, format="json").status_code, 200)
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid)
        self.assertEqual(self.decide("tq2", uuid).data["current_step"], 2)
        body["treasurers"].append(str(self.u("ngoc").employee_profile.pk))
        self.as_("ceo")
        self.assertEqual(self.client.put(f"{BASE}/settings/positions/", body, format="json").status_code, 400)

    def test_accounting_positions_require_the_accountant_job_title(self):
        self.as_("ceo")
        body = {"treasurers": [str(self.u("tq").employee_profile.pk)], "payment_accountant": str(self.u("ngoc").employee_profile.pk),
                "chief_accountant": str(self.u("ktt").employee_profile.pk), "assistants": []}
        r = self.client.put(f"{BASE}/settings/positions/", body, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("payment_accountant", r.data["errors"])
        body["payment_accountant"], body["chief_accountant"] = str(self.u("tl").employee_profile.pk), str(self.u("ngoc").employee_profile.pk)
        self.assertIn("chief_accountant", self.client.put(f"{BASE}/settings/positions/", body, format="json").data["errors"])
        candidates = {p["code"] for p in self.client.get(f"{BASE}/settings/positions/").data["accountant_candidates"]}
        self.assertEqual(candidates, {"TL01", "KTT01"})

    def test_treasurer_creator_is_checked_by_the_assistant(self):
        alpha = Team.objects.get(code="ALPHA")
        Employee.objects.filter(employee_code="TQ01").update(team=alpha)
        uuid = self.create("tq").data["uuid"]
        self.decide("leader", uuid)
        self.assertEqual(self.decide("tq", uuid).status_code, 403)
        self.assertEqual(self.decide("tl", uuid).status_code, 200)

    def test_missing_position_blocks_sending(self):
        ApprovalPosition.objects.filter(position="chief_accountant").delete()
        r = self.create()
        self.assertEqual(r.status_code, 400)
        self.assertTrue(any("Kế toán trưởng" in m for m in r.data["errors"]["route"]))
        self.as_("staff")
        self.assertTrue(self.client.get(f"{BASE}/form-options/").data["missing"])

    def test_whatsapp_failure_never_breaks_the_flow(self):
        with mock.patch.dict("os.environ", {"MRERP_APPROVAL_WHATSAPP": "true"}), \
                mock.patch("approval_domain.channels._send", side_effect=RuntimeError("down")):
            self.assertEqual(self.create().status_code, 201)


class AuthorizationTests(Base):
    def test_out_of_scope_requests_and_files_are_404(self):
        created = self.create()
        uuid, file_uuid = created.data["uuid"], created.data["files"][0]["uuid"]
        self.as_("other")
        self.assertEqual(self.client.get(f"{BASE}/requests/{uuid}/").status_code, 404)
        self.assertEqual(self.client.get(f"{BASE}/files/{file_uuid}/download/").status_code, 404)
        self.assertEqual(self.client.get(f"{BASE}/files/{file_uuid}/preview/").status_code, 404)
        self.assertEqual(self.client.get(f"{BASE}/requests/?scope=all").data["count"], 0)
        self.as_("tq")  # not reached the treasurer step yet: list hides it
        self.assertEqual(self.client.get(f"{BASE}/requests/?scope=all").data["count"], 0)
        self.as_("leader")
        r = self.client.get(f"{BASE}/files/{file_uuid}/preview/")
        self.assertEqual((r.status_code, r["Content-Disposition"], r["Cache-Control"]), (200, "inline", "private, no-store"))
        r.close()  # release the file handle (Windows)

    def test_invalid_account_or_employment(self):
        uuid = self.create().data["uuid"]
        leader = self.u("leader")
        leader.is_active = False
        leader.save()
        self.client.force_authenticate(leader)
        self.assertEqual(self.client.get(f"{BASE}/requests/").status_code, 403)
        Employee.objects.filter(employee_code="STF01").update(employment_status="terminated")
        self.as_("staff")
        self.assertEqual(self.client.post(f"{BASE}/requests/{uuid}/cancel/", {}, format="json").status_code, 403)

    def test_archive_only_for_finance_group(self):
        self.create()
        for who, expected in [("staff", 403), ("leader", 403), ("kt", 403), ("tq", 200), ("tl", 200), ("ktt", 200), ("ceo", 200), ("admin", 200)]:
            self.as_(who)
            self.assertEqual(self.client.get(f"{BASE}/archive/").status_code, expected, who)
            z = self.client.get(f"{BASE}/archive/zip/")
            self.assertEqual(z.status_code, 200 if expected == 200 else 403, who)
            z.close()

    def test_archive_summary_counts_and_zip(self):
        self.create()
        self.create(kind="payment_approval", group="need", resource_type=None, quantity=None, amount=350000, due_date=None, level=None, content="")
        today = timezone.localdate()
        self.as_("ktt")
        r = self.client.get(f"{BASE}/archive/", {"year": today.year, "month": today.month})
        kinds = {k["kind"]: (k["count"], k["amount"]) for k in r.data["summary"]["by_kind"]}
        self.assertEqual(kinds["payment_request"], (1, 1500000))
        self.assertEqual(kinds["payment_approval"], (1, 350000))
        self.assertEqual(r.data["summary"]["resources"][0]["quantity"], 3)
        self.assertEqual(sum(c["count"] for c in r.data["calendar"]), 2)
        filtered = self.client.get(f"{BASE}/archive/", {"year": today.year, "month": today.month, "kind": "payment_approval"})
        self.assertEqual(len(filtered.data["results"]), 1)
        z = self.client.get(f"{BASE}/archive/zip/", {"year": today.year, "month": today.month})
        names = zipfile.ZipFile(io.BytesIO(b"".join(z.streaming_content))).namelist()
        z.close()
        self.assertEqual(len(names), 2)
        self.assertTrue(AuditEvent.objects.filter(action="approval.archive.zip_downloaded").exists())
        self.assertEqual(self.client.get(f"{BASE}/archive/", {"year": today.year, "month": 13}).status_code, 400)

    def test_settings_ceo_and_admin_only_delegation_ceo_only(self):
        body = {"treasurers": [str(self.u("ngoc").employee_profile.pk)], "payment_accountant": str(self.u("tl").employee_profile.pk),
                "chief_accountant": str(self.u("ktt").employee_profile.pk), "assistants": [str(self.u("kt").employee_profile.pk)]}
        for who, expected in [("staff", 403), ("tq", 403), ("ceo", 200), ("admin", 200)]:
            self.as_(who)
            self.assertEqual(self.client.put(f"{BASE}/settings/positions/", body, format="json").status_code, expected, who)
        self.assertEqual(ApprovalPosition.objects.get(position="treasurer").employee.employee_code, "NG01")
        self.as_("admin")
        self.assertEqual(self.client.post(f"{BASE}/settings/delegation/", {"delegate_uuid": body["payment_accountant"]}, format="json").status_code, 403)
        self.assertEqual(self.client.post(f"{BASE}/settings/resource-types/", {"name": "MiniMax"}, format="json").status_code, 201)
        self.as_("staff")
        self.assertEqual(self.client.post(f"{BASE}/settings/resource-types/", {"name": "X"}, format="json").status_code, 403)
        self.as_("ceo")
        self.assertEqual(self.client.delete(f"{BASE}/settings/delegation/").status_code, 204)

    def test_todo_scope_and_delegate_can_open_the_request(self):
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid)
        self.decide("tq", uuid)
        self.as_("ceo")
        self.client.post(f"{BASE}/settings/delegation/", {"delegate_uuid": str(self.u("ngoc").employee_profile.pk)}, format="json")
        self.as_("ngoc")
        todo = self.client.get(f"{BASE}/requests/?scope=todo").data
        self.assertEqual([r["uuid"] for r in todo["results"]], [uuid])
        self.assertTrue(self.client.get(f"{BASE}/requests/{uuid}/").data["can_decide"])


class ReminderTests(Base):
    def test_working_minutes_skip_lunch_sunday_and_holidays(self):
        self.assertEqual(working_minutes(local(2026, 11, 19, 11, 0), local(2026, 11, 19, 14, 0)), 60 + 30)
        self.assertEqual(working_minutes(local(2026, 11, 21, 17, 0), local(2026, 11, 23, 8, 30)), 30 + 30)  # Sat → Mon
        self.assertEqual(working_minutes(local(2026, 11, 21, 17, 0), local(2026, 11, 24, 8, 30), holidays={datetime(2026, 11, 23).date()}), 30 + 30)
        # A holiday stored in ERP removes a whole working day (480 minutes).
        start, end = local(2031, 3, 3, 8, 0), local(2031, 3, 5, 8, 0)
        before = working_minutes(start, end)
        PublicHoliday.objects.create(date=datetime(2031, 3, 4).date(), name="Nghỉ bù")
        self.assertEqual(before - working_minutes(start, end), 480)
        self.assertEqual(add_working_minutes(local(2026, 11, 19, 11, 0), 120), local(2026, 11, 19, 14, 30))

    def test_two_hour_reminders_are_not_duplicated(self):
        uuid = self.create().data["uuid"]
        R.objects.filter(pk=uuid).update(step_started_at=timezone.now() - timedelta(days=3), sent_at=timezone.now() - timedelta(days=3))
        emit_reminders_now()
        first = Notification.objects.filter(target_uuid=uuid, title__startswith="Nhắc duyệt").count()
        emit_reminders_now()
        self.assertEqual(Notification.objects.filter(target_uuid=uuid, title__startswith="Nhắc duyệt").count(), first)
        self.assertEqual(first, 1)
        self.assertTrue(Notification.objects.filter(target_uuid=uuid, title__contains="quá 8 giờ", recipient__employee_code="CEO01").exists())
