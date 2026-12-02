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
from .models import ApprovalPosition, CeoDelegation, OfficialRequest, RequestDecision, RequestFile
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
        # "Khác" keeps the four-step flow (Leader → Thủ quỹ → CEO → Kế toán trưởng) after ADR-0100.
        data = {"kind": "other", "due_date": (timezone.localdate() + timedelta(days=2)).isoformat(), "level": "high", "content": "Gia hạn ChatGPT"}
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
        self.assertEqual((response.data["current_step"], response.data["title"], response.data["code"]), (0, "Gia hạn ChatGPT", "YC-0001"))
        # New request reaches the whole chain (ERP bell).
        notified = set(Notification.objects.filter(kind="approval", target_uuid=uuid).values_list("recipient__employee_code", flat=True))
        self.assertTrue({"LDR01", "TQ01", "TL01", "CEO01", "KTT01"} <= notified)
        for who, step in [("leader", 1), ("tq", 2), ("ceo", 3)]:
            r = self.decide(who, uuid)
            self.assertEqual((r.status_code, r.data["current_step"]), (200, step), r.data)
        r = self.decide("ktt", uuid)
        self.assertEqual(r.data["status"], "approved")
        self.assertTrue(AuditEvent.objects.filter(action="approval.request.created").exists())

    def test_detail_names_people_of_waiting_steps(self):
        uuid = self.create().data["uuid"]
        self.as_("staff")
        data = self.client.get(f"{BASE}/requests/{uuid}/").data
        codes = [{p["code"] for p in people} for people in data["step_actors"]]
        self.assertEqual(codes[0], set())  # the current step is in "actors"
        self.assertEqual(codes[1], {"TQ01", "TL01"})
        self.assertTrue({"CEO01", "KT01"} <= codes[2])
        self.assertEqual(codes[3], {"KTT01"})
        for who in ("leader", "tq", "ceo", "ktt"):
            self.decide(who, uuid)
        self.as_("staff")
        self.assertEqual(self.client.get(f"{BASE}/requests/{uuid}/").data["step_actors"], [[], [], [], []])

    def test_detail_marks_later_steps_that_will_be_skipped(self):
        uuid = self.create("admin").data["uuid"]  # an Admin's own request skips Leader and CEO
        data = self.client.get(f"{BASE}/requests/{uuid}/").data
        self.assertEqual(data["current_step"], 1)
        self.assertIsNotNone(data["step_started_at"])
        self.assertEqual([bool(x) for x in data["step_skips"]], [False, False, True, False])
        self.assertEqual(data["step_actors"][2], [])

    def test_old_money_kinds_can_no_longer_be_created(self):
        """ADR-0100: Đề nghị chi tiền / Phê duyệt thanh toán became Duyệt chủ trương + Đề nghị thanh toán."""
        for kind in ("payment_request", "payment_approval"):
            r = self.create(kind=kind, group="need", amount=350000)
            self.assertEqual(r.status_code, 400)
            self.assertIn("kind", r.data["errors"])
        bad = self.create(kind="signature", due_date=None, content="")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("due_date", bad.data["errors"])

    def test_evidence_required_and_validated(self):
        self.assertEqual(self.create(files=[]).status_code, 400)
        with mock.patch.object(services, "MAX_FILE_SIZE", 10):
            self.assertEqual(self.create().status_code, 400)
        self.assertEqual(R.objects.count(), 0)
        # User 01/12/2026: any file is accepted; one that fails the content checks is kept download-only
        # (see test_files_any_type.py).
        html = SimpleUploadedFile("x.pdf", b"<html>", content_type="application/pdf")
        self.assertEqual(self.create(files=[html]).status_code, 201)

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

    def test_holder_of_two_positions_approves_both_steps(self):
        # User-confirmed 19/11/2026 (YC-0001 on the VPS): the Kế toán thanh toán who is also Trợ lý approves
        # the treasurer step, then sees the request again and approves for the CEO.
        ApprovalPosition.objects.create(position="ceo_assistant", employee=self.u("tl").employee_profile)
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid)
        self.assertEqual(self.decide("tl", uuid).data["current_step"], 2)
        self.as_("tl")
        self.assertIn(uuid, [r["uuid"] for r in self.client.get(f"{BASE}/requests/?scope=todo").data["results"]])
        detail = self.client.get(f"{BASE}/requests/{uuid}/").data
        self.assertTrue(detail["can_decide"])
        self.assertFalse(detail["blocked_by_other_step"])
        self.assertEqual(self.decide("tl", uuid).data["current_step"], 3)
        vias = dict(RequestDecision.objects.filter(request_id=uuid, step__in=[1, 2]).values_list("step", "via"))
        self.assertEqual(vias, {1: "assistant", 2: "ceo_assistant"})

    def test_skips_and_route_errors(self):
        leader = self.create("leader")
        self.assertEqual((leader.status_code, leader.data["current_step"]), (201, 1), leader.data)
        no_team = self.create("kt")  # anyone may create; no Team skips the Leader step
        self.assertEqual((no_team.status_code, no_team.data["current_step"]), (201, 1), no_team.data)
        beta = self.create("other")  # Team BETA has no Leader: 27/11 the creator must pick who handles that step.
        self.assertEqual(beta.status_code, 400)
        self.assertIn("stand_in", beta.data["errors"])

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

    def test_missing_position_needs_a_picked_person(self):
        ApprovalPosition.objects.filter(position="chief_accountant").delete()
        r = self.create()
        self.assertEqual(r.status_code, 400)
        self.assertIn("Kế toán trưởng", str(r.data["errors"]["stand_in"]))
        self.as_("staff")
        self.assertTrue(self.client.get(f"{BASE}/form-options/").data["missing"])

    def test_whatsapp_failure_never_breaks_the_flow(self):
        with mock.patch.dict("os.environ", {"MRERP_APPROVAL_WHATSAPP": "true"}), \
                mock.patch("approval_domain.channels._send", side_effect=RuntimeError("down")):
            self.assertEqual(self.create().status_code, 201)


class RoleMatrixTests(Base):
    """19/11/2026: whoever may decide the current step must see it in "Cần tôi xử lý", open it with
    can_decide, and be able to decide; nobody else may. Walk the whole chain under many position setups."""
    PEOPLE = ("staff", "leader", "tq", "tq2", "tl", "kt", "ktt", "ceo", "admin", "ngoc", "other")

    def todo_uuids(self, who):
        self.as_(who)
        return {r["uuid"] for r in self.client.get(f"{BASE}/requests/?scope=todo").data["results"]}

    def walk(self, uuid, plan):
        """plan: who decides each remaining step, in order. Checks every person at every step."""
        from . import access
        for who in plan:
            request = R.objects.get(pk=uuid)
            self.assertEqual(request.status, "in_review")
            actors = set(access.step_actor_ids(request))
            for person in self.PEOPLE:
                pk = self.u(person).employee_profile.pk
                can = pk in actors and not access.decided_by(request, pk)
                with self.subTest(step=request.current_step, person=person):
                    self.assertEqual(uuid in self.todo_uuids(person), can)
                    self.as_(person)
                    detail = self.client.get(f"{BASE}/requests/{uuid}/")
                    if detail.status_code == 200:
                        self.assertEqual(detail.data["can_decide"], can)
                        self.assertFalse(detail.data["blocked_by_other_step"])
                    else:
                        self.assertFalse(can)
            self.assertIn(self.u(who).employee_profile.pk, actors, f"{who} should decide step {request.current_step}")
            r = self.decide(who, uuid)
            self.assertEqual(r.status_code, 200, (who, r.data))
        self.assertEqual(R.objects.get(pk=uuid).status, "approved")

    def give(self, who, position):
        ApprovalPosition.objects.create(position=position, employee=self.u(who).employee_profile)

    def test_default_positions(self):
        self.walk(self.create().data["uuid"], ["leader", "tq", "ceo", "ktt"])
        self.walk(self.create().data["uuid"], ["leader", "tl", "kt", "ktt"])

    def test_payment_accountant_who_is_also_assistant(self):
        self.give("tl", "ceo_assistant")
        self.walk(self.create().data["uuid"], ["leader", "tl", "tl", "ktt"])

    def test_treasurer_who_is_also_assistant(self):
        self.give("tq", "ceo_assistant")
        self.walk(self.create().data["uuid"], ["leader", "tq", "tq", "ktt"])

    def test_leader_who_is_also_treasurer(self):
        self.give("leader", "treasurer")
        self.walk(self.create().data["uuid"], ["leader", "leader", "ceo", "ktt"])

    def test_two_treasurers_and_delegation_today(self):
        self.give("tq2", "treasurer")
        self.as_("ceo")
        self.client.post(f"{BASE}/settings/delegation/", {"delegate_uuid": str(self.u("tq").employee_profile.pk)}, format="json")
        # tq holds today's delegation: tq2 or tl checks, then tq approves for the CEO.
        self.walk(self.create().data["uuid"], ["leader", "tq2", "tq", "ktt"])

    def test_creator_holding_positions_never_decides_own_request(self):
        self.give("tl", "ceo_assistant")
        uuid = self.create("tl").data["uuid"]  # tl has no Team: Leader step skipped
        self.walk(uuid, ["tq", "ceo", "ktt"])

    def test_assistant_after_rejection_and_resubmission(self):
        self.give("tl", "ceo_assistant")
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid)
        self.decide("tl", uuid)
        self.assertEqual(self.decide("tl", uuid, "reject", "Thiếu hoá đơn").data["status"], "rejected")
        self.as_("staff")
        self.client.post(f"{BASE}/requests/{uuid}/resubmit/", {"note": "Đã bổ sung", "files": [png("b.png")]}, format="multipart")
        self.walk(uuid, ["tl", "ktt"])


class DeleteTests(Base):
    """User-confirmed 20/11/2026: the Admin deletes a request for good, evidence files included."""

    def remove(self, who, uuid, reason="Tạo nhầm"):
        self.as_(who)
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f"{BASE}/requests/{uuid}/delete/", {"reason": reason}, format="json")

    def test_only_admin_deletes_with_a_reason(self):
        uuid = self.create().data["uuid"]
        for who in ("staff", "leader", "ceo", "tq", "ktt"):
            self.assertEqual(self.remove(who, uuid).status_code, 403, who)
        self.assertEqual(self.remove("admin", uuid, reason=" ").status_code, 400)
        self.as_("admin")
        self.assertTrue(self.client.get(f"{BASE}/requests/{uuid}/").data["can_delete"])
        self.as_("staff")
        self.assertFalse(self.client.get(f"{BASE}/requests/{uuid}/").data["can_delete"])
        self.assertTrue(R.objects.filter(pk=uuid).exists())
        self.assertEqual(self.remove("admin", uuid).status_code, 204)
        line = AuditEvent.objects.get(action="approval.request.deleted")
        self.assertEqual((line.changes["code"], line.changes["reason"], line.changes["by"]), ("YC-0001", "Tạo nhầm", "MRE0"))

    def test_request_decisions_files_and_notices_are_gone(self):
        from pathlib import Path
        from django.conf import settings
        uuid = self.create().data["uuid"]
        self.decide("leader", uuid)
        keys = list(RequestFile.objects.filter(request_id=uuid).values_list("storage_key", flat=True))
        file_uuid = RequestFile.objects.get(request_id=uuid).pk
        self.assertTrue(all((Path(settings.MEDIA_ROOT) / k).exists() for k in keys))
        self.assertTrue(Notification.objects.filter(target_uuid=uuid).exists())
        self.assertEqual(self.remove("admin", uuid).status_code, 204)
        self.assertFalse(R.objects.filter(pk=uuid).exists())
        self.assertFalse(RequestDecision.objects.filter(request_id=uuid).exists())
        self.assertFalse(RequestFile.objects.filter(request_id=uuid).exists())
        self.assertFalse(any((Path(settings.MEDIA_ROOT) / k).exists() for k in keys))
        self.assertFalse(Notification.objects.filter(target_uuid=uuid).exists())
        self.as_("admin")
        self.assertEqual(self.client.get(f"{BASE}/requests/{uuid}/").status_code, 404)
        self.assertEqual(self.client.get(f"{BASE}/files/{file_uuid}/download/").status_code, 404)
        self.assertNotIn(uuid, [r["uuid"] for r in self.client.get(f"{BASE}/requests/?scope=all").data["results"]])
        self.assertEqual(self.remove("admin", uuid).status_code, 404)

    def test_failed_delete_keeps_the_files(self):
        from pathlib import Path
        from django.conf import settings
        uuid = self.create().data["uuid"]
        keys = list(RequestFile.objects.filter(request_id=uuid).values_list("storage_key", flat=True))
        self.as_("admin")
        r = self.client.post(f"{BASE}/requests/{uuid}/delete/", {"reason": "x", "expected_version": 999}, format="json")
        self.assertEqual(r.status_code, 409)
        self.assertTrue(all((Path(settings.MEDIA_ROOT) / k).exists() for k in keys))
        self.assertTrue(R.objects.filter(pk=uuid).exists())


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
        # read the stream to the end: the test client then closes the file itself without closing the test DB connection
        b"".join(r.streaming_content)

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
            if expected == 200:
                b"".join(z.streaming_content)  # read to the end; response.close() would close the test PostgreSQL connection

    def test_archive_summary_counts_and_zip(self):
        self.create()
        # An old "Đề nghị chi tiền" from before ADR-0100 still counts in the archive.
        from .models import ResourceType
        now = timezone.now()
        R.objects.create(number=99, kind="payment_request", group="resource", resource_type=ResourceType.objects.get(code="chatgpt"), quantity=3,
                         amount=1500000, due_date=timezone.localdate(), level="high", content="Cũ", requester=self.u("ngoc").employee_profile,
                         sent_at=now, step_started_at=now)
        today = timezone.localdate()
        self.as_("ktt")
        r = self.client.get(f"{BASE}/archive/", {"year": today.year, "month": today.month})
        kinds = {k["kind"]: (k["count"], k["amount"]) for k in r.data["summary"]["by_kind"]}
        self.assertEqual(kinds["payment_request"], (1, 1500000))
        self.assertEqual(kinds["other"], (1, None))
        self.assertEqual(r.data["summary"]["resources"][0]["quantity"], 3)
        self.assertEqual(sum(c["count"] for c in r.data["calendar"]), 2)
        filtered = self.client.get(f"{BASE}/archive/", {"year": today.year, "month": today.month, "kind": "payment_request"})
        self.assertEqual(len(filtered.data["results"]), 1)
        z = self.client.get(f"{BASE}/archive/zip/", {"year": today.year, "month": today.month})
        names = zipfile.ZipFile(io.BytesIO(b"".join(z.streaming_content))).namelist()
        self.assertEqual(len(names), 1)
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


class PurchasePaymentTests(Base):
    """ADR-0100: Duyệt chủ trương (có cho mua không) rồi Đề nghị thanh toán (chi tiền, Kế toán trưởng khoá)."""

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        from .models import PurchaseCategory
        staff_group = Group.objects.get(name="People Staff")

        def make(username, code, job_title=""):
            user = U.objects.create_user(username=username, password="x")
            user.groups.set([staff_group])
            Employee.objects.create(identity_user=user, employee_code=code, display_name=code, employment_status="official", job_title=job_title)
            return user

        cls.ktth = make("ktth.demo", "KTTH01", "Kế toán")
        cls.tpm = make("tpm.demo", "TPM01")
        cls.hoa = make("hoa.demo", "HOA01")
        ApprovalPosition.objects.create(position="general_accountant", employee=cls.ktth.employee_profile)
        ApprovalPosition.objects.create(position="purchase_head", employee=cls.tpm.employee_profile)
        cls.vattu = PurchaseCategory.objects.create(name="Vật tư", buyer=cls.hoa.employee_profile)
        cls.empty = PurchaseCategory.objects.create(name="Chưa có người mua")

    def purchase(self, who="staff", category=None, **fields):
        self.as_(who)
        data = {"kind": "purchase", "category": str((category or self.vattu).pk), "due_date": (timezone.localdate() + timedelta(days=3)).isoformat(),
                "level": "medium", "content": "Máy in laser A4"}
        data.update(fields)
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f"{BASE}/requests/", data, format="multipart")

    def payment(self, parent, who="staff", amount=2990000, files=None):
        self.as_(who)
        data = {"kind": "payment", "parent": parent, "amount": amount, "due_date": (timezone.localdate() + timedelta(days=1)).isoformat(),
                "level": "high", "content": "Thanh toán máy in", "files": files if files is not None else [png()]}
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f"{BASE}/requests/", data, format="multipart")

    def act(self, who, uuid, decision="approve", note="", **extra):
        self.as_(who)
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f"{BASE}/requests/{uuid}/decide/", {"decision": decision, "note": note, **extra}, format="json")

    def quote(self, who, uuid, vendor, price, file=None):
        self.as_(who)
        data = {"vendor": vendor, "description": "Máy in", "price": price}
        if file:
            data["file"] = file
        return self.client.post(f"{BASE}/requests/{uuid}/quotes/", data, format="multipart")

    def first_quote(self, uuid):
        return str(R.objects.get(pk=uuid).quotes.first().pk)

    def approved_purchase(self, who="staff"):
        uuid = self.purchase(who).data["uuid"]
        self.act("leader", uuid)
        self.quote("hoa", uuid, "An Phát", 2990000)
        self.act("hoa", uuid)
        self.act("leader", uuid, quote=self.first_quote(uuid))
        self.act("tpm", uuid)
        self.act("ceo", uuid)
        self.act("tl", uuid)
        self.assertEqual(R.objects.get(pk=uuid).status, "approved")
        return uuid

    def test_purchase_flow_quotes_and_amount_from_the_confirmed_quote(self):
        r = self.purchase()
        self.assertEqual(r.status_code, 201, r.data)  # no file needed
        uuid = r.data["uuid"]
        self.assertEqual((r.data["step_key"], r.data["step_labels"][1]), ("leader", "Bộ phận mua gửi báo giá"))
        self.assertEqual(self.act("leader", uuid).data["step_key"], "buyer")
        # Only the buyer of the item group quotes; at least one quote; at most three.
        self.assertEqual(self.act("hoa", uuid).status_code, 400)
        self.assertEqual(self.quote("tpm", uuid, "X", 1).status_code, 404)  # tpm cannot even see it yet
        self.assertEqual(self.quote("hoa", uuid, "Phong Vũ", 3290000, png("bao-gia.png")).status_code, 200)
        self.assertEqual(self.quote("hoa", uuid, "An Phát", 2990000).status_code, 200)
        self.assertEqual(self.quote("hoa", uuid, "C", 1).status_code, 200)
        self.assertEqual(self.quote("hoa", uuid, "D", 1).status_code, 400)
        self.as_("hoa")
        third = R.objects.get(pk=uuid).quotes.get(vendor="C")
        self.assertEqual(self.client.post(f"{BASE}/requests/{uuid}/quotes/{third.pk}/delete/", {}, format="json").status_code, 200)
        self.assertEqual(self.act("hoa", uuid).data["step_key"], "leader_quote")
        # The Leader must pick one of this request's quotes.
        self.assertEqual(self.act("leader", uuid).status_code, 400)
        chosen = R.objects.get(pk=uuid).quotes.get(vendor="An Phát")
        r = self.act("leader", uuid, quote=str(chosen.pk))
        self.assertEqual((r.data["amount"], r.data["step_key"]), (2990000, "purchase_head"))
        self.assertTrue(next(q for q in r.data["quotes"] if q["vendor"] == "An Phát")["chosen"])
        self.act("tpm", uuid)
        self.act("ceo", uuid)
        r = self.act("tl", uuid)
        self.assertEqual((r.data["status"], r.data["status_label"]), ("approved", "Đã duyệt chủ trương"))
        self.as_("staff")
        self.assertTrue(self.client.get(f"{BASE}/requests/{uuid}/").data["can_pay"])
        self.assertTrue(Notification.objects.filter(target_uuid=uuid, title__contains="đã duyệt chủ trương").exists())

    def test_purchase_steps_do_not_send_back_and_ceo_may_refuse(self):
        uuid = self.purchase().data["uuid"]
        self.assertEqual(self.act("leader", uuid, "reject", "Đổi loại").status_code, 400)
        self.act("leader", uuid)
        self.quote("hoa", uuid, "An Phát", 2990000)
        self.act("hoa", uuid)
        self.act("leader", uuid, quote=self.first_quote(uuid))
        self.assertEqual(self.act("tpm", uuid, "refuse", "Không").status_code, 400)
        self.act("tpm", uuid)
        self.assertEqual(self.act("ceo", uuid, "refuse").status_code, 400)  # reason required
        r = self.act("ceo", uuid, "refuse", "Chưa cần mua")
        self.assertEqual((r.data["status"], r.data["status_label"]), ("refused", "Không duyệt"))
        # Not approved: nothing to pay.
        r = self.payment(uuid)
        self.assertEqual(r.status_code, 400)
        self.assertIn("parent", r.data["errors"])

    def test_payment_flow_returns_voucher_and_lock(self):
        parent = self.approved_purchase()
        self.assertEqual(self.payment(parent, amount=3000000).status_code, 400)  # above the approved 2.990.000
        self.assertEqual(self.payment(parent, files=[]).status_code, 400)        # invoice required
        self.assertEqual(self.payment(parent, who="ngoc").status_code, 400)      # someone else's chủ trương
        r = self.payment(parent)
        self.assertEqual(r.status_code, 201, r.data)
        uuid = r.data["uuid"]
        self.assertEqual(r.data["parent"]["uuid"], parent)
        self.assertEqual(self.payment(parent).status_code, 400)  # paid once
        # Leader sends back; resubmission returns to the Leader.
        self.assertEqual(self.act("leader", uuid, "reject", "Thiếu hoá đơn VAT").data["status_label"], "Trả về · chờ bổ sung")
        self.as_("staff")
        r = self.client.post(f"{BASE}/requests/{uuid}/resubmit/", {"note": "Đã thêm VAT", "files": [png("vat.png")]}, format="multipart")
        self.assertEqual((r.data["status"], r.data["step_key"]), ("in_review", "leader"))
        self.act("leader", uuid)
        # ADR-0104: Trưởng bộ phận mua right after the Leader; no sending back there.
        self.assertEqual(R.objects.get(pk=uuid).current_key, "purchase_head")
        self.assertEqual(self.act("tpm", uuid, "reject", "x").status_code, 400)
        self.act("tpm", uuid)
        self.assertEqual(self.act("tl", uuid, "reject", "Sai số tiền").data["status"], "rejected")
        self.as_("staff")
        self.client.post(f"{BASE}/requests/{uuid}/resubmit/", {"note": "Đã sửa"}, format="multipart")
        self.assertEqual(R.objects.get(pk=uuid).current_key, "payment_acc")
        self.act("tl", uuid)
        for who in ("ktth", "ktt"):
            self.assertEqual(self.act(who, uuid, "reject", "x").status_code, 400, who)  # only Leader and KT thanh toán send back
            self.assertEqual(self.act(who, uuid).status_code, 200, who)
        # Trợ lý is a step of its own before the CEO, and does not stand in for the CEO here.
        self.assertEqual(R.objects.get(pk=uuid).current_key, "assistant")
        self.assertEqual(self.act("ceo", uuid).status_code, 403)
        self.assertEqual(self.act("kt", uuid, "reject", "x").status_code, 400)
        self.assertEqual(self.act("kt", uuid).status_code, 200)
        self.assertEqual(R.objects.get(pk=uuid).current_key, "ceo")
        self.assertEqual(self.act("kt", uuid).status_code, 403)
        self.assertEqual(self.act("ceo", uuid).status_code, 200)
        self.assertEqual(R.objects.get(pk=uuid).current_key, "cashier")
        self.assertEqual(self.act("tq", uuid).status_code, 400)  # voucher number required
        self.assertEqual(self.act("tq", uuid, voucher_no="PC-120").data["voucher_no"], "PC-120")
        # Paid but not locked: pending for the chief accountant.
        self.as_("ktt")
        self.assertEqual(self.client.get(f"{BASE}/form-options/").data["pending_lock"], 1)
        self.assertIn(uuid, {x["uuid"] for x in self.client.get(f"{BASE}/requests/?scope=todo").data["results"]})
        self.assertEqual(self.act("ktt", uuid).status_code, 400)  # must confirm the final check
        r = self.act("ktt", uuid, confirm_lock=True)
        self.assertEqual((r.data["status"], r.data["status_label"]), ("approved", "Đã khoá hoàn tất"))
        self.as_("ktt")
        self.assertEqual(self.client.get(f"{BASE}/form-options/").data["pending_lock"], 0)

    def test_leader_creator_skips_leader_step_and_confirms_the_quote(self):
        uuid = self.purchase("leader").data["uuid"]
        self.assertEqual(R.objects.get(pk=uuid).current_key, "buyer")
        self.quote("hoa", uuid, "An Phát", 2990000)
        self.act("hoa", uuid)
        self.as_("leader")
        self.assertTrue(self.client.get(f"{BASE}/requests/{uuid}/").data["can_decide"])
        self.assertEqual(self.act("leader", uuid, quote=self.first_quote(uuid)).data["step_key"], "purchase_head")
        self.act("tpm", uuid)
        self.act("ceo", uuid)
        self.act("tl", uuid)
        # Payment of a Leader's own request starts at Trưởng bộ phận mua.
        r = self.payment(uuid, who="leader")
        self.assertEqual(r.data["step_key"], "purchase_head", r.data)

    def test_ceo_creator_skips_ceo_step(self):
        uuid = self.purchase("ceo").data["uuid"]
        self.assertEqual(R.objects.get(pk=uuid).current_key, "buyer")
        self.quote("hoa", uuid, "An Phát", 2990000)
        self.act("hoa", uuid)
        self.act("ceo", uuid, quote=self.first_quote(uuid))
        self.act("tpm", uuid)
        self.assertEqual(R.objects.get(pk=uuid).current_key, "receive")

    def test_item_group_without_buyer_needs_a_picked_buyer(self):
        r = self.purchase(category=self.empty)
        self.assertEqual(r.status_code, 400)
        self.assertIn("stand_in", r.data["errors"])

    def test_visibility_follows_the_steps(self):
        uuid = self.purchase().data["uuid"]
        self.as_("hoa")
        self.assertEqual(self.client.get(f"{BASE}/requests/{uuid}/").status_code, 404)  # not at the quoting step yet
        self.act("leader", uuid)
        self.as_("hoa")
        self.assertEqual(self.client.get(f"{BASE}/requests/{uuid}/").status_code, 200)
        for who in ("tpm", "other"):
            self.as_(who)
            self.assertEqual(self.client.get(f"{BASE}/requests/{uuid}/").status_code, 404, who)

    def test_category_settings_ceo_and_admin_only(self):
        self.as_("staff")
        self.assertEqual(self.client.get(f"{BASE}/settings/categories/").status_code, 403)
        self.assertEqual(self.client.post(f"{BASE}/settings/categories/", {"name": "Trà sữa"}, format="json").status_code, 403)
        self.as_("ceo")
        r = self.client.post(f"{BASE}/settings/categories/", {"name": "Trà sữa", "buyer_uuid": str(self.hoa.employee_profile.pk)}, format="json")
        self.assertEqual((r.status_code, r.data["buyer"]["code"]), (201, "HOA01"))
        self.assertEqual(self.client.post(f"{BASE}/settings/categories/", {"name": "trà sữa"}, format="json").status_code, 400)
        r = self.client.patch(f"{BASE}/settings/categories/{r.data['uuid']}/", {"is_active": False, "buyer_uuid": None}, format="json")
        self.assertEqual((r.data["is_active"], r.data["buyer"]), (False, None))
        self.as_("staff")
        names = [c["name"] for c in self.client.get(f"{BASE}/form-options/").data["categories"]]
        self.assertNotIn("Trà sữa", names)

    def test_positions_include_general_accountant_and_purchase_head(self):
        self.as_("ceo")
        data = self.client.get(f"{BASE}/settings/positions/").data
        self.assertEqual((data["general_accountant"]["code"], data["purchase_head"]["code"]), ("KTTH01", "TPM01"))

    def test_admin_cannot_delete_a_purchase_that_has_a_payment(self):
        parent = self.approved_purchase()
        pay = self.payment(parent).data["uuid"]
        self.as_("admin")
        self.assertEqual(self.client.post(f"{BASE}/requests/{parent}/delete/", {"reason": "Nhầm"}, format="json").status_code, 400)
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.post(f"{BASE}/requests/{pay}/delete/", {"reason": "Nhầm"}, format="json").status_code, 204)
            self.assertEqual(self.client.post(f"{BASE}/requests/{parent}/delete/", {"reason": "Nhầm"}, format="json").status_code, 204)
