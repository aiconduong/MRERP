"""Approved organization split; staff classification remains explicitly pending."""
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from people_domain.models import Employee, Team, TeamLeadership
from people_domain.services import assign_team, audit
from people_domain.capabilities import MANAGE_ORGANIZATION, MANAGE_MEMBERSHIP


class Command(BaseCommand):
    help = 'Prepare Trend Ads/Test with approved leaders; preserve unclassified Trend staff.'

    def add_arguments(self, parser):
        parser.add_argument('--apply', action='store_true')
        parser.add_argument('--actor', required=True)

    @transaction.atomic
    def handle(self, *args, **options):
        actor = Employee.objects.select_related('identity_user').get(employee_code=options['actor'])
        user = actor.identity_user
        if not user or not user.is_active or actor.employment_status not in {'official','probation'} or not user.has_perms([MANAGE_ORGANIZATION, MANAGE_MEMBERSHIP]):
            raise CommandError('Actor lacks organization/membership permissions.')
        old = Team.objects.select_for_update().get(code='TREND', is_active=True)
        moves = [('TREND_TEST','Trend Test','MRE005','Phạm Hải Ninh'), ('TREND_ADS','Trend Ads','MRE020','Vương Đình Tâm')]
        for code, name, employee_code, expected_name in moves:
            leader = Employee.objects.select_for_update().get(employee_code=employee_code, rank='leader')
            if leader.display_name != expected_name or (leader.team_id != old.pk and (not leader.team or leader.team.code != code)):
                raise CommandError('Leader identity or current Team changed; review before applying.')
            target = Team.objects.filter(code=code).first()
            if target and (not target.is_active or target.name != name):
                raise CommandError('Target Team configuration conflicts.')
            if not options['apply']:
                self.stdout.write(f'{employee_code}: {old.code} -> {code}')
                continue
            if not target:
                target = Team.objects.create(code=code, name=name)
                audit(actor=user, action='people.team.created', target=target, changes={'code':code,'name':name})
            if leader.team_id != target.pk:
                assign_team(actor=user, employee=leader, team=target)
            link, created = TeamLeadership.objects.get_or_create(team=target, leader=leader)
            if created:
                audit(actor=user, action='people.leadership.created', target=link, changes={'team':str(target.pk),'leader':str(leader.pk)})
            previous = TeamLeadership.objects.filter(team=old, leader=leader).first()
            if previous:
                pk = str(previous.pk)
                previous.delete()
                audit(actor=user, action='people.leadership.removed', target=old, changes={'leadership_uuid':pk,'leader':str(leader.pk)})
        self.stdout.write(f'Trend staff retained pending classification: {old.members.exclude(rank="leader").count()}')
