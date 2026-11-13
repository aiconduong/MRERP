from uuid import uuid4
from unittest.mock import patch
from django.test import TestCase
from rest_framework.test import APIClient
from .models import Order
from .tests import context
from .policy import require_write
from rest_framework.exceptions import PermissionDenied


class TeamReadAccessTests(TestCase):
    def setUp(self):
        self.ctx = context('viewer')
        self.ctx.update(team_read_access=True, can_read_contacts=True, write_teams=[])
        self.ctx['teams'] = self.ctx['teams'][:1]
        self.client = APIClient()
        mock = patch('crm_domain.identity.fetch_context', side_effect=lambda r: self.ctx)
        mock.start(); self.addCleanup(mock.stop)
        self.own = Order.objects.create(code='same-team', date='2026-11-01', team_uuid=self.ctx['team_uuid'], employee_uuid=uuid4(), customer_name='QA customer', customer_phone='0900000000')
        self.other = Order.objects.create(code='other-team', date='2026-11-01', team_uuid=uuid4(), employee_uuid=uuid4(), customer_name='Other customer')

    def test_viewer_reads_colleague_contacts_but_not_other_team(self):
        response = self.client.get('/api/v1/crm/orders/')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['count'], 1)
        self.assertEqual(response.data['results'][0]['customer_phone'], '0900000000')
        self.assertEqual(self.client.get(f'/api/v1/crm/orders/{self.other.pk}/').status_code, 404)
        self.assertEqual(self.client.get('/api/v1/crm/orders/', {'team': str(self.other.team_uuid)}).data['count'], 0)

    def test_backoffice_scope_reads_both_without_write(self):
        self.ctx['teams'].append({'uuid': str(self.other.team_uuid), 'name': 'Other', 'code': 'OTHER'})
        self.assertEqual(self.client.get('/api/v1/crm/orders/').data['count'], 2)
        with self.assertRaises(PermissionDenied): require_write(self.ctx, 'orders')
        self.assertEqual(self.client.get('/api/v1/crm/imports/').status_code, 403)

    def test_no_team_has_empty_list_and_guessed_uuid_denied(self):
        self.ctx['teams'] = []
        self.assertEqual(self.client.get('/api/v1/crm/orders/').data['count'], 0)
        self.assertEqual(self.client.get(f'/api/v1/crm/orders/{self.own.pk}/').status_code, 404)

    def test_ads_expanded_read_preserves_legacy_write_denial(self):
        self.ctx['role'] = 'ads'
        response = self.client.get(f'/api/v1/crm/orders/{self.own.pk}/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['customer_phone'], '0900000000')
        with self.assertRaises(PermissionDenied): require_write(self.ctx, 'orders')

    def test_viewer_cannot_read_source_secrets_or_cod(self):
        for url in ['/api/v1/crm/settlements/', '/api/v1/crm/facebook/status/']:
            self.assertIn(self.client.get(url).status_code, [403, 404])
