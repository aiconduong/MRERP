from datetime import timedelta
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APITestCase
from people_domain.models import Employee, Team
from .models import HiringRequest, JobOpening, Candidate, Application

class RenewTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo',password='Test-Only-1234!',verbosity=0)
        team=Team.objects.get(code='ALPHA')
        hiring=HiringRequest.objects.create(team=team,requester=Employee.objects.get(employee_code='LDR01'),title='Ads',status='approved',deadline=timezone.localdate()-timedelta(days=1),description='Public content',justification='PRIVATE reason',utilization_plan='PRIVATE plan')
        cls.opening=JobOpening.objects.create(team=team,hiring_request=hiring,title='Ads',slug='renew-ads',published_at=timezone.now(),status='closed',closed_at=timezone.now())
        Application.objects.create(opening=cls.opening,candidate=Candidate.objects.create(full_name='Candidate'))
    def login(self,name):
        self.user=get_user_model().objects.get(username=name);self.client.force_authenticate(self.user)
    def payload(self):
        self.opening.refresh_from_db()
        return {'deadline':str(timezone.localdate()+timedelta(days=7)),'expected_updated_at':self.opening.updated_at.isoformat()}
    def url(self):return f'/api/v1/recruitment/openings/{self.opening.pk}/renew/'
    def test_renew_preserves_content_candidates_and_public_redaction(self):
        self.login('leader.demo')
        data=self.payload()
        self.assertEqual(self.client.get('/api/v1/public/recruitment/openings/renew-ads/').status_code,404)
        response=self.client.post(self.url(),data,format='json')
        self.assertEqual(response.status_code,200,response.data)
        self.assertTrue(response.data['public_available']);self.assertIsNone(response.data['closed_at'])
        self.assertEqual(response.data['content']['justification'],'PRIVATE reason')
        public=self.client.get('/api/v1/public/recruitment/openings/renew-ads/')
        self.assertEqual(public.status_code,200);self.assertNotIn('PRIVATE',str(public.data))
        self.assertEqual(Application.objects.filter(opening=self.opening).count(),1)
        self.assertEqual(self.client.post(self.url(),data,format='json').status_code,409)
    def test_invalid_deadlines_legacy_and_unapproved(self):
        self.login('hr.demo')
        for offset in [-2,-1]:
            data=self.payload();data['deadline']=str(timezone.localdate()+timedelta(days=offset))
            self.assertEqual(self.client.post(self.url(),data,format='json').status_code,400)
        self.opening.published_at=None;self.opening.save()
        self.assertEqual(self.client.post(self.url(),self.payload(),format='json').status_code,400)
        self.opening.published_at=timezone.now();self.opening.save()
        hiring=self.opening.hiring_request;hiring.status='draft';hiring.save()
        self.assertEqual(self.client.post(self.url(),self.payload(),format='json').status_code,400)
    def test_permission_scope_and_employment(self):
        for name in ['staff.demo','other.demo']:
            self.login(name);self.assertEqual(self.client.post(self.url(),self.payload(),format='json').status_code,403)
        self.login('leader.demo');self.user.is_active=False;self.user.save()
        self.assertEqual(self.client.post(self.url(),self.payload(),format='json').status_code,403)
        self.user.is_active=True;self.user.save();employee=self.user.employee_profile;employee.employment_status='ended';employee.save()
        self.assertEqual(self.client.post(self.url(),self.payload(),format='json').status_code,403)

    def test_leader_outside_team_and_missing_manage_capability(self):
        from people_domain.models import TeamLeadership
        from django.contrib.auth.models import Permission
        self.login('leader.demo')
        TeamLeadership.objects.filter(leader=self.user.employee_profile).delete()
        self.assertEqual(self.client.post(self.url(),self.payload(),format='json').status_code,404)
        self.login('ceo.demo')
        permission=Permission.objects.get(codename='manage_candidates')
        for group in self.user.groups.all():group.permissions.remove(permission)
        self.login('ceo.demo')
        self.assertEqual(self.client.post(self.url(),self.payload(),format='json').status_code,403)
