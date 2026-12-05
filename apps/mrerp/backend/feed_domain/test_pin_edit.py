import json

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import override_settings
from rest_framework.test import APITestCase

from people_domain.models import AuditEvent

from .models import Post


# User 03/12/2026 (ADR-0132): the "⋯" menu of a Bảng tin post can pin (HR/CEO, at most 3) and edit (author, content only).
@override_settings(MEDIA_ROOT="test-media-feed")
class FeedPinEditTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_demo", password="Test-only-1234!")

    def login_as(self, username):
        user = get_user_model().objects.get(username=username)
        self.client.force_authenticate(user)
        return user

    def create_post(self, content="Bài thử", **overrides):
        payload = {"content": content, "company_scope": "true", "employee_uuids": json.dumps([]), "team_uuids": json.dumps([]), "is_official": "false"}
        payload.update(overrides)
        response = self.client.post("/api/v1/feed/posts/", payload, format="multipart")
        self.assertEqual(response.status_code, 201)
        return response.data["uuid"]

    def pin(self, uuid, method="put"):
        return getattr(self.client, method)(f"/api/v1/feed/posts/{uuid}/pin/")

    def test_hr_pins_post_and_it_comes_first_for_everyone(self):
        self.login_as("staff.demo")
        older = self.create_post("Bài cũ")
        self.create_post("Bài mới")
        self.login_as("hr.demo")
        response = self.pin(older)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["pinned"])
        self.login_as("other.demo")
        first = self.client.get("/api/v1/feed/posts/").data["results"][0]
        self.assertEqual(str(first["uuid"]), str(older))
        self.assertTrue(first["pinned"])
        self.assertFalse(first["can_pin"])
        self.assertTrue(AuditEvent.objects.filter(action="feed.post.pinned").exists())

    def test_unpin_restores_time_order(self):
        self.login_as("hr.demo")
        older = self.create_post("Bài cũ")
        newer = self.create_post("Bài mới")
        self.assertEqual(self.pin(older).status_code, 200)
        self.assertEqual(self.pin(older, "delete").status_code, 200)
        first = self.client.get("/api/v1/feed/posts/").data["results"][0]
        self.assertEqual(str(first["uuid"]), str(newer))
        self.assertFalse(first["pinned"])

    def test_staff_and_leader_cannot_pin(self):
        self.login_as("staff.demo")
        uuid = self.create_post()
        self.assertEqual(self.pin(uuid).status_code, 403)
        self.login_as("leader.demo")
        self.assertEqual(self.pin(uuid).status_code, 403)
        self.assertIsNone(Post.objects.get(pk=uuid).pinned_at)

    def test_at_most_three_pins(self):
        self.login_as("hr.demo")
        uuids = [self.create_post(f"Bài {index}") for index in range(4)]
        for uuid in uuids[:3]:
            self.assertEqual(self.pin(uuid).status_code, 200)
        self.assertEqual(self.pin(uuids[3]).status_code, 400)
        self.assertEqual(Post.objects.filter(pinned_at__isnull=False).count(), 3)

    def test_cannot_pin_post_outside_own_view(self):
        staff = self.login_as("staff.demo")
        uuid = self.create_post(company_scope="false", team_uuids=json.dumps([str(staff.employee_profile.team_id)]))
        self.login_as("hr.demo")
        self.assertEqual(self.pin(uuid).status_code, 404)

    def test_author_edits_content_and_post_is_marked_edited(self):
        self.login_as("staff.demo")
        uuid = self.create_post("Nội dung đầu")
        response = self.client.patch(f"/api/v1/feed/posts/{uuid}/", {"content": "  Nội dung đã sửa  "}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["content"], "Nội dung đã sửa")
        self.assertIsNotNone(response.data["edited_at"])
        self.assertTrue(response.data["can_edit"])
        event = AuditEvent.objects.filter(action="feed.post.edited").latest("created_at")
        self.assertNotIn("Nội dung", json.dumps(event.changes, ensure_ascii=False))

    def test_edit_only_changes_content(self):
        staff = self.login_as("staff.demo")
        uuid = self.create_post("Nội dung đầu")
        self.client.patch(f"/api/v1/feed/posts/{uuid}/", {"content": "Mới", "company_scope": False, "is_official": True, "team_uuids": [str(staff.employee_profile.team_id)]}, format="json")
        post = Post.objects.get(pk=uuid)
        self.assertTrue(post.company_scope)
        self.assertFalse(post.is_official)
        self.assertEqual(post.audience_teams.count(), 0)

    def test_others_cannot_edit_even_moderators(self):
        self.login_as("staff.demo")
        uuid = self.create_post("Nội dung đầu")
        for username in ["other.demo", "hr.demo"]:
            self.login_as(username)
            self.assertEqual(self.client.patch(f"/api/v1/feed/posts/{uuid}/", {"content": "x"}, format="json").status_code, 403)
            self.assertFalse(self.client.get("/api/v1/feed/posts/").data["results"][0]["can_edit"])
        self.assertEqual(Post.objects.get(pk=uuid).content, "Nội dung đầu")

    def test_empty_content_rejected_and_deleted_post_not_editable(self):
        self.login_as("staff.demo")
        uuid = self.create_post("Nội dung đầu")
        self.assertEqual(self.client.patch(f"/api/v1/feed/posts/{uuid}/", {"content": "   "}, format="json").status_code, 400)
        self.assertEqual(self.client.delete(f"/api/v1/feed/posts/{uuid}/").status_code, 204)
        self.assertEqual(self.client.patch(f"/api/v1/feed/posts/{uuid}/", {"content": "Sau xóa"}, format="json").status_code, 404)

    def test_inactive_employee_blocked(self):
        user = self.login_as("hr.demo")
        uuid = self.create_post()
        employee = user.employee_profile
        employee.employment_status = employee.EmploymentStatus.TERMINATED
        employee.save(update_fields=["employment_status"])
        self.assertEqual(self.pin(uuid).status_code, 403)
        self.assertEqual(self.client.patch(f"/api/v1/feed/posts/{uuid}/", {"content": "x"}, format="json").status_code, 403)
