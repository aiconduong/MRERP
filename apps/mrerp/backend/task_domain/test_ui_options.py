from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APITestCase

from people_domain.models import Employee, TeamLeadership
from .models import Recurrence, Task


class TaskUIOptionsTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_demo", password="Test-only-1234!")

    def actor(self, username):
        user = get_user_model().objects.get(username=username)
        self.client.force_authenticate(user)
        return user

    def options(self):
        return self.client.get("/api/v1/tasks/tasks/assignment-options/")

    def test_options_are_minimal_and_scoped_to_led_teams(self):
        leader = self.actor("leader.demo")
        response = self.options()
        self.assertEqual(response.status_code, 200)
        team_id = str(leader.employee_profile.team_id)
        self.assertEqual({str(item["uuid"]) for item in response.data["teams"]}, {team_id})
        self.assertTrue(response.data["assignees"])
        for person in response.data["assignees"]:
            self.assertEqual(str(person["team"]), team_id)
            self.assertEqual(set(person), {"uuid", "display_name", "employee_code", "team", "team_name"})
        other = get_user_model().objects.get(username="other.demo").employee_profile
        self.assertNotIn(str(other.pk), {str(item["uuid"]) for item in response.data["assignees"]})
        TeamLeadership.objects.create(team=other.team, leader=leader.employee_profile)
        expanded = self.options().data
        self.assertIn(str(other.pk), {str(item["uuid"]) for item in expanded["assignees"]})

    def test_personal_options_and_ceo_no_self_assignment(self):
        for username in ["staff.demo", "hr.demo"]:
            actor = self.actor(username)
            data = self.options().data
            expected = [str(actor.employee_profile.pk)] if actor.employee_profile.team_id else []
            self.assertEqual([str(item["uuid"]) for item in data["assignees"]], expected)
            self.assertEqual(data["teams"], [])
        ceo = self.actor("ceo.demo")
        ids = {str(item["uuid"]) for item in self.options().data["assignees"]}
        self.assertNotIn(str(ceo.employee_profile.pk), ids)
        self.assertIn(str(get_user_model().objects.get(username="other.demo").employee_profile.pk), ids)

    def test_paused_employee_is_not_an_assignment_option(self):
        staff = get_user_model().objects.get(username="staff.demo").employee_profile
        staff.employment_status = Employee.EmploymentStatus.PAUSED
        staff.save(update_fields=["employment_status"])
        self.actor("leader.demo")
        self.assertNotIn(str(staff.pk), {str(item["uuid"]) for item in self.options().data["assignees"]})

    def test_options_reject_missing_capability_and_invalid_account_employment(self):
        user = self.actor("staff.demo")
        user.groups.clear()
        self.assertEqual(self.options().status_code, 403)
        leader = self.actor("leader.demo")
        leader.is_active = False
        leader.save(update_fields=["is_active"])
        self.assertEqual(self.options().status_code, 403)
        hr = self.actor("hr.demo")
        hr.employee_profile.employment_status = Employee.EmploymentStatus.TERMINATED
        hr.employee_profile.save(update_fields=["employment_status"])
        self.assertEqual(self.options().status_code, 403)

    def test_task_action_flags_follow_existing_rules_and_completed_lock(self):
        leader = self.actor("leader.demo")
        staff = get_user_model().objects.get(username="staff.demo").employee_profile
        task = Task.objects.create(title="Chuẩn bị báo cáo", creator=leader.employee_profile, assignee=staff, team=staff.team, due_at=timezone.now() + timedelta(days=1))
        path = f"/api/v1/tasks/tasks/{task.pk}/"
        data = self.client.get(path).data
        self.assertTrue(data["can_edit"])
        self.assertTrue(data["can_add_brief"])
        self.assertFalse(data["can_add_evidence"])
        self.assertFalse(data["can_submit"])
        self.actor("staff.demo")
        data = self.client.get(path).data
        self.assertFalse(data["can_edit"])
        self.assertFalse(data["can_add_brief"])
        self.assertTrue(data["can_add_evidence"])
        self.assertTrue(data["can_submit"])
        self.assertEqual(self.client.patch(path, {"title": "Không được sửa"}, format="json").status_code, 403)
        self.actor("other.demo")
        self.assertEqual(self.client.get(path).status_code, 404)
        task.status = Task.Status.COMPLETED
        task.save(update_fields=["status"])
        self.actor("leader.demo")
        data = self.client.get(path).data
        self.assertFalse(data["can_edit"])
        self.assertFalse(data["can_review"])
        self.assertFalse(data["can_submit"])

    def test_recurrence_commands_are_hidden_from_non_creator(self):
        leader = self.actor("leader.demo")
        staff = get_user_model().objects.get(username="staff.demo").employee_profile
        now = timezone.now()
        recurrence = Recurrence.objects.create(title="Báo cáo tuần", creator=leader.employee_profile, assignee=staff, team=staff.team, frequency="weekly", start_at=now, next_occurrence_at=now, deadline_offset_minutes=60)
        path = f"/api/v1/tasks/recurrences/{recurrence.pk}/"
        self.assertTrue(self.client.get(path).data["can_manage"])
        self.actor("staff.demo")
        self.assertFalse(self.client.get(path).data["can_manage"])
        self.assertEqual(self.client.post(path + "pause/").status_code, 403)
