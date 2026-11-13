from io import StringIO
from django.core.management import call_command
from django.test import TestCase
from .models import Employee, Team, TeamLeadership, TeamMembershipHistory


class TrendSplitTests(TestCase):
    def test_only_approved_leaders_move_and_repeat_is_idempotent(self):
        call_command('seed_demo', password='QA-only-1234!', stdout=StringIO())
        actor = Employee.objects.get(identity_user__username='ceo.demo')
        old = Team.objects.create(code='TREND', name='Trend')
        staff = Employee.objects.create(employee_code='QA_STAFF',display_name='Unclassified',team=old)
        for code, name in [('MRE005','Phạm Hải Ninh'),('MRE020','Vương Đình Tâm')]:
            leader = Employee.objects.create(employee_code=code,display_name=name,team=old,rank='leader')
            TeamLeadership.objects.create(leader=leader,team=old)
        args = dict(actor=actor.employee_code,stdout=StringIO())
        call_command('split_trend_teams', **args)
        self.assertFalse(Team.objects.filter(code='TREND_TEST').exists())
        call_command('split_trend_teams', apply=True, **args)
        for code, team in [('MRE005','TREND_TEST'),('MRE020','TREND_ADS')]:
            person=Employee.objects.get(employee_code=code)
            self.assertEqual(person.team.code,team)
            self.assertEqual(person.team.leaderships.get().leader_id,person.pk)
            self.assertEqual(TeamMembershipHistory.objects.filter(employee=person,from_team=old).count(),1)
        before=TeamMembershipHistory.objects.count()
        call_command('split_trend_teams', apply=True, **args)
        self.assertEqual(TeamMembershipHistory.objects.count(),before)
        staff.refresh_from_db()
        self.assertEqual(staff.team_id,old.pk)
        self.assertEqual(staff.job_title,'')
