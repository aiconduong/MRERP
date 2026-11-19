"""ADR-0099: "Đặt lại mật khẩu" sets the shared password chosen by the user; new accounts stay random."""
from django.test import TestCase, override_settings
from people_domain.identity_adapter import provision_account, reset_password
from people_domain.models import Employee


class ResetPasswordValueTests(TestCase):
    def employee(self):
        employee = Employee.objects.create(employee_code='MRE901', display_name='QA')
        user, first = provision_account(employee=employee, username=employee.employee_code)
        employee.identity_user = user; employee.save(update_fields=['identity_user'])
        return employee, first

    def test_reset_sets_matkhaucuatoi_and_the_person_can_log_in_with_it(self):
        employee, first = self.employee()
        self.assertNotEqual(first, 'matkhaucuatoi')  # a new account still gets a random password
        self.assertEqual(reset_password(employee=employee), 'matkhaucuatoi')
        employee.identity_user.refresh_from_db()
        self.assertTrue(employee.identity_user.check_password('matkhaucuatoi'))
        self.assertFalse(employee.identity_user.check_password(first))

    @override_settings(EMPLOYEE_RESET_PASSWORD='')
    def test_empty_setting_falls_back_to_a_random_password(self):
        employee, _ = self.employee()
        password = reset_password(employee=employee)
        self.assertNotEqual(password, 'matkhaucuatoi')
        self.assertTrue(password.startswith('Mre!'))
