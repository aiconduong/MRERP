from copy import deepcopy
from io import BytesIO
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import SimpleTestCase
from openpyxl import load_workbook
from rest_framework.test import APITestCase

from people_domain.models import AuditEvent
from .attendance_parser import parse_workbook
from .hr_month_parser import mark_flags
from .models import AttendanceRecord
from .test_hr_month import monthly_file


class HRMarksTests(SimpleTestCase):
    def test_paid_leave_already_in_total_and_month_cap(self):
        for cap, total, expected in [(26, 24, '24'), (26, 27, '26'), (25, 26, '25')]:
            book = load_workbook(BytesIO(monthly_file()))
            sheet = book['Bảng công']
            sheet['B2'], sheet['M9'], sheet['Q9'], sheet['R9'] = cap, total, 'P', 'p'
            out = BytesIO(); book.save(out)
            parsed = parse_workbook(out.getvalue())
            summary = parsed['summary_options'][0]
            self.assertEqual(summary['workdays'], str(total))
            self.assertEqual(summary['credited_workdays'], expected)
            self.assertEqual(parsed['employees'][0]['rows'][0]['hr_max_workdays'], str(cap))

    def test_missing_or_invalid_month_cap_is_rejected(self):
        from rest_framework.exceptions import ValidationError
        for value in [None, 0, -1, 31, 'unknown', '=26']:
            book = load_workbook(BytesIO(monthly_file()))
            book['Bảng công']['B2'] = value
            out = BytesIO(); book.save(out)
            with self.assertRaises(ValidationError):
                parse_workbook(out.getvalue())

    def test_marks_not_clock_observations_determine_hr_counts(self):
        parsed = parse_workbook(monthly_file())
        source = parsed['summary_options'][0]
        self.assertEqual((source['late_days'], source['early_days']), (2, 2))
        person = parsed['employees'][0]
        self.assertEqual(person['rows'][3]['hr_daily_mark'], 'x/2')
        self.assertEqual(person['rows'][3]['timing']['late_minutes'], '1')
        self.assertEqual(person['rows'][0]['hr_late_days'], 2)
        for code in ('x', 'x/2', 'TV', 'tv/2', 'P', 'L', '', 't3', 'K/2'):
            self.assertEqual(mark_flags(code), (False, False))
        self.assertEqual(mark_flags(' M/S '), (True, True))
        self.assertEqual(mark_flags('other'), (None, None))
        self.assertEqual(mark_flags(None), (None, None))

    def test_missing_calendar_or_unknown_mark_is_not_zero(self):
        for cell, value in [('Q6', None), ('Q9', 'unknown')]:
            book = load_workbook(BytesIO(monthly_file()))
            book['Bảng công'][cell] = value
            out = BytesIO(); book.save(out)
            source = parse_workbook(out.getvalue())['summary_options'][0]
            self.assertIsNone(source['late_days'])
            self.assertIsNone(source['early_days'])


class AttendanceSummaryTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)
        for role in ('hr','staff','leader','other','ceo'):
            setattr(cls, role, get_user_model().objects.get(username=f'{role}.demo'))

    def setUp(self):
        self.client.force_authenticate(self.hr)
        self.import_file()

    def import_file(self, replace=False):
        p = self.client.post('/api/v1/leave/attendance-imports/preview/', {
            'file': SimpleUploadedFile('synthetic.xlsx', monthly_file()), 'month': '2026-09',
        }, format='multipart')
        self.assertEqual(p.status_code, 201, p.data)
        result = self.client.post(f"/api/v1/leave/attendance-imports/{p.data['uuid']}/commit/", {
            'mappings': {'001': str(self.staff.employee_profile.pk)}, 'replace_existing': replace,
        }, format='json')
        self.assertEqual(result.status_code, 200, result.data)

    def person(self):
        return self.client.get('/api/v1/leave/actual-attendance/?month=2026-09').data['employees'][0]

    def edit(self, changes, revision=None, employee=None, **extra):
        return self.client.patch(f'/api/v1/leave/actual-attendance/{employee or self.staff.employee_profile.pk}/month-summary/', {
            'month':'2026-09', 'revision':revision or self.person()['summary_revision'],
            'changes':changes, 'reason':'HR đối chiếu bảng nguồn', **extra,
        }, format='json')

    def test_month_cap_applies_to_source_override_and_reset(self):
        anchor = AttendanceRecord.objects.order_by('date').first()
        anchor.data.update(hr_month_total='27', hr_max_workdays='26')
        anchor.save()
        person = self.person()
        self.assertEqual(person['hr_month_total'], '27')
        self.assertEqual(person['max_workdays'], '26')
        self.assertEqual(person['month_summary']['workdays'], '26')
        self.assertEqual(person['summary_source']['workdays'], '26')
        self.assertEqual(self.edit({'workdays': '26.5'}).status_code, 400)
        self.assertEqual(self.edit({'workdays': '25.5'}).status_code, 200)
        self.assertEqual(self.edit({'workdays': None}).data['month_summary']['workdays'], '26')
        # A preserved override from an older import cannot bypass a lower new cap.
        anchor.refresh_from_db()
        anchor.data['hr_summary_override']['values']['workdays'] = '29'
        anchor.save()
        self.assertEqual(self.person()['month_summary']['workdays'], '26')
        result = self.edit({'late_days': 1})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data['month_summary']['workdays'], '26')
        anchor.refresh_from_db()
        self.assertEqual(anchor.data['hr_summary_override']['values']['workdays'], '29')

    def test_edit_reset_audit_and_reimport_preserve_override(self):
        before = deepcopy(list(AttendanceRecord.objects.order_by('date').values_list('data', flat=True)))
        original = self.person()
        self.assertEqual(original['month_summary']['late_days'], 2)
        result = self.edit({'late_days':0,'workdays':'23.5'})
        self.assertEqual(result.status_code, 200, result.data)
        p = self.person()
        self.assertEqual(p['month_summary']['late_days'], 0)
        self.assertEqual(p['summary_source']['late_days'], 2)
        self.assertEqual(p['summary_edit']['reason'], 'HR đối chiếu bảng nguồn')
        audit = AuditEvent.objects.get(action='attendance.month_summary.updated')
        self.assertEqual(audit.changes['before']['late_days'], 2)
        self.assertEqual(audit.changes['after']['late_days'], 0)
        after = list(AttendanceRecord.objects.order_by('date').values_list('data',flat=True))
        after[0].pop('hr_summary_override')
        self.assertEqual(before, after)
        self.import_file(replace=True)
        self.assertEqual(self.person()['month_summary']['late_days'], 0)
        self.assertEqual(self.edit({'late_days':None}).status_code, 200)
        p = self.person()
        self.assertEqual(p['month_summary']['late_days'], 2)
        self.assertEqual(p['month_summary']['workdays'], '23.5000')

    def test_stale_and_invalid_edits_do_not_change_data(self):
        token = self.person()['summary_revision']
        self.assertEqual(self.edit({'early_days':1},token).status_code,200)
        self.assertEqual(self.edit({'early_days':2},token).status_code,409)
        token = self.person()['summary_revision']
        for change in ({'late_days':1.5},{'late_days':-1},{'workdays':31},{'workdays':'NaN'},{'unknown':2},{}):
            self.assertEqual(self.edit(change,token).status_code,400,change)
        self.assertEqual(self.edit({'late_days':1},token,reason='').status_code,400)
        self.assertEqual(self.person()['summary_revision'],token)

    def test_permissions_scope_redaction_and_invalid_employment(self):
        token = self.person()['summary_revision']
        self.assertEqual(self.edit({'late_days':0},token).status_code,200)
        for user in (self.staff,self.leader,self.other,self.ceo):
            self.client.force_authenticate(user)
            self.assertEqual(self.edit({'late_days':1},token).status_code,403)
            response = self.client.get('/api/v1/leave/actual-attendance/?month=2026-09')
            self.assertEqual(response.status_code,200)
            if user == self.other:
                self.assertEqual(response.data['employees'],[])
            for p in response.data['employees']:
                self.assertEqual(p['month_summary']['late_days'],0)
                for field in ('summary_edit','summary_source','summary_revision'):
                    self.assertNotIn(field,p)
        self.client.force_authenticate(self.hr)
        target = self.staff.employee_profile
        target.employment_status='terminated';target.save()
        self.assertEqual(self.edit({'late_days':1},token).status_code,404)
        self.hr.is_active=False;self.hr.save()
        self.assertEqual(self.edit({'late_days':1},token).status_code,403)

    def test_paused_actor_cannot_edit(self):
        token=self.person()['summary_revision']
        person=self.hr.employee_profile;person.employment_status='paused';person.save()
        self.assertEqual(self.edit({'late_days':1},token).status_code,403)
