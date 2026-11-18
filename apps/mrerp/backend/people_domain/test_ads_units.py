"""ADR-0092: a split Team is sent to CRM as two Ads units; Ads staff see only their own unit."""
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient
from people_domain.models import CRMAccessGrant, Employee, Team


class AdsUnitContextTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='qa-crm-only-password', verbosity=0)

    def context(self, who):
        # A fresh user object each time: the profile and its Team are cached on the user instance.
        client = APIClient(); client.force_authenticate(Employee.objects.get(pk=who.pk).identity_user)
        response = client.get('/api/v1/integrations/crm/context/')
        self.assertEqual(response.status_code, 200)
        return response.data

    def setUp(self):
        self.staff = Employee.objects.get(identity_user__username='staff.demo')
        self.ceo = Employee.objects.get(identity_user__username='ceo.demo')
        CRMAccessGrant.objects.update_or_create(employee=self.ceo, defaults={'role': 'ceo'})
        CRMAccessGrant.objects.update_or_create(employee=self.staff, defaults={'role': 'ads'})
        self.team = self.staff.team

    def team_entry(self, data):
        return next(t for t in data['teams'] if t['uuid'] == str(self.team.pk))

    def test_units_only_for_split_teams(self):
        self.assertEqual(self.team_entry(self.context(self.ceo))['units'], [])
        Team.objects.filter(pk=self.team.pk).update(ads_unit_split=True)
        data = self.context(self.ceo)
        self.assertEqual(self.team_entry(data)['units'], ['FB', 'GG'])
        self.assertEqual(data['unit_scope'], {})  # CEO sees every unit

    def test_unit_scope_follows_the_job_title(self):
        Team.objects.filter(pk=self.team.pk).update(ads_unit_split=True)
        for title, scope in [('Ads Facebook', {str(self.team.pk): 'FB'}), ('Ads Google', {str(self.team.pk): 'GG'}),
                             ('Test', {}), ('', {})]:
            Employee.objects.filter(pk=self.staff.pk).update(job_title=title, rank='staff')
            self.assertEqual(self.context(self.staff)['unit_scope'], scope, title)
        Employee.objects.filter(pk=self.staff.pk).update(job_title='Ads Google', rank='leader')
        self.assertEqual(self.context(self.staff)['unit_scope'], {})  # a leader sees both units
        Team.objects.filter(pk=self.team.pk).update(ads_unit_split=False)
        Employee.objects.filter(pk=self.staff.pk).update(rank='staff')
        self.assertEqual(self.context(self.staff)['unit_scope'], {})  # Team not split: no unit limit
