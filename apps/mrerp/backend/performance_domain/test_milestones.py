from decimal import Decimal
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient
from people_domain.models import Employee
from rewards_domain.models import RankingSnapshot
from dashboard_domain.models import Notification
from .milestones import award
from .models import MonthlyMilestone


class MilestoneTests(TestCase):
    @classmethod
    def setUpTestData(cls): call_command('seed_demo',password='Local-Demo-1234!')
    def setUp(self):
        self.client=APIClient();self.staff=Employee.objects.get(identity_user__username='staff.demo')
        self.url='/api/v1/performance/milestones/'
        self.login('staff.demo')
    def login(self,name): self.client.force_authenticate(get_user_model().objects.get(username=name))
    def submit(self,target=100000000,**extra):
        return self.client.post(self.url,{'month':'2026-09','target':target,**extra},format='json')
    def decide(self,row,action='approve',reason=''):
        return self.client.patch(self.url,{'uuid':str(row.pk),'version':row.version,'action':action,'reason':reason},format='json')
    def test_all_tier_boundaries_and_non_progressive(self):
        for actual,rate in [(99999999,'0'),(100000000,'3'),(130000000,'3.5'),(210000000,'4'),(300000000,'4.5'),(400000000,'5'),(500000000,'6'),(600000000,'6.5')]:
            self.assertEqual(award(Decimal(actual))[0],Decimal(rate))
        self.assertEqual(award(Decimal(150000000)),(Decimal('3.5'),Decimal(5250000)))
        self.assertEqual(award(Decimal(-100))[1],0)
    def test_submit_return_resubmit_approve_and_stale_version(self):
        self.assertEqual(self.submit().status_code,201)
        row=MonthlyMilestone.objects.get()
        self.assertEqual(self.submit().status_code,400)
        self.assertEqual(self.decide(row).status_code,403)
        self.login('leader.demo')
        self.assertEqual(self.decide(row,'return').status_code,400)
        self.assertEqual(self.decide(row,'return','Chọn lại mốc phù hợp').status_code,200)
        row.refresh_from_db();self.login('staff.demo')
        self.assertEqual(self.submit(130000000,version=row.version).status_code,201)
        row.refresh_from_db();self.login('leader.demo');self.assertEqual(self.decide(row).status_code,200)
        self.assertEqual(self.decide(row).status_code,400)
        row.refresh_from_db();self.assertEqual(len(row.history),4)
        leader = Employee.objects.get(identity_user__username='leader.demo')
        self.assertEqual(Notification.objects.filter(recipient=leader, target_uuid=row.pk).count(), 2)
        notices = Notification.objects.filter(recipient=self.staff, target_uuid=row.pk)
        self.assertEqual(notices.count(), 2)
        self.assertTrue(notices.filter(title='Leader yêu cầu chọn lại mốc KPI', body__contains='Chọn lại mốc phù hợp').exists())
        self.assertTrue(notices.filter(title='Leader đã duyệt mốc KPI').exists())
        self.assertFalse(Notification.objects.filter(recipient__identity_user__username='other.demo', target_uuid=row.pk).exists())
        self.login('staff.demo');self.assertEqual(self.submit(version=row.version).status_code,400)
    def test_scope_missing_capability_inactive_and_redaction(self):
        self.submit();row=MonthlyMilestone.objects.get()
        self.login('other.demo');self.assertEqual(self.client.get(self.url,{'month':'2026-09'}).data['results'],[])
        self.assertEqual(self.decide(row).status_code,404)
        user=get_user_model().objects.get(username='staff.demo');user.groups.clear();self.client.force_authenticate(user)
        self.assertEqual(self.client.get(self.url,{'month':'2026-09'}).status_code,403)
        self.assertEqual(self.submit().status_code,403)
        user.is_active=False;user.save();self.assertEqual(self.client.get(self.url,{'month':'2026-09'}).status_code,403)
    def test_result_uses_actual_not_target_and_marks_incomplete(self):
        self.submit(600000000);row=MonthlyMilestone.objects.get();self.login('leader.demo');self.decide(row)
        snapshot=RankingSnapshot.objects.create(month='2026-09',generation=1,ads_generation=1,ads_data={'profit':{'results':[{'employee_uuid':str(self.staff.pk),'sales':'200000000','ad_cost':'50000000','complete':True},{'employee_uuid':'other','sales':'999999999','ad_cost':'0'}]}})
        self.login('staff.demo');result=self.client.get(self.url,{'month':'2026-09'}).data['results'][0]
        self.assertEqual(result['bonus'],'5250000');self.assertEqual(result['actual'],'150000000');self.assertFalse(result['met']);self.assertFalse(result['provisional'])
        self.assertNotIn('999999999',str(result))
        snapshot.ads_failed=True;snapshot.save();result=self.client.get(self.url,{'month':'2026-09'}).data['results'][0]
        self.assertTrue(result['provisional']);self.assertEqual(result['bonus'],'5250000')
    def test_missing_is_not_zero_bonus(self):
        self.submit();result=self.client.get(self.url,{'month':'2026-09'}).data['results'][0]
        self.assertIsNone(result['actual']);self.assertIsNone(result['bonus']);self.assertTrue(result['provisional'])
    def test_overview_without_registration_scope_and_no_writes(self):
        RankingSnapshot.objects.create(month='2026-09',generation=1,ads_generation=1,ads_data={'profit':{'results':[{'employee_uuid':str(self.staff.pk),'sales':'200000000','ad_cost':'50000000','complete':True}]}})
        data=self.client.get(self.url,{'month':'2026-09'}).data
        self.assertEqual(data['results'],[])
        self.assertEqual(len(data['overview']),1)
        row=data['overview'][0]
        self.assertEqual(row['employee_uuid'],str(self.staff.pk))
        self.assertEqual(row['bonus'],'5250000')
        self.assertEqual(row['sales'],'200000000')
        self.assertEqual(row['cpqc'],'50000000')
        self.assertEqual(row['status'],'none')
        self.assertIsNone(row['uuid']);self.assertIsNone(row['target'])
        self.assertFalse(row['can_decide']);self.assertEqual(MonthlyMilestone.objects.count(),0)
        self.login('other.demo')
        self.assertNotIn(str(self.staff.pk),str(self.client.get(self.url,{'month':'2026-09'}).data['overview']))
        self.login('leader.demo')
        visible=self.client.get(self.url,{'month':'2026-09'}).data['overview']
        self.assertIn(str(self.staff.pk),[r['employee_uuid'] for r in visible])
        other=Employee.objects.get(identity_user__username='other.demo')
        self.assertNotIn(str(other.pk),[r['employee_uuid'] for r in visible])
        self.staff.employment_status='terminated';self.staff.save()
        self.assertNotIn(str(self.staff.pk),str(self.client.get(self.url,{'month':'2026-09'}).data['overview']))

    def test_excluded_person_cannot_register(self):
        from unittest.mock import patch
        with patch.dict('os.environ', {'ADS_EXCLUDED_EMPLOYEE_UUIDS':str(self.staff.pk)}):
            self.assertEqual(self.submit().status_code,403)
            result=self.client.get(self.url,{'month':'2026-09'}).data
            self.assertFalse(result['can_register'])
            self.assertEqual(result['overview'], [])

    def test_no_team_overview_is_read_only_and_cannot_register(self):
        self.staff.team = None
        self.staff.save(update_fields=['team'])
        for username in ['staff.demo', 'ceo.demo']:
            self.login(username)
            response = self.client.get(self.url, {'month': '2026-09'})
            self.assertEqual(response.status_code, 200)
            item = next(r for r in response.data['overview'] if r['employee_uuid'] == str(self.staff.pk))
            self.assertEqual(item['team_name'], '')
            self.assertEqual(item['status'], 'none')
            self.assertIsNone(item['uuid'])
            self.assertIsNone(item['target'])
            self.assertIsNone(item['actual'])
            self.assertFalse(item['can_decide'])
        self.login('staff.demo')
        self.assertFalse(self.client.get(self.url, {'month': '2026-09'}).data['can_register'])
        self.assertEqual(self.submit().status_code, 403)
        self.assertEqual(MonthlyMilestone.objects.count(), 0)
        self.login('leader.demo')
        self.assertNotIn(str(self.staff.pk), str(self.client.get(self.url, {'month': '2026-09'}).data))

    def test_losing_team_preserves_registered_milestone(self):
        self.assertEqual(self.submit().status_code, 201)
        row = MonthlyMilestone.objects.get()
        before = MonthlyMilestone.objects.values().get(pk=row.pk)
        original_team_name = row.team.name
        self.staff.team = None
        self.staff.save(update_fields=['team'])
        for username in ['staff.demo', 'ceo.demo']:
            self.login(username)
            response = self.client.get(self.url, {'month': '2026-09'})
            self.assertEqual(response.status_code, 200)
            item = next(r for r in response.data['results'] if r['uuid'] == str(row.pk))
            self.assertEqual(item['team_name'], original_team_name)
            self.assertEqual(item['target'], '100000000')
            self.assertFalse(item['can_decide'])
        self.assertEqual(MonthlyMilestone.objects.values().get(pk=row.pk), before)
        self.login('leader.demo')
        self.assertEqual(self.decide(row).status_code, 404)

    def test_inactive_team_cannot_register(self):
        team = self.staff.team
        team.is_active = False
        team.save(update_fields=['is_active'])
        response = self.client.get(self.url, {'month': '2026-09'})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.data['can_register'])
        self.assertEqual(self.submit().status_code, 403)
        self.assertEqual(MonthlyMilestone.objects.count(), 0)
