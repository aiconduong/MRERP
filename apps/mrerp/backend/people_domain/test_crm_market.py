"""ADR-0087: the CRM context carries each employee's market and each Team's shared market."""
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient
from people_domain.crm_bridge import team_market
from people_domain.models import CRMAccessGrant, Employee


class TeamMarketRuleTests(TestCase):
    def test_one_shared_market_mixed_or_none(self):
        self.assertEqual(team_market({'PH'}), {'market': 'PH', 'markets': ['PH']})
        self.assertEqual(team_market({'TH', 'PH'}), {'market': '', 'markets': ['PH', 'TH']})
        self.assertEqual(team_market(set()), {'market': '', 'markets': []})


class ContextMarketTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='qa-crm-only-password', verbosity=0)

    def context(self, who):
        client = APIClient(); client.force_authenticate(who.identity_user)
        response = client.get('/api/v1/integrations/crm/context/')
        self.assertEqual(response.status_code, 200)
        return response.data

    def test_team_market_follows_members_and_mixed_team_is_flagged(self):
        ceo = Employee.objects.get(identity_user__username='ceo.demo')
        staff = Employee.objects.get(identity_user__username='staff.demo')
        CRMAccessGrant.objects.update_or_create(employee=ceo, defaults={'role': 'ceo'})
        members = Employee.objects.filter(team_id=staff.team_id, employment_status__in=['probation', 'official'])
        members.update(market='TH')
        data = self.context(ceo)
        team = next(t for t in data['teams'] if t['uuid'] == str(staff.team_id))
        self.assertEqual((team['market'], team['markets']), ('TH', ['TH']))
        self.assertTrue(all(e['market'] == 'TH' for e in data['employees'] if e['team_uuid'] == str(staff.team_id)))
        Employee.objects.filter(pk=staff.pk).update(market='MY')
        team = next(t for t in self.context(ceo)['teams'] if t['uuid'] == str(staff.team_id))
        self.assertEqual((team['market'], team['markets']), ('', ['MY', 'TH']))

    def test_ads_sees_only_own_team_market(self):
        staff = Employee.objects.get(identity_user__username='staff.demo')
        CRMAccessGrant.objects.create(employee=staff, role='ads')
        Employee.objects.filter(pk=staff.pk).update(market='PH')
        data = self.context(staff)
        self.assertEqual([t['uuid'] for t in data['teams']], [str(staff.team_id)])
        self.assertEqual(data['employees'][0]['market'], 'PH')
