"""ADR-0108 (user 26/11): "a new Team connects Facebook and its cost shows" — for EVERY Team, not only EDU.

Before, a Team that saved its Facebook source had its accounts listed but no read schedule and no CPQC rule,
so the cost report stayed empty until someone configured both by hand (only EDU had them). Now the schedule is
created by itself and no rule is needed (VIT campaigns at the Team's month rate box, like Google)."""
from uuid import uuid4

from django.test import TestCase

from .models import Audit, CampaignAccount, CampaignConnection, CampaignSchedule, CpqcPolicy
from .source_accounts import mirror

LISTING = [{'id': 'act_71', 'name': 'MALAY 01', 'currency': 'USD', 'timezone_name': 'Asia/Shanghai'},
           {'id': 'act_73', 'name': 'MALAY RM', 'currency': 'MYR', 'timezone_name': 'Asia/Kuala_Lumpur'}]


class NewTeamCostTests(TestCase):
    def setUp(self):
        self.actor = uuid4()
        self.team = uuid4()
        self.connection = CampaignConnection.objects.create(team_uuid=self.team, source_id='team-0123456789ab', source_revision='d' * 64)

    def test_new_team_source_gets_a_read_schedule_and_no_invented_rule(self):
        mirror(self.connection, LISTING, self.actor)
        schedule = CampaignSchedule.objects.get(connection=self.connection)
        self.assertEqual((schedule.enabled, schedule.mode, str(schedule.actor_uuid)), (True, 'selective', str(self.actor)))
        self.assertIsNotNone(schedule.next_run_at)
        self.assertFalse(CpqcPolicy.objects.filter(team_uuid=self.team).exists())  # the report's default is enough

    def test_a_schedule_someone_turned_off_is_left_alone(self):
        CampaignSchedule.objects.create(connection=self.connection, actor_uuid=uuid4(), enabled=False)
        mirror(self.connection, LISTING, self.actor)
        self.assertFalse(CampaignSchedule.objects.get(connection=self.connection).enabled)

    def test_shared_source_gets_the_same_schedule(self):
        from .team_cost_setup import ensure
        shared = CampaignConnection.objects.create(team_uuid=uuid4(), source_id='legacy', source_revision='e' * 64)
        CampaignAccount.objects.create(connection=shared, account_id='act_9', name='S', currency='USD', timezone='Asia/Manila', available=True)
        ensure(shared, self.actor)
        self.assertTrue(CampaignSchedule.objects.get(connection=shared).enabled)

    def test_heal_command_fixes_a_team_that_connected_before_this_change(self):
        from django.core.management import call_command
        for row in LISTING:
            CampaignAccount.objects.create(connection=self.connection, account_id=row['id'], name=row['name'],
                                           currency=row['currency'], timezone=row['timezone_name'], available=True)
        Audit.objects.create(actor_uuid=self.actor, action='facebook_source_created', kind='facebook',
                             object_uuid=self.connection.pk, before={}, after={})
        call_command('ensure_team_cost_setup')
        self.assertTrue(CampaignSchedule.objects.get(connection=self.connection).enabled)
        call_command('ensure_team_cost_setup')  # idempotent
        self.assertEqual(CampaignSchedule.objects.filter(connection=self.connection).count(), 1)
