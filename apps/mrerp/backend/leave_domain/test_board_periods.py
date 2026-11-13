from datetime import date, timedelta

from django.test import SimpleTestCase
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APITestCase

from .board_periods import board_periods
from .models import AttendanceRecord, TeamAttendanceBoard
from . import test_team_attendance as existing
from .test_attendance_import import fixture_bytes

BASE, PNG = existing.BASE, existing.PNG


class CalendarPeriodTests(SimpleTestCase):
    def test_october_has_approved_leading_period_and_four_weeks(self):
        periods = board_periods('2026-10')
        self.assertEqual([p['key'] for p in periods], ['head', 'week-1', 'week-2', 'week-3', 'week-4', 'month'])
        self.assertEqual(periods[0]['label'], 'Đầu tháng · 01/10–03/10')
        self.assertEqual(periods[1]['label'], 'Tuần 1 · 05/10–10/10')
        self.assertEqual(periods[-2]['end_date'], '2026-10-31')

    def test_partial_edges_fifth_week_sunday_start_and_leap_month_cover_every_workday(self):
        for month in ['2026-06', '2026-11', '2026-12', '2027-05', '2028-02', '2029-01']:
            with self.subTest(month=month):
                periods = board_periods(month)
                all_month = periods[-1]
                first = date.fromisoformat(all_month['start_date'])
                last = date.fromisoformat(all_month['end_date'])
                expected = [first+timedelta(days=i) for i in range(last.day) if (first+timedelta(days=i)).weekday()!=6]
                actual = []
                for p in periods[:-1]:
                    start, end = date.fromisoformat(p['start_date']), date.fromisoformat(p['end_date'])
                    actual += [start+timedelta(days=i) for i in range((end-start).days+1)]
                self.assertEqual(actual, expected)
                self.assertEqual(len(actual), len(set(actual)))
        self.assertIn('week-5', [p['key'] for p in board_periods('2026-06')])
        self.assertEqual(board_periods('2028-02')[-1]['end_date'], '2028-02-29')
        self.assertEqual(board_periods('2026-11')[0]['start_date'], '2026-11-02')


class WeeklyBoardTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        existing.TeamAttendanceTests.setUpTestData.__func__(cls)

    setUp = existing.TeamAttendanceTests.setUp

    def upload(self, period='week-1', user=None, team=None, sheet=False, month='2026-10'):
        self.client.force_authenticate(user or self.hr)
        content = fixture_bytes() if sheet else PNG
        return self.client.post(BASE+'upload-preview/', {
            'team_uuid': str((team or self.alpha).pk), 'month': month, 'period': period,
            'title': 'Bảng công kiểm thử', 'read_attendance': False,
            'file': SimpleUploadedFile('sample.xlsx' if sheet else 'sample.png', content,
                content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' if sheet else 'image/png')}, format='multipart')

    def publish(self, draft):
        self.client.force_authenticate(self.hr)
        return self.client.post(BASE+str(draft['uuid'])+'/publish/')

    def listing(self, period, user=None):
        self.client.force_authenticate(user or self.staff)
        return self.client.get(BASE, {'team_uuid': str(self.alpha.pk), 'month': '2026-10', 'period': period})

    def test_period_lists_and_versions_are_independent_and_images_do_not_write_workdays(self):
        first = self.upload().data
        stale = self.upload().data
        second = self.upload('week-2').data
        monthly = self.upload('month', sheet=True).data
        for item in [first, second, monthly]:
            self.assertEqual(self.publish(item).data['version'], 1)
        self.assertEqual(self.publish(stale).status_code, 409)
        self.assertEqual(self.publish(second).data['version'], 1)
        self.assertEqual(AttendanceRecord.objects.count(), 0)
        for key in ['week-1', 'week-2', 'month']:
            response = self.listing(key)
            self.assertEqual(len(response.data), 1)
            self.assertEqual(response.data[0]['period'], key)
        self.assertEqual(self.listing('head').data, [])
        newer = self.upload().data
        self.assertEqual(self.publish(newer).data['version'], 2)
        self.assertEqual([r['version'] for r in self.listing('week-1').data], [2, 1])
        self.assertEqual(self.listing('week-2').data[0]['version'], 1)
        self.assertEqual(self.listing('month').data[0]['version'], 1)

    def test_invalid_period_or_source_is_rejected_before_storing(self):
        self.assertEqual(self.upload('week-5').status_code, 400)
        self.assertEqual(self.upload('head', month='2026-06').status_code, 400)
        self.assertEqual(self.upload(sheet=True).status_code, 400)
        self.assertEqual(self.upload('month').status_code, 400)
        self.assertEqual(TeamAttendanceBoard.objects.count(), 0)
        self.assertEqual(self.listing('week-99').status_code, 400)

    def test_weekly_permissions_draft_privacy_fields_and_file_scope(self):
        for user in [self.staff, self.leader, self.ceo]:
            self.assertEqual(self.upload(user=user).status_code, 403)
        draft = self.upload().data
        self.assertEqual(self.listing('week-1').data, [])
        self.assertEqual(self.client.get(draft['preview_url']).status_code, 404)
        self.publish(draft)
        for user in [self.staff, self.leader, self.hr, self.ceo]:
            row = self.listing('week-1', user).data[0]
            self.assertNotIn('storage_key', row)
            self.assertNotIn('attendance_import', row)
            self.assertNotIn('preview', row)
        self.assertEqual(self.listing('week-1', self.other).status_code, 404)
        self.assertEqual(self.client.get(draft['download_url']).status_code, 404)
        self.staff.is_active = False
        self.staff.save()
        self.assertEqual(self.listing('week-1').status_code, 403)
        self.staff.is_active = True
        self.staff.save()
        employee = self.staff.employee_profile
        employee.employment_status = 'terminated'
        employee.save()
        self.assertEqual(self.listing('week-1').status_code, 403)
        self.staff.groups.clear()
        self.staff = get_user_model().objects.get(pk=self.staff.pk)
        self.assertEqual(self.listing('week-1').status_code, 403)

    def test_options_are_authorized_and_calendar_keys_match_lists(self):
        self.client.force_authenticate(self.hr)
        response = self.client.get(BASE+'options/', {'month': '2026-10'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['periods'], board_periods('2026-10'))
        self.assertEqual(self.client.get(BASE+'options/', {'month': 'bad'}).status_code, 400)
        self.staff.groups.clear()
        self.staff = get_user_model().objects.get(pk=self.staff.pk)
        self.client.force_authenticate(self.staff)
        self.assertEqual(self.client.get(BASE+'options/', {'month': '2026-10'}).status_code, 403)
