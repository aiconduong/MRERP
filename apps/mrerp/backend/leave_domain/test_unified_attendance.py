from rest_framework.test import APITestCase
from django.core.files.uploadedfile import SimpleUploadedFile
from django.contrib.auth.models import Permission
from . import test_team_attendance as existing
BASE = existing.BASE
from .test_attendance_import import fixture_bytes
from .models import AttendanceRecord, TeamAttendancePublication, TeamAttendanceBoard


class UnifiedAttendanceTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        existing.TeamAttendanceTests.setUpTestData.__func__(cls)

    setUp = existing.TeamAttendanceTests.setUp
    tearDown = existing.TeamAttendanceTests.tearDown

    def upload(self, content=None, month='2026-09'):
        self.client.force_authenticate(self.hr)
        return self.client.post(BASE+'upload-preview/', {'team_uuid':str(self.alpha.pk),'month':month,
            'title':'Bảng công tháng', 'read_attendance':True,
            'file':SimpleUploadedFile('sample.xlsx',content or fixture_bytes(),content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')},format='multipart')

    def publish(self, draft, mappings=None, user=None, replace=False):
        self.client.force_authenticate(user or self.hr)
        return self.client.post(BASE+str(draft['uuid'])+'/publish/',
            {'mappings':mappings or {'00001':str(self.staff.employee_profile.pk)},'replace_existing':replace},format='json')

    def test_one_confirmation_commits_and_publishes_minimal_snapshot(self):
        draft=self.upload().data
        self.assertEqual(AttendanceRecord.objects.count(),0)
        self.assertTrue(draft['attendance_preview'])
        result=self.publish(draft)
        self.assertEqual(result.status_code,200,result.data)
        self.assertEqual(AttendanceRecord.objects.count(),2)
        self.assertIsNone(result.data['attendance_preview'])
        self.assertEqual(result.data['preview']['monthly_grid'][0]['total'],'0.5')
        self.assertNotIn('punches',str(result.data['preview']['monthly_grid']))
        self.assertEqual(self.publish(draft).data['version'],1)
        self.assertEqual(AttendanceRecord.objects.count(),2)
        self.client.force_authenticate(self.staff)
        shared=self.client.get(BASE+str(draft['uuid'])+'/').data
        self.assertIsNone(shared['attendance_preview'])
        self.assertNotIn('employee_options',str(shared))
        self.assertNotIn('existing_days',str(shared))
        self.assertNotIn('attendance_import',str(shared))

    def test_bad_mapping_rolls_back_import_and_publication(self):
        draft=self.upload().data
        result=self.publish(draft,{'00001':str(self.other.employee_profile.pk)})
        self.assertEqual(result.status_code,400,result.data)
        self.assertEqual(AttendanceRecord.objects.count(),0)
        self.assertEqual(TeamAttendanceBoard.objects.get().version,0)
        self.assertIsNone(TeamAttendancePublication.objects.get().published_at)

    def test_stale_board_does_not_write_attendance(self):
        first=self.upload().data; stale=self.upload().data
        self.assertEqual(self.publish(first).status_code,200)
        before=list(AttendanceRecord.objects.values_list('version',flat=True))
        self.assertEqual(self.publish(stale,replace=True).status_code,409)
        self.assertEqual(list(AttendanceRecord.objects.values_list('version',flat=True)),before)
        self.assertIsNone(TeamAttendancePublication.objects.get(pk=stale['uuid']).published_at)

    def test_replacement_failure_does_not_publish(self):
        first=self.upload().data; self.publish(first)
        second=self.upload().data
        self.assertEqual(self.publish(second).status_code,409)
        self.assertEqual(TeamAttendanceBoard.objects.get().version,1)
        self.assertEqual(self.publish(second,replace=True).data['version'],2)

    def test_month_errors_and_permissions_fail_closed(self):
        self.assertEqual(self.upload(month='2026-10').status_code,400)
        draft=self.upload(content=fixture_bytes(formula=True)).data
        self.assertEqual(self.publish(draft).status_code,400)
        self.assertEqual(self.publish(draft,user=self.leader).status_code,403)
        self.hr.user_permissions.clear()
        self.hr.groups.clear()
        self.hr.user_permissions.add(Permission.objects.get(codename='publish_team_attendance_board'))
        from django.contrib.auth import get_user_model
        self.hr=get_user_model().objects.get(pk=self.hr.pk)
        self.assertEqual(self.publish(draft).status_code,403)
        self.assertEqual(AttendanceRecord.objects.count(),0)

    def test_roster_scope_and_invalid_actor(self):
        self.client.force_authenticate(self.leader)
        self.assertEqual(self.client.get(BASE+'roster/?team_uuid='+str(self.beta.pk)).status_code,404)
        self.assertGreater(len(self.client.get(BASE+'roster/?team_uuid='+str(self.alpha.pk)).data),1)
        self.client.force_authenticate(self.staff)
        data=self.client.get(BASE+'roster/?team_uuid='+str(self.alpha.pk)).data
        self.assertEqual([r['code'] for r in data],['STF01'])
        # A Team capability alone must not imply leadership of the current Team.
        self.staff.user_permissions.add(Permission.objects.get(codename='view_team_actual_attendance'))
        from django.contrib.auth import get_user_model
        self.staff=get_user_model().objects.get(pk=self.staff.pk)
        self.client.force_authenticate(self.staff)
        data=self.client.get(BASE+'roster/?team_uuid='+str(self.alpha.pk)).data
        self.assertEqual([r['code'] for r in data],['STF01'])
        self.staff.is_active=False;self.staff.save()
        self.assertEqual(self.client.get(BASE+'roster/?team_uuid='+str(self.alpha.pk)).status_code,403)
