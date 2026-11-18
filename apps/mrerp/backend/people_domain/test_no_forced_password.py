"""ADR-0089: nobody is forced to change the password at first login; the flag set before is cleared."""
from importlib import import_module
from django.apps import apps as django_apps
from django.core.management import call_command
from django.test import TestCase
from people_domain.identity_adapter import provision_account, reset_password
from people_domain.models import Employee, EmployeeAccountState


class NoForcedPasswordChangeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='qa-only-password', verbosity=0)

    def test_new_account_and_reset_are_not_temporary(self):
        employee = Employee.objects.create(employee_code='MRE900', display_name='QA')
        user, _ = provision_account(employee=employee, username=employee.employee_code)
        employee.identity_user = user; employee.save(update_fields=['identity_user'])
        employee.refresh_from_db()
        self.assertFalse(employee.account_state.must_change_password)
        reset_password(employee=employee)
        employee.account_state.refresh_from_db()
        self.assertFalse(employee.account_state.must_change_password)

    def test_migration_clears_flags_set_before(self):
        staff = Employee.objects.get(identity_user__username='staff.demo')
        EmployeeAccountState.objects.update_or_create(employee=staff, defaults={'must_change_password': True})
        import_module('people_domain.migrations.0013_no_forced_password_change').clear(django_apps, None)
        self.assertFalse(EmployeeAccountState.objects.get(employee=staff).must_change_password)
