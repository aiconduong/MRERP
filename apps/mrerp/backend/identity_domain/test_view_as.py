"""ADR-0095 / ADR-0101: Admin "Xem như": acts as the chosen person, switches freely, audited."""
import time

from django.contrib.auth import get_user_model
from django.core.management import call_command
from rest_framework.test import APITestCase

from people_domain.models import AuditEvent, Employee

from .view_as import SESSION_KEY

U = get_user_model()


class ViewAsTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_demo", password="Test-Only-1234!", verbosity=0)
        admin = U.objects.create_user(username="admin.demo", password="x", is_superuser=True)
        Employee.objects.create(identity_user=admin, employee_code="MRE0", display_name="Administrator", employment_status="official", rank="ceo")

    def staff_uuid(self):
        return str(Employee.objects.get(employee_code="STF01").pk)

    def start(self):
        self.client.force_login(U.objects.get(username="admin.demo"))
        return self.client.post("/api/v1/auth/view-as/", {"employee_uuid": self.staff_uuid()}, format="json")

    def test_admin_acts_as_the_person_switches_and_comes_back(self):
        self.assertEqual(self.start().status_code, 200)
        session = self.client.get("/api/v1/auth/session/").data
        self.assertEqual((session["username"], session["view_as"]["real_code"], session["can_view_as"]), ("staff.demo", "MRE0", True))
        # Reads run as the chosen person (their own scope).
        self.assertEqual(self.client.get("/api/v1/approvals/form-options/").data["team_name"], "Alpha")
        # ADR-0101: writes go through as that person; the audit line names the Admin behind it.
        from approval_domain.models import ApprovalPosition
        ApprovalPosition.objects.create(position="treasurer", employee=Employee.objects.get(employee_code="HRA01"))
        ApprovalPosition.objects.create(position="chief_accountant", employee=Employee.objects.get(employee_code="OTH01"))
        r = self.client.post("/api/v1/approvals/requests/", {"kind": "other", "due_date": "2099-01-01", "level": "low", "content": "Thử",
                                                              "files": [self.png()]}, format="multipart")
        self.assertEqual(r.status_code, 201, r.json())
        self.assertEqual(r.json()["requester"]["code"], "STF01")
        created = AuditEvent.objects.get(action="approval.request.created")
        self.assertEqual((created.actor.username, created.changes["acting_admin"]), ("staff.demo", "admin.demo"))
        # Switch straight to someone else, still from the Admin's real session.
        leader = str(Employee.objects.get(employee_code="LDR01").pk)
        self.assertEqual(self.client.post("/api/v1/auth/view-as/", {"employee_uuid": leader}, format="json").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/auth/session/").data["username"], "leader.demo")
        self.assertEqual(self.client.get("/api/v1/auth/view-as/options/").status_code, 200)
        # Back to the Admin.
        self.assertEqual(self.client.delete("/api/v1/auth/view-as/").status_code, 204)
        self.assertEqual(self.client.get("/api/v1/auth/session/").data["username"], "admin.demo")
        actions = list(AuditEvent.objects.filter(action__startswith="identity.view_as").order_by("created_at").values_list("action", flat=True))
        self.assertEqual(actions, ["identity.view_as.started", "identity.view_as.started", "identity.view_as.ended"])

    def png(self):
        import tempfile
        from django.core.files.uploadedfile import SimpleUploadedFile
        from django.test import override_settings
        self._media = tempfile.TemporaryDirectory()
        self.addCleanup(self._media.cleanup)
        override = override_settings(MEDIA_ROOT=self._media.name)
        override.enable()
        self.addCleanup(override.disable)
        return SimpleUploadedFile("a.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 64, content_type="image/png")

    def test_only_admin_may_view_as(self):
        self.client.force_login(U.objects.get(username="ceo.demo"))
        self.assertEqual(self.client.get("/api/v1/auth/view-as/options/").status_code, 403)
        self.assertEqual(self.client.post("/api/v1/auth/view-as/", {"employee_uuid": self.staff_uuid()}, format="json").status_code, 403)
        self.assertFalse(self.client.get("/api/v1/auth/session/").data["can_view_as"])

    def test_cannot_view_as_self_or_inactive(self):
        self.client.force_login(U.objects.get(username="admin.demo"))
        me = str(Employee.objects.get(employee_code="MRE0").pk)
        self.assertEqual(self.client.post("/api/v1/auth/view-as/", {"employee_uuid": me}, format="json").status_code, 400)
        Employee.objects.filter(employee_code="STF01").update(employment_status="terminated")
        self.assertEqual(self.client.post("/api/v1/auth/view-as/", {"employee_uuid": self.staff_uuid()}, format="json").status_code, 400)

    def test_view_as_expires_and_ends_if_admin_loses_superuser(self):
        self.start()
        session = self.client.session
        session[SESSION_KEY] = {**session[SESSION_KEY], "started": time.time() - 13 * 3600}
        session.save()
        self.assertEqual(self.client.get("/api/v1/auth/session/").data["username"], "admin.demo")
        self.start()
        U.objects.filter(username="admin.demo").update(is_superuser=False)
        self.assertEqual(self.client.get("/api/v1/auth/session/").data["username"], "admin.demo")
