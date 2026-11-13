import base64
from io import BytesIO
from tempfile import TemporaryDirectory
from pathlib import Path

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import override_settings
from openpyxl import Workbook
from rest_framework.test import APITestCase

from people_domain.models import AuditEvent, Employee, Team
from .models import AttendanceRecord, TeamAttendancePublication

BASE = '/api/v1/leave/team-boards/'
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=')


class TeamAttendanceTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)
        cls.hr = get_user_model().objects.get(username='hr.demo')
        cls.staff = get_user_model().objects.get(username='staff.demo')
        cls.other = get_user_model().objects.get(username='other.demo')
        cls.leader = get_user_model().objects.get(username='leader.demo')
        cls.ceo = get_user_model().objects.get(username='ceo.demo')
        cls.alpha = Team.objects.get(code='ALPHA')
        cls.beta = Team.objects.get(code='BETA')

    def setUp(self):
        self.folder = TemporaryDirectory()
        self.settings_override = override_settings(MEDIA_ROOT=self.folder.name)
        self.settings_override.enable()
        self.addCleanup(self.folder.cleanup)
        self.addCleanup(self.settings_override.disable)

    def upload(self, user=None, team=None, file=None):
        self.client.force_authenticate(user or self.hr)
        return self.client.post(BASE+'upload-preview/', {
            'team_uuid': str((team or self.alpha).pk), 'month': '2026-10',
            'title': 'Bảng công Alpha', 'note': 'Ký hiệu từ HR, không tự tính',
            'file': file or SimpleUploadedFile('team.png', PNG, content_type='image/png')}, format='multipart')

    def publish(self, uuid, user=None):
        self.client.force_authenticate(user or self.hr)
        return self.client.post(BASE+str(uuid)+'/publish/')

    def listing(self, user, team=None):
        self.client.force_authenticate(user)
        return self.client.get(BASE, {'month':'2026-10', 'team_uuid':str((team or self.alpha).pk)})

    def test_preview_is_private_and_publication_is_visible_with_redaction(self):
        draft = self.upload(); self.assertEqual(draft.status_code, 201)
        uuid = draft.data['uuid']
        self.assertEqual(self.listing(self.staff).data, [])
        self.assertEqual(self.client.get(BASE+str(uuid)+'/').status_code,404)
        self.assertEqual(self.publish(uuid).status_code,200)
        for user in [self.staff,self.leader,self.hr,self.ceo]:
            rows=self.listing(user); self.assertEqual(rows.status_code,200); self.assertEqual(len(rows.data),1)
            self.assertNotIn('storage_key',rows.data[0]); self.assertNotIn('baseline_version',rows.data[0])
            self.assertNotIn('email',rows.data[0]); self.assertEqual(rows.data[0]['version'],1)
        self.assertEqual(AttendanceRecord.objects.count(),0)
        event=AuditEvent.objects.filter(action='attendance.board.published').latest('created_at')
        self.assertNotIn('Ký hiệu',str(event.changes))

    def test_other_team_cannot_list_retrieve_or_download(self):
        item=self.upload().data; self.publish(item['uuid'])
        self.assertEqual(self.listing(self.other).status_code,404)
        for endpoint in ['', 'download/', 'preview-file/']:
            self.assertEqual(self.client.get(BASE+str(item['uuid'])+'/'+endpoint).status_code,404)
        self.client.force_authenticate(self.staff)
        response=self.client.get(item['preview_url']); self.assertEqual(response.status_code,200)
        self.assertEqual(response['Cache-Control'],'private, no-store')
        self.assertEqual(b''.join(response.streaming_content), PNG)

    def test_missing_capability_staff_and_ceo_cannot_upload_or_publish(self):
        for user in [self.staff,self.leader,self.ceo]:
            self.assertEqual(self.upload(user).status_code,403)
        draft=self.upload().data
        self.assertEqual(self.publish(draft['uuid'],self.staff).status_code,403)
        self.staff.groups.clear()
        self.staff=get_user_model().objects.get(pk=self.staff.pk)
        self.assertEqual(self.listing(self.staff).status_code,403)

    def test_locked_account_and_ended_employment_fail_closed(self):
        item=self.upload().data; self.publish(item['uuid'])
        self.staff.is_active=False; self.staff.save()
        self.assertEqual(self.listing(self.staff).status_code,403)
        self.staff.is_active=True; self.staff.save()
        employee=self.staff.employee_profile
        employee.employment_status=Employee.EmploymentStatus.TERMINATED; employee.save()
        self.assertEqual(self.listing(self.staff).status_code,403)

    def test_current_team_changes_file_access(self):
        item=self.upload().data; self.publish(item['uuid'])
        employee=self.staff.employee_profile; employee.team=self.beta; employee.save()
        self.assertEqual(self.listing(self.staff).status_code,404)
        self.assertEqual(self.client.get(item['download_url']).status_code,404)

    def test_other_hr_cannot_read_or_publish_someone_elses_draft(self):
        item=self.upload().data
        second=get_user_model().objects.create_user(username='hr.second')
        second.groups.set(self.hr.groups.all())
        Employee.objects.create(employee_code='HRA02',display_name='HR kiểm thử',identity_user=second,employment_status='official')
        self.client.force_authenticate(second)
        self.assertEqual(self.client.get(BASE+str(item['uuid'])+'/').status_code,404)
        self.assertEqual(self.publish(item['uuid'],second).status_code,404)

    def test_version_conflict_retry_and_immutable_history(self):
        first=self.upload().data; stale=self.upload().data
        self.assertEqual(self.publish(first['uuid']).data['version'],1)
        self.assertEqual(self.publish(first['uuid']).data['version'],1)
        self.assertEqual(self.publish(stale['uuid']).status_code,409)
        newer=self.upload().data; self.assertEqual(self.publish(newer['uuid']).data['version'],2)
        rows=self.listing(self.staff).data
        self.assertEqual([row['version'] for row in rows],[2,1])
        self.assertEqual([row['is_latest'] for row in rows],[True,False])
        self.client.force_authenticate(self.hr)
        self.assertEqual(self.client.delete(BASE+str(first['uuid'])+'/').status_code,400)
        self.assertEqual(self.client.patch(BASE+str(first['uuid'])+'/',{'title':'changed'}).status_code,405)

    def test_invalid_uploads_month_and_inactive_team(self):
        for file in [SimpleUploadedFile('fake.png',b'<html>bad',content_type='image/png'),SimpleUploadedFile('bad.txt',b'bad',content_type='text/plain'),SimpleUploadedFile('big.png',PNG+b'0'*(10*1024*1024),content_type='image/png'),SimpleUploadedFile('bad.xlsx',b'PKbroken',content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')]:
            self.assertEqual(self.upload(file=file).status_code,400)
        self.assertEqual(TeamAttendancePublication.objects.count(),0)
        self.alpha.is_active=False;self.alpha.save()
        self.assertEqual(self.upload().status_code,404)

    def test_excel_preview_preserves_symbols_and_formula_text(self):
        book=Workbook();sheet=book.active;sheet.title='Bảng công';sheet.append(['Họ tên','01','02']);sheet.append(['Nguyễn Minh Anh','x/2','tv']);sheet.append(['Trần Quốc Bảo','t3','=1+2'])
        stream=BytesIO();book.save(stream)
        response=self.upload(file=SimpleUploadedFile('board.xlsx',stream.getvalue(),content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))
        self.assertEqual(response.status_code,201)
        self.assertEqual(response.data['preview']['sheets'][0]['rows'][1],['Nguyễn Minh Anh','x/2','tv'])
        self.assertEqual(response.data['preview']['sheets'][0]['rows'][2][2],'=1+2')

    def test_cancel_draft_deletes_private_file(self):
        item=self.upload().data
        key=TeamAttendancePublication.objects.get(pk=item['uuid']).storage_key
        self.assertTrue((Path(self.folder.name)/key).exists())
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.delete(BASE+str(item['uuid'])+'/').status_code,204)
        self.assertFalse((Path(self.folder.name)/key).exists())

    def test_streamed_workbook_without_dimensions_reads_actual_rows(self):
        book = Workbook(write_only=True)
        sheet = book.create_sheet('Chi Tiet')
        sheet.append(['BẢNG CHI TIẾT CHẤM CÔNG'])
        sheet.append(['Nguyễn Minh Anh', 'x/2', 'tv'])
        stream = BytesIO(); book.save(stream)
        response = self.upload(file=SimpleUploadedFile('streamed.xlsx', stream.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data['preview']['sheets'][0]['rows'][1], ['Nguyễn Minh Anh', 'x/2', 'tv'])

    def test_source_formatting_merges_and_rows_past_old_limit(self):
        from openpyxl.styles import Font, PatternFill, Border, Side, Alignment
        book = Workbook(); sheet = book.active
        sheet.merge_cells('A1:C1'); sheet['A1'] = 'BẢNG CÔNG'
        sheet['A1'].font = Font(bold=True, size=18, color='112233')
        sheet['A1'].fill = PatternFill('solid', fgColor='FFFF00')
        sheet['A1'].alignment = Alignment(horizontal='center')
        sheet['A1'].border = Border(bottom=Side(style='thin', color='000000'))
        sheet.column_dimensions['A'].width = 24; sheet.row_dimensions[1].height = 36
        sheet['A250'] = 'Nhân sự cuối bảng'
        stream = BytesIO(); book.save(stream)
        response = self.upload(file=SimpleUploadedFile('styled.xlsx', stream.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))
        self.assertEqual(response.status_code, 201)
        source = response.data['preview']['sheets'][0]
        self.assertEqual(len(source['rows']), 250)
        self.assertEqual(source['rows'][249][0], 'Nhân sự cuối bảng')
        self.assertEqual(source['merges'], [[0, 0, 0, 2]])
        style = source['styles'][source['style_ids'][0][0]]
        self.assertEqual(style['backgroundColor'], '#FFFF00')
        self.assertEqual(style['fontWeight'], '700')
        self.assertEqual(style['textAlign'], 'center')
        self.assertEqual(source['row_heights']['0'], 48)
        self.assertEqual(source['column_widths'][0], 173)

    def test_theme_tint_and_general_numeric_alignment(self):
        from openpyxl.styles import Font, Color
        book = Workbook(); sheet = book.active
        sheet['A1'] = 42; sheet['B1'] = 'Tên nhân sự'
        sheet['A1'].font = Font(color=Color(theme=4, tint=0.5))
        stream = BytesIO(); book.save(stream)
        response = self.upload(file=SimpleUploadedFile('theme.xlsx', stream.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))
        self.assertEqual(response.status_code, 201)
        source = response.data['preview']['sheets'][0]
        numeric = source['styles'][source['style_ids'][0][0]]
        text = source['styles'][source['style_ids'][0][1]]
        self.assertEqual(numeric['textAlign'], 'right')
        self.assertEqual(text['textAlign'], 'left')
        self.assertNotIn(numeric['color'], ['#111111', '#FFFFFF', '#000000', '#4F81BD'])
