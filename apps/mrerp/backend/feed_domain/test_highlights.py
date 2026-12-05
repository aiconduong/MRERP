import json
from datetime import date, timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import override_settings
from rest_framework.test import APITestCase

from people_domain.models import Employee


# User 03/12/2026 (ADR-0131): Bảng tin shows this month's birthdays and the last 30 days' newcomers, and filters posts
# by "Thông báo chính thức" / "Team của tôi". Birthdays never expose the year.
TODAY = date(2026, 12, 3)


@override_settings(MEDIA_ROOT="test-media-feed")
class FeedHighlightsTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_demo", password="Test-only-1234!")

    def setUp(self):
        patcher = mock.patch("feed_domain.highlights.timezone.localdate", return_value=TODAY)
        patcher.start()
        self.addCleanup(patcher.stop)

    def login_as(self, username):
        user = get_user_model().objects.get(username=username)
        self.client.force_authenticate(user)
        return user

    def employee(self, username):
        return get_user_model().objects.get(username=username).employee_profile

    def set_fields(self, username, **fields):
        employee = self.employee(username)
        for key, value in fields.items():
            setattr(employee, key, value)
        employee.save(update_fields=list(fields))
        return employee

    def test_birthdays_this_month_without_year_and_newcomers_last_30_days(self):
        self.set_fields("staff.demo", date_of_birth=date(1998, 12, 3), joined_on=TODAY - timedelta(days=2))
        self.set_fields("other.demo", date_of_birth=date(1995, 12, 27), joined_on=TODAY - timedelta(days=31))
        self.set_fields("leader.demo", date_of_birth=date(1990, 11, 30), joined_on=TODAY + timedelta(days=5))
        self.login_as("other.demo")
        response = self.client.get("/api/v1/feed/highlights/")
        self.assertEqual(response.status_code, 200)
        birthdays = response.data["birthdays"]
        self.assertEqual([item["employee_uuid"] for item in birthdays], [str(self.employee("staff.demo").pk), str(self.employee("other.demo").pk)])
        self.assertEqual(birthdays[0]["day"], 3)
        self.assertEqual(birthdays[0]["month"], 12)
        self.assertTrue(birthdays[0]["is_today"])
        self.assertFalse(birthdays[1]["is_today"])
        body = json.dumps(response.data, default=str)
        self.assertNotIn("1998", body)
        self.assertNotIn("date_of_birth", body)
        newcomers = response.data["newcomers"]
        self.assertEqual([item["employee_uuid"] for item in newcomers], [str(self.employee("staff.demo").pk)])
        self.assertEqual(newcomers[0]["joined_on"], str(TODAY - timedelta(days=2)))

    def test_only_the_newest_account_is_greeted_and_never_an_admin(self):
        # User 04/12/2026: "người mới chỉ chào đón tài khoản mới nhất (và chắc chắn không phải tài khoản admin)".
        self.set_fields("staff.demo", joined_on=TODAY - timedelta(days=5))
        self.set_fields("other.demo", joined_on=TODAY - timedelta(days=1))
        admin = self.set_fields("leader.demo", joined_on=TODAY)
        admin.identity_user.is_superuser = True
        admin.identity_user.save(update_fields=["is_superuser"])
        self.login_as("staff.demo")
        newcomers = self.client.get("/api/v1/feed/highlights/").data["newcomers"]
        self.assertEqual([item["employee_uuid"] for item in newcomers], [str(self.employee("other.demo").pk)])
        admin.identity_user.is_superuser = False
        admin.identity_user.is_staff = True
        admin.identity_user.save(update_fields=["is_superuser", "is_staff"])
        newcomers = self.client.get("/api/v1/feed/highlights/").data["newcomers"]
        self.assertEqual([item["employee_uuid"] for item in newcomers], [str(self.employee("other.demo").pk)])

    def test_people_who_left_are_not_listed(self):
        self.set_fields("staff.demo", date_of_birth=date(1998, 12, 10), joined_on=TODAY, employment_status=Employee.EmploymentStatus.TERMINATED)
        self.login_as("other.demo")
        response = self.client.get("/api/v1/feed/highlights/")
        ids = {item["employee_uuid"] for item in response.data["birthdays"] + response.data["newcomers"]}
        self.assertNotIn(str(self.employee("staff.demo").pk), ids)

    def test_inactive_employment_and_missing_capability_are_denied(self):
        user = self.login_as("staff.demo")
        self.set_fields("staff.demo", employment_status=Employee.EmploymentStatus.PAUSED)
        self.assertEqual(self.client.get("/api/v1/feed/highlights/").status_code, 403)
        self.set_fields("staff.demo", employment_status=Employee.EmploymentStatus.OFFICIAL)
        user.groups.clear()
        self.assertEqual(self.client.get("/api/v1/feed/highlights/").status_code, 403)
        self.client.force_authenticate(None)
        self.assertIn(self.client.get("/api/v1/feed/highlights/").status_code, (401, 403))


@override_settings(MEDIA_ROOT="test-media-feed")
class FeedFilterTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_demo", password="Test-only-1234!")

    def login_as(self, username):
        user = get_user_model().objects.get(username=username)
        self.client.force_authenticate(user)
        return user

    def post(self, **overrides):
        payload = {"content": "Tin", "company_scope": "true", "employee_uuids": json.dumps([]), "team_uuids": json.dumps([]), "is_official": "false"}
        payload.update(overrides)
        response = self.client.post("/api/v1/feed/posts/", payload, format="multipart")
        self.assertEqual(response.status_code, 201, response.data)
        return response.data["uuid"]

    def test_official_and_my_team_filters_stay_inside_visible_posts(self):
        self.login_as("hr.demo")
        official = self.post(content="Chính thức", is_official="true")
        staff = self.login_as("staff.demo")
        team = str(staff.employee_profile.team_id)
        normal = self.post(content="Công ty")
        team_post = self.post(content="Team", company_scope="false", team_uuids=json.dumps([team]))

        listed = lambda query: [item["uuid"] for item in self.client.get(f"/api/v1/feed/posts/{query}").data["results"]]
        self.assertEqual(set(listed("")), {official, normal, team_post})
        self.assertEqual(listed("?filter=official"), [official])
        self.assertEqual(listed("?filter=team"), [team_post])
        self.assertEqual(self.client.get("/api/v1/feed/posts/?filter=bogus").status_code, 400)

        # Someone outside the Team still gets nothing from the Team filter.
        self.login_as("other.demo")
        self.assertNotIn(team_post, listed("?filter=team"))
        self.assertNotIn(team_post, listed(""))
