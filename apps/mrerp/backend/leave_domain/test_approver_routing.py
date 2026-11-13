from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.core.management import call_command
from rest_framework.test import APITestCase
from people_domain.models import Employee, TeamLeadership
from dashboard_domain.models import Notification
from .models import LeaveRequest


class LeaveApproverRoutingTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)

    def actor(self, name):
        user = get_user_model().objects.get(username=name+'.demo')
        self.client.force_authenticate(user)
        return user

    def create(self, name='staff', **extra):
        self.actor(name)
        return self.client.post('/api/v1/leave/requests/', {'start_date':'2026-11-02', 'end_date':'2026-11-02', 'reason':'Nghỉ riêng', **extra}, format='json')

    def options(self, name):
        self.actor(name)
        return self.client.get('/api/v1/leave/requests/approver-options/')

    def test_defaults_minimal_fields_and_selected_notification(self):
        for name, expected, route in [('staff','leader','team'),('leader','ceo','ceo')]:
            result=self.options(name)
            self.assertEqual(result.status_code,200,result.data)
            self.assertEqual(result.data['route'],route)
            approver=Employee.objects.get(identity_user__username=expected+'.demo')
            self.assertEqual(result.data['default_approver_uuid'],str(approver.pk))
            self.assertEqual(set(result.data['approvers'][0]),{'uuid','employee_code','display_name'})
            created=self.create(name)
            self.assertEqual(created.status_code,201,created.data)
            self.assertEqual(str(created.data['approver_uuid']),str(approver.pk))
            recipients=list(Notification.objects.filter(target_uuid=created.data['uuid']).values_list('recipient_id',flat=True))
            self.assertEqual(recipients,[approver.pk])

    def test_ceo_reviews_leader_but_not_staff_and_hr_cannot_review(self):
        staff=self.create().data['uuid']; leader=self.create('leader').data['uuid']
        self.actor('ceo')
        self.assertEqual([str(r['uuid']) for r in self.client.get('/api/v1/leave/requests/').data['results']],[str(leader)])
        self.assertEqual(self.client.post(f'/api/v1/leave/requests/{staff}/review/',{'decision':'approved'},format='json').status_code,404)
        self.assertEqual(self.client.post(f'/api/v1/leave/requests/{leader}/review/',{'decision':'approved'},format='json').status_code,200)
        self.actor('hr')
        self.assertEqual(self.client.get(f'/api/v1/leave/requests/{leader}/').status_code,404)

    def test_spoofed_self_or_outside_reviewer_rejected(self):
        for name in ['staff','other','hr','ceo']:
            target=Employee.objects.get(identity_user__username=name+'.demo')
            result=self.create(approver_uuid=str(target.pk))
            self.assertEqual(result.status_code,400,result.data)
        self.assertFalse(LeaveRequest.objects.exists())

    def test_options_and_submit_account_employment_and_capability_gates(self):
        for state in ['missing','locked','ended']:
            user=get_user_model().objects.get(username='staff.demo')
            if state=='missing':
                groups=list(user.groups.all());user.groups.clear()
            elif state=='locked':user.is_active=False;user.save()
            else:Employee.objects.filter(identity_user=user).update(employment_status='terminated')
            self.client.force_authenticate(get_user_model().objects.get(pk=user.pk))
            self.assertEqual(self.client.get('/api/v1/leave/requests/approver-options/').status_code,403)
            self.assertEqual(self.client.post('/api/v1/leave/requests/',{},format='json').status_code,403)
            user.groups.set(groups);user.is_active=True;user.save()
            Employee.objects.filter(identity_user=user).update(employment_status='official')

    def test_missing_or_locked_leader_blocks_new_requests(self):
        leader=get_user_model().objects.get(username='leader.demo');leader.is_active=False;leader.save()
        self.assertEqual(self.options('staff').data['approvers'],[])
        self.assertEqual(self.create().status_code,400)
        self.assertFalse(LeaveRequest.objects.exists())

    def test_multiple_leaders_selected_only_and_role_change_rechecks(self):
        other=get_user_model().objects.get(username='other.demo')
        other.user_permissions.add(Permission.objects.get(codename='review_team_leave_request'))
        team=Employee.objects.get(identity_user__username='staff.demo').team
        TeamLeadership.objects.create(team=team,leader=other.employee_profile)
        created=self.create(approver_uuid=str(other.employee_profile.pk))
        self.assertEqual(created.status_code,201,created.data)
        uid=created.data['uuid']
        self.actor('leader')
        self.assertEqual(self.client.get(f'/api/v1/leave/requests/{uid}/').status_code,404)
        self.actor('other')
        self.assertTrue(self.client.get(f'/api/v1/leave/requests/{uid}/').data['can_review'])
        other.user_permissions.clear()
        self.actor('other')
        self.assertEqual(self.client.post(f'/api/v1/leave/requests/{uid}/review/',{'decision':'approved'},format='json').status_code,404)

    def test_legacy_leader_request_and_team_move(self):
        leader=Employee.objects.get(identity_user__username='leader.demo')
        legacy=LeaveRequest.objects.create(requester=leader,requester_team=leader.team,start_date='2026-11-05',end_date='2026-11-05',reason='Legacy')
        self.actor('ceo')
        self.assertTrue(self.client.get(f'/api/v1/leave/requests/{legacy.pk}/').data['can_review'])
        created=self.create().data['uuid']
        Employee.objects.filter(identity_user__username='staff.demo').update(team=None)
        self.actor('leader')
        self.assertEqual(self.client.get(f'/api/v1/leave/requests/{created}/').status_code,404)

    def test_requester_can_change_selected_approver_only_to_eligible_and_audit(self):
        created=self.create().data
        other=get_user_model().objects.get(username='other.demo')
        other.user_permissions.add(Permission.objects.get(codename='review_team_leave_request'))
        TeamLeadership.objects.create(team=Employee.objects.get(identity_user__username='staff.demo').team,leader=other.employee_profile)
        self.actor('staff')
        changed=self.client.patch(f"/api/v1/leave/requests/{created['uuid']}/",{'start_date':'2026-11-03','end_date':'2026-11-03','reason':'Đổi ngày','expected_version':1,'approver_uuid':str(other.employee_profile.pk)},format='json')
        self.assertEqual(changed.status_code,200,changed.data)
        self.assertEqual(str(changed.data['approver_uuid']),str(other.employee_profile.pk))
        self.actor('leader')
        self.assertEqual(self.client.get(f"/api/v1/leave/requests/{created['uuid']}/").status_code,404)
