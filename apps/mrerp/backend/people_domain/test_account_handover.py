from datetime import timedelta
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.core.management import call_command
from django.db import connection, connections
from django.test import TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APITestCase, APIClient
from rest_framework.exceptions import ValidationError

from .account_services import change_employment
from .handover_services import HANDOVER_CAPABILITIES, handover_account
from .models import AccountHandover, AuditEvent, Employee, TeamLeadership, CRMAccessGrant
from task_domain.models import Task


class AccountHandoverTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)

    def setUp(self):
        self.hr = get_user_model().objects.get(username='hr.demo')
        self.old_user = get_user_model().objects.get(username='staff.demo')
        self.old = self.old_user.employee_profile
        self.client.force_login(self.hr)
        self.url = f'/api/v1/people/employees/{self.old.pk}/'
        self.today = timezone.localdate()
        self.old = change_employment(actor=self.hr, employee=self.old, command='terminate', note='QA departure')
        self.payload = dict(employee_code='MRE901', display_name='Nhân sự kiểm thử mới', ended_on=str(self.today),
                            joined_on=str(self.today), expected_version=self.old.version, note='QA handover', team=str(self.old.team_id))

    def submit(self, **changes):
        return self.client.post(self.url + 'account/handover/', {**self.payload, **changes}, format='json')

    def test_handover_preserves_history_revokes_old_identity_and_grants_only_staff(self):
        session = APIClient()
        self.old_user.refresh_from_db()
        # Simulate a previously issued session, even though the old employee has left.
        session.force_login(self.old_user)
        task = Task.objects.create(title='Old private task', creator=self.old, assignee=self.old,
                                   team=self.old.team, due_at=timezone.now())
        TeamLeadership.objects.get_or_create(team=self.old.team, leader=self.old)
        CRMAccessGrant.objects.create(employee=self.old, role='ceo')
        self.old_user.user_permissions.add(Permission.objects.get(codename='manage_people_access'))
        self.old_user.is_staff = self.old_user.is_superuser = True
        self.old_user.save()
        result = self.submit()
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(result['Cache-Control'], 'no-store')
        new = Employee.objects.get(pk=result.data['employee']['uuid'])
        self.assertNotEqual(new.pk, self.old.pk)
        self.assertNotEqual(new.identity_user_id, self.old_user.pk)
        self.assertEqual(new.identity_user.username, 'staff.demo')
        self.assertEqual(list(new.identity_user.groups.values_list('name', flat=True)), ['People Staff'])
        self.assertFalse(new.identity_user.user_permissions.exists())
        self.assertFalse(new.identity_user.is_superuser or new.identity_user.is_staff)
        self.assertFalse(TeamLeadership.objects.filter(leader=new).exists())
        self.assertFalse(CRMAccessGrant.objects.filter(employee=new).exists())
        self.assertEqual(new.employment_status, 'probation')
        self.assertFalse(new.account_state.must_change_password)  # ADR-0089
        self.old_user.refresh_from_db()
        self.assertFalse(self.old_user.is_active or self.old_user.has_usable_password())
        self.assertFalse(self.old_user.groups.exists() or self.old_user.user_permissions.exists())
        self.assertIn(session.get('/api/v1/people/employees/me/').status_code, (401, 403))
        new_client = APIClient()
        self.assertFalse(new_client.login(username='staff.demo', password='Test-Only-1234!'))
        self.assertTrue(new_client.login(username='staff.demo', password=result.data['temporary_password']))
        task.refresh_from_db()
        self.assertEqual((task.creator_id, task.assignee_id), (self.old.pk, self.old.pk))
        self.assertTrue(self.old.employment_transitions.exists())
        self.assertFalse(new.employment_transitions.exists())
        self.assertIn(new_client.get(self.url + 'history/').status_code, (403, 404))
        self.assertIn(new_client.get(f'/api/v1/tasks/tasks/{task.pk}/').status_code, (403, 404))
        self.assertNotIn('account_handovers', new_client.get('/api/v1/people/employees/me/').data)
        self.assertNotIn(result.data['temporary_password'], str(list(AuditEvent.objects.values('changes'))))

    def test_retired_account_cannot_reactivate_unlock_reset_or_receive_access(self):
        self.assertEqual(self.submit().status_code, 201)
        for suffix, payload in [('employment/', {'command': 'reactivate', 'note': 'QA'}),
                                ('account/unlock/', {}), ('account/reset-password/', {})]:
            with self.subTest(suffix=suffix):
                self.assertEqual(self.client.post(self.url + suffix, payload, format='json').status_code, 400)
        self.client.force_login(get_user_model().objects.get(username='ceo.demo'))
        response = self.client.put('/api/v1/people/access/bundle/', {'employee_uuid': str(self.old.pk), 'bundle': 'hr'}, format='json')
        self.assertEqual(response.status_code, 400, response.data)
        self.old_user.refresh_from_db()
        self.assertFalse(self.old_user.is_active or self.old_user.groups.exists())

    def test_code_changes_preserve_inherited_login_and_archived_login(self):
        result = self.submit()
        new = Employee.objects.get(pk=result.data['employee']['uuid'])
        self.old.refresh_from_db()
        self.old_user.refresh_from_db()
        archived = self.old_user.username
        for employee, code in [(new, 'MRE902'), (self.old, 'MRE903')]:
            response = self.client.patch(f'/api/v1/people/employees/{employee.pk}/',
                {'employee_code': code, 'expected_version': employee.version}, format='json')
            self.assertEqual(response.status_code, 200, response.data)
        new.identity_user.refresh_from_db(); self.old_user.refresh_from_db()
        self.assertEqual((new.identity_user.username, self.old_user.username), ('staff.demo', archived))

    def test_duplicate_request_stale_version_and_duplicate_code_do_not_create_people(self):
        before = Employee.objects.count()
        self.assertEqual(self.submit(expected_version=999).status_code, 400)
        self.assertEqual(self.submit(employee_code=self.old.employee_code).status_code, 400)
        self.assertEqual(Employee.objects.count(), before)
        self.assertEqual(self.submit().status_code, 201)
        self.assertEqual(self.submit().status_code, 400)
        self.assertEqual(Employee.objects.count(), before + 1)
        self.assertEqual(AccountHandover.objects.count(), 1)

    def test_dates_and_required_fields_and_invalid_team(self):
        self.old.joined_on = self.today - timedelta(days=10)
        self.old.save(update_fields=['joined_on'])
        for changes in [dict(joined_on=str(self.today - timedelta(days=1))),
                        dict(joined_on=str(self.today + timedelta(days=1))),
                        dict(ended_on=str(self.today - timedelta(days=11))),
                        dict(joined_on=''), dict(note=' '), dict(display_name=' '),
                        dict(employee_code='MRE000'), dict(team='00000000-0000-0000-0000-000000000000')]:
            with self.subTest(changes=changes):
                self.assertEqual(self.submit(**changes).status_code, 400)
        self.assertFalse(AccountHandover.objects.exists())
        self.old_user.refresh_from_db()
        self.assertEqual(self.old_user.username, 'staff.demo')

    def test_active_paused_unlinked_targets_rejected(self):
        for status in ['probation', 'official', 'paused']:
            self.old.employment_status = status; self.old.save()
            self.assertEqual(self.submit().status_code, 400)
        self.old.employment_status = 'terminated'; self.old.identity_user = None; self.old.save()
        self.assertEqual(self.submit().status_code, 400)

    def test_staff_leader_outside_team_and_self_denied(self):
        for username in ['leader.demo', 'other.demo']:
            self.client.force_login(get_user_model().objects.get(username=username))
            self.assertEqual(self.submit().status_code, 403)
        self.client.force_login(self.hr)
        result = self.client.post(f'/api/v1/people/employees/{self.hr.employee_profile.pk}/account/handover/', self.payload, format='json')
        self.assertEqual(result.status_code, 403)

    def test_each_required_capability_is_enforced(self):
        permissions = Permission.objects.filter(content_type__app_label='people_domain',
            codename__in=[cap.split('.')[1] for cap in HANDOVER_CAPABILITIES])
        self.hr.groups.clear()
        for cap in HANDOVER_CAPABILITIES:
            self.hr.user_permissions.set(permissions.exclude(codename=cap.split('.')[1]))
            self.client.force_login(get_user_model().objects.get(pk=self.hr.pk))
            self.assertEqual(self.submit().status_code, 403, cap)

    def test_invalid_actor_employment_or_account_denied(self):
        actor_employee = self.hr.employee_profile
        for status in ['paused', 'terminated']:
            actor_employee.employment_status = status; actor_employee.save()
            self.assertEqual(self.submit().status_code, 403)
        self.hr.is_active = False; self.hr.save()
        self.assertIn(self.submit().status_code, (401, 403))

    def test_hr_only_metadata_and_flags(self):
        before = self.client.get(self.url).data
        self.assertTrue(before['can_handover_account'])
        result = self.submit()
        self.assertEqual(result.status_code, 201)
        after = self.client.get(self.url).data
        self.assertEqual(after['username'], 'staff.demo')
        self.assertEqual(after['account_handovers'][0]['direction'], 'transferred')
        for flag in ['can_handover_account', 'can_manage_account', 'can_change_employment', 'can_reset_password']:
            self.assertFalse(after[flag])
        for username in ['leader.demo', 'other.demo']:
            self.client.force_login(get_user_model().objects.get(username=username))
            for row in self.client.get('/api/v1/people/employees/').data['results']:
                self.assertNotIn('account_handovers', row)
                self.assertNotIn('can_handover_account', row)

    def test_failure_rolls_back_user_rename_password_and_records(self):
        self.old_user.refresh_from_db()
        before = (Employee.objects.count(), get_user_model().objects.count(), self.old_user.password)
        with patch('people_domain.handover_services.AccountHandover.objects.create', side_effect=RuntimeError('QA failure')):
            with self.assertRaises(RuntimeError):
                self.submit()
        self.old_user.refresh_from_db()
        self.assertEqual(self.old_user.username, 'staff.demo')
        self.assertEqual((Employee.objects.count(), get_user_model().objects.count(), self.old_user.password), before)
        self.assertFalse(AccountHandover.objects.exists())

    @override_settings(IDENTITY_MODE='oidc')
    def test_oidc_fails_before_changes(self):
        # OIDC middleware rejects mock sessions before the endpoint. Test the service guard directly.
        from .identity_adapter import IdentityAdapterUnavailable
        with self.assertRaises(IdentityAdapterUnavailable):
            handover_account(actor=self.hr, employee=self.old, employee_code='MRE901', display_name='QA',
                ended_on=self.today, joined_on=self.today, expected_version=self.old.version, note='QA')
        self.old_user.refresh_from_db()
        self.assertEqual(self.old_user.username, 'staff.demo')
        self.assertFalse(AccountHandover.objects.exists())

    def test_join_date_hr_only_and_frozen_after_handover(self):
        response = self.client.patch(self.url, {'joined_on': str(self.today), 'expected_version': self.old.version}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.payload['expected_version'] = response.data['version']
        self.assertEqual(self.submit().status_code, 201)
        self.old.refresh_from_db()
        response = self.client.patch(self.url, {'joined_on': None, 'expected_version': self.old.version}, format='json')
        self.assertEqual(response.status_code, 400)
        new_user = get_user_model().objects.get(username='staff.demo')
        self.client.force_login(new_user)
        self.client.patch('/api/v1/people/employees/me/', {'joined_on': '2000-01-01', 'expected_version': 1}, format='json')
        self.assertEqual(Employee.objects.get(identity_user=new_user).joined_on, self.today)

    def test_multiple_generations_preserve_chain_and_no_team_is_allowed(self):
        response = self.submit(team=None)
        self.assertEqual(response.status_code, 201)
        middle = Employee.objects.get(pk=response.data['employee']['uuid'])
        middle = change_employment(actor=self.hr, employee=middle, command='terminate', note='QA next')
        self.url = f'/api/v1/people/employees/{middle.pk}/'
        result = self.submit(employee_code='MRE902', expected_version=middle.version, team=None)
        self.assertEqual(result.status_code, 201, result.data)
        latest = Employee.objects.get(pk=result.data['employee']['uuid'])
        self.assertEqual(latest.identity_user.username, 'staff.demo')
        self.assertIsNone(latest.team_id)
        self.assertEqual(AccountHandover.objects.count(), 2)

    def test_successor_does_not_inherit_debug_persona_even_for_legacy_username(self):
        from mock_identity.views import DEBUG_PERSONAS, available_debug_users
        self.old_user.username = DEBUG_PERSONAS[0]['username']
        get_user_model().objects.filter(username=self.old_user.username).exclude(pk=self.old_user.pk).update(username='qa.other.ceo')
        self.old_user.save(update_fields=['username'])
        response = self.submit()
        self.assertEqual(response.status_code, 201, response.data)
        new = Employee.objects.get(pk=response.data['employee']['uuid'])
        self.assertFalse(available_debug_users().filter(pk=new.identity_user_id).exists())


class HandoverConcurrencyTests(TransactionTestCase):
    def test_two_requests_create_only_one_successor(self):
        if connection.vendor != 'postgresql':
            self.skipTest('Row locks require PostgreSQL')
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)
        hr = get_user_model().objects.get(username='hr.demo')
        old = get_user_model().objects.get(username='staff.demo').employee_profile
        old = change_employment(actor=hr, employee=old, command='terminate', note='QA')
        barrier = Barrier(2)

        def attempt(number):
            try:
                actor = get_user_model().objects.get(pk=hr.pk)
                target = Employee.objects.get(pk=old.pk)
                barrier.wait(timeout=10)
                handover_account(actor=actor, employee=target, employee_code=f'MRE9{number}', display_name='QA successor',
                    ended_on=timezone.localdate(), joined_on=timezone.localdate(), expected_version=old.version, note='QA')
                return 'created'
            except ValidationError:
                return 'rejected'
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(attempt, [1, 2]))
        self.assertCountEqual(results, ['created', 'rejected'])
        self.assertEqual(AccountHandover.objects.count(), 1)
