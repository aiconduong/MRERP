from types import SimpleNamespace
from uuid import uuid4
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from .models import WebcakeWebhookInbox


class ReviewScopeTests(TestCase):
    def setUp(self):
        self.team, self.other_team, self.employee, self.other = [uuid4() for _ in range(4)]
        self.client = APIClient()
        self.context = {'role': 'leader', 'employee_uuid': str(uuid4()),
                        'teams': [{'uuid': str(self.team)}], 'employees': []}
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True), token=self.context)
        self.target = self.row(self.team, self.employee, '2026-11-07')
        self.row(self.team, self.employee, '2026-11-06')
        self.row(self.team, self.other, '2026-11-07')
        self.row(self.other_team, self.employee, '2026-11-07')

    def row(self, team, employee, day):
        return WebcakeWebhookInbox.objects.create(organization_id='qa', page_id=uuid4(),
            display_id='1', team_uuid=team, employee_uuid=employee, source_day=day,
            last_received_at=timezone.now(), payload_hash='qa', config_hash='qa')

    def test_person_day_count_and_rows_agree(self):
        params = {'employee': str(self.employee), 'from': '2026-11-07', 'to': '2026-11-07'}
        response = self.client.get('/api/v1/crm/webcake/review/', params)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['count'], 1)
        self.assertEqual(response.data['pending_count'], 1)
        self.assertEqual([r['uuid'] for r in response.data['results']], [str(self.target.pk)])
        response = self.client.get('/api/v1/crm/orders/', params)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['review_count'], 1)

    def test_scope_cannot_be_widened_by_filter(self):
        response = self.client.get('/api/v1/crm/webcake/review/', {'team': str(self.other_team)})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['count'], 0)
        for role in ['ads', 'staff']:
            self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True), token={**self.context, 'role': role})
            self.assertEqual(self.client.get('/api/v1/crm/webcake/review/').status_code, 403)

    def test_invalid_filters_fail_instead_of_returning_all(self):
        for params in [{'employee': 'bad'}, {'from': 'invalid'}, {'from': '2026-11-08', 'to': '2026-11-07'}]:
            self.assertEqual(self.client.get('/api/v1/crm/webcake/review/', params).status_code, 400)

    def test_accepted_excluded_and_pending_badge(self):
        self.target.state = 'excluded'
        self.target.save()
        response = self.client.get('/api/v1/crm/webcake/review/', {'employee':str(self.employee), 'from':'2026-11-07', 'state':'all'})
        self.assertEqual(response.data['count'], 1)
        self.assertEqual(response.data['pending_count'], 0)
