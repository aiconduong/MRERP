from datetime import datetime, date
from io import BytesIO
from django.test import SimpleTestCase
from openpyxl import Workbook
from .attendance_parser import parse_workbook
from .hr_month_parser import WEEKDAYS, source_day, timing


def monthly_file(bad_weekday=False):
    book = Workbook()
    summary = book.active
    summary.title = 'Bảng công'
    summary['B2'] = 26
    summary['B3'], summary['B4'] = 9, 2026
    summary['A9'], summary['B9'], summary['M9'] = 1, 'Nhân Sự Mẫu', 24.5
    summary['P9'] = 2.5
    for day in range(1,31):
        summary.cell(6,16+day,date(2026,9,day))
        summary.cell(9,16+day,{1:'M',2:'s',3:'M/S',4:'x/2'}.get(day,'x'))
    book.create_sheet('Thử việc')
    sheet = book.create_sheet('Chính thức')
    sheet.append(['Mã nhân viên: 001 Tên nhân viên: Nhân Sự Mẫu Bộ phận: Test'])
    sheet.append(['Ngày','Thứ',1,None,2,None,3,None,'Trễ','Sớm','Công','T.Giờ','T.Ca1','T.Ca2','T.Ca3'])
    for day in range(1,31):
        source = datetime(2026,day,9) if day<=12 else f'9/{day}/2026'
        sheet.append([source,'Sai' if bad_weekday and day==1 else WEEKDAYS[date(2026,9,day).weekday()],
                      '08:04','17:29',None,None,None,None,0,0,0.5,4,0,0,0])
    out=BytesIO();book.save(out);return out.getvalue()


class HRMonthTests(SimpleTestCase):
    def test_dates_and_hr_values_preserved(self):
        result=parse_workbook(monthly_file())
        self.assertEqual(result['errors'],[])
        self.assertEqual(result['row_count'],30)
        self.assertEqual(result['date_corrections'],11)
        person=result['employees'][0]
        self.assertEqual(person['hr_month_total'],'24.5')
        self.assertEqual(person['hr_leave_days'],'2.5')
        self.assertEqual(person['rows'][0]['workdays'],'0.5')
        self.assertEqual(person['rows'][-1]['date'],'2026-09-30')
        self.assertEqual(person['rows'][0]['timing']['late_minutes'],'1')

    def test_wrong_weekday_cannot_publish(self):
        result=parse_workbook(monthly_file(True))
        self.assertTrue(result['errors'])
        self.assertEqual(result['row_count'],29)

    def test_ambiguous_or_other_month_date_is_rejected(self):
        for source in ('10/1/2026','garbage','9/31/2026'):
            with self.assertRaises(ValueError):source_day(source,'Ba',2026,9,1)

    def test_boundaries_missing_and_multiple_pairs(self):
        result=timing(['08:03','17:30'],'1')
        self.assertEqual(result['late_minutes'],'0');self.assertEqual(result['early_minutes'],'0')
        self.assertFalse(result['missing_punch'])
        result=timing(['08:04','12:00','13:00','17:29'],'1')
        self.assertEqual(result['late_minutes'],'1');self.assertEqual(result['early_minutes'],'1')
        self.assertEqual(result['last_out'],'17:29:00')
        result=timing([None]*6,'1')
        self.assertIsNone(result['late_minutes']);self.assertIsNone(result['early_minutes']);self.assertTrue(result['missing_punch'])
        self.assertFalse(timing([None]*6,'0')['missing_punch'])
        self.assertTrue(timing(['bad','17:30'],'1')['missing_punch'])


from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from rest_framework.test import APITestCase
from .models import AttendanceRecord, AttendanceEmployeeMapping, AttendanceImport


class HRMonthAPITests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)
        for role in ('hr','staff','leader','other','ceo'):
            setattr(cls, role, get_user_model().objects.get(username=f'{role}.demo'))

    def upload(self):
        self.client.force_authenticate(self.hr)
        response=self.client.post('/api/v1/leave/attendance-imports/preview/', {'file':SimpleUploadedFile('synthetic.xlsx',monthly_file()),'month':'2026-09'},format='multipart')
        self.assertEqual(response.status_code,201,response.data)
        return response.data

    def test_mre_preview_matches_existing_draft_without_writing_attendance(self):
        from .actual_attendance import preview_payload
        batch = self.upload()
        stored = AttendanceImport.objects.get(pk=batch['uuid'])
        employee = self.staff.employee_profile
        employee.employee_code = 'MRE067'
        employee.display_name = 'Mai Thị Linh Chi'
        employee.save()
        row = stored.source['employees'][0]
        row.update(code='MRE067', name='Mai Thị Linh Chi')
        stored.save(update_fields=['source'])
        result = preview_payload(stored)
        self.assertEqual(result['mappings'], {'MRE067': str(employee.pk)})
        self.assertEqual(result['saved_mappings'], {})
        self.assertEqual(AttendanceRecord.objects.count(), 0)
        stored.refresh_from_db()
        self.assertEqual(stored.mappings, {})
        employee.display_name = 'Tên khác'
        employee.save()
        self.assertEqual(preview_payload(stored)['mappings'], {})
        employee.display_name = 'Mai Thị Linh Chi'
        employee.employment_status = 'resigned'
        employee.save()
        stored.refresh_from_db()
        self.assertEqual(preview_payload(stored)['mappings'], {})

    def test_exact_mre_commit_preserves_clock_code_and_rejects_real_collision(self):
        from .actual_attendance import commit_batch, ImportConflict
        batch = self.upload()
        stored = AttendanceImport.objects.get(pk=batch['uuid'])
        employee = self.staff.employee_profile
        employee.employee_code = 'MRE067'
        employee.display_name = 'Mai Thị Linh Chi'
        employee.save()
        stored.source['employees'][0].update(code='MRE067', name=employee.display_name)
        stored.save(update_fields=['source'])
        AttendanceEmployeeMapping.objects.create(source_code='00244', employee=employee)
        # A source code linked to another person remains a genuine conflict.
        collision = AttendanceEmployeeMapping.objects.create(source_code='MRE067', employee=self.other.employee_profile)
        with self.assertRaises(ImportConflict):
            commit_batch(self.hr, stored.pk, {'MRE067':str(employee.pk)}, False, selected_codes=['MRE067'])
        collision.delete()
        result = commit_batch(self.hr, stored.pk, {'MRE067':str(employee.pk)}, False, selected_codes=['MRE067'])
        self.assertIsNotNone(result.committed_at)
        self.assertEqual(AttendanceRecord.objects.filter(employee=employee).count(),30)
        self.assertEqual(list(AttendanceEmployeeMapping.objects.filter(employee=employee).values_list('source_code',flat=True)), ['00244'])
        self.assertFalse(AttendanceEmployeeMapping.objects.filter(source_code='MRE067').exists())
        commit_batch(self.hr, stored.pk, {'MRE067':str(employee.pk)}, False, selected_codes=['MRE067'])
        self.assertEqual(AttendanceRecord.objects.filter(employee=employee).count(),30)

    def test_draft_resume_commit_and_mapping_reuse(self):
        batch=self.upload()
        url=f"/api/v1/leave/attendance-imports/{batch['uuid']}/"
        mapping={'001':str(self.staff.employee_profile.pk)}
        response=self.client.post(url+'save_mapping/',{'mappings':mapping,'summary_mappings':{'001':'9'}},format='json')
        self.assertEqual(response.status_code,200,response.data)
        self.assertEqual(AttendanceRecord.objects.count(),0)
        self.assertEqual(AttendanceEmployeeMapping.objects.count(),0)
        drafts=self.client.get('/api/v1/leave/attendance-imports/pending/?month=2026-09').data
        self.assertEqual(drafts[0]['mappings'],mapping)
        for role in (self.staff,self.leader,self.other):
            self.client.force_authenticate(role)
            self.assertEqual(self.client.get('/api/v1/leave/attendance-imports/pending/?month=2026-09').status_code,403)
            self.assertEqual(self.client.post(url+'save_mapping/',{'mappings':mapping},format='json').status_code,403)
        self.client.force_authenticate(self.hr)
        response=self.client.post(url+'commit/',{'mappings':mapping,'summary_mappings':{'001':'9'}},format='json')
        self.assertEqual(response.status_code,200,response.data)
        self.assertEqual(self.client.post(url+'commit/',{'mappings':mapping},format='json').status_code,200)
        self.assertEqual(AttendanceRecord.objects.count(),30)
        self.client.force_authenticate(self.staff)
        person=self.client.get('/api/v1/leave/actual-attendance/?month=2026-09').data['employees'][0]
        self.assertEqual(person['hr_month_total'],'24.5')
        self.assertEqual(person['hr_leave_days'],'2.5')
        self.assertEqual(person['timing_counts']['late_minutes'],30)
        self.assertNotIn('source',person)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get('/api/v1/leave/actual-attendance/?month=2026-09').data['employees'],[])
        again=self.upload()
        self.assertEqual(again['mappings'],mapping)
        self.assertEqual(again['saved_mappings'],mapping)

    def test_invalid_summary_and_employment_rejected(self):
        batch=self.upload();url=f"/api/v1/leave/attendance-imports/{batch['uuid']}/"
        mapping={'001':str(self.staff.employee_profile.pk)}
        self.assertEqual(self.client.post(url+'commit/',{'mappings':mapping,'summary_mappings':{'001':'9999'}},format='json').status_code,400)
        self.assertEqual(self.client.post(url+'commit/',{'mappings':mapping,'summary_mappings':{'001':''}},format='json').status_code,400)
        employee=self.staff.employee_profile;employee.employment_status='terminated';employee.save()
        self.assertEqual(self.client.post(url+'commit/',{'mappings':mapping},format='json').status_code,400)
        self.assertEqual(AttendanceRecord.objects.count(),0)

    def test_company_month_import_routes_records_to_each_employees_team(self):
        from copy import deepcopy
        from .models import AttendanceImport

        batch = self.upload()
        stored = AttendanceImport.objects.get(pk=batch['uuid'])
        self.assertNotIn('team_uuid', stored.source)
        alpha, beta = self.staff.employee_profile, self.other.employee_profile
        self.assertNotEqual(alpha.team_id, beta.team_id)
        extra = deepcopy(stored.source['employees'][0])
        extra.update(code='002', name='Nhân sự Team khác', summary_row='10')
        stored.source['employees'].append(extra)
        stored.source['summary_options'].append({'row': '10', 'name': extra['name'], 'workdays': '20', 'leave_days': '3'})
        stored.source['row_count'] = 60
        stored.save()
        response = self.client.post(f"/api/v1/leave/attendance-imports/{batch['uuid']}/commit/", {
            'mappings': {'001': str(alpha.pk), '002': str(beta.pk)},
            'summary_mappings': {'001': '9', '002': '10'}, 'selected_codes': ['001', '002'],
        }, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        rows = self.client.get('/api/v1/leave/actual-attendance/?month=2026-09').data['employees']
        self.assertEqual({p['uuid']: p['team_uuid'] for p in rows}, {
            str(alpha.pk): str(alpha.team_id), str(beta.pk): str(beta.team_id),
        })
        self.assertEqual({p['uuid']: p['hr_month_total'] for p in rows}, {str(alpha.pk): '24.5', str(beta.pk): '20'})
        for user, expected in ((self.leader, alpha), (self.staff, alpha), (self.other, beta)):
            self.client.force_authenticate(user)
            rows = self.client.get('/api/v1/leave/actual-attendance/?month=2026-09').data['employees']
            self.assertEqual([p['uuid'] for p in rows], [str(expected.pk)])

    def test_partial_import_keeps_unmapped_people_and_retries_safely(self):
        from copy import deepcopy
        from .models import AttendanceImport
        employee = self.other.employee_profile
        employee.employee_code = 'MRE002'
        employee.save()
        AttendanceEmployeeMapping.objects.create(source_code='00999', employee=employee)
        batch=self.upload();stored=AttendanceImport.objects.get(pk=batch['uuid'])
        extra=deepcopy(stored.source['employees'][0]);extra.update(code='MRE002',name='Người thứ hai',summary_row='10')
        stored.source['employees'].append(extra)
        stored.source['summary_options'].append({'row':'10','name':'Người thứ hai','workdays':'20','leave_days':'3'})
        stored.source['row_count']=60;stored.save()
        url=f"/api/v1/leave/attendance-imports/{batch['uuid']}/commit/"
        payload={'mappings':{'001':str(self.staff.employee_profile.pk)},'selected_codes':['001'],'summary_mappings':{'001':'9','MRE002':'10'}}
        first=self.client.post(url,payload,format='json')
        self.assertEqual(first.status_code,200,first.data)
        again=self.client.post(url,payload,format='json')
        self.assertEqual(again.status_code,200,again.data)
        self.assertEqual(first.data['uuid'],again.data['uuid'])
        self.assertEqual(AttendanceRecord.objects.count(),30)
        stored.refresh_from_db()
        self.assertIsNone(stored.committed_at)
        self.assertEqual([e['code'] for e in stored.source['employees']],['MRE002'])
        final=self.client.post(url,{'mappings':{'MRE002':str(self.other.employee_profile.pk)},'selected_codes':['MRE002']},format='json')
        self.assertEqual(final.status_code,200,final.data)
        self.assertEqual(AttendanceRecord.objects.count(),60)
        self.assertEqual(AttendanceEmployeeMapping.objects.get(employee=employee).source_code, '00999')
        self.assertEqual(self.client.post(url, {'mappings': {'MRE002': str(employee.pk)}, 'selected_codes': ['MRE002']}, format='json').status_code, 200)
        self.assertEqual(AttendanceRecord.objects.count(),60)

    def test_partial_import_accepts_blank_summaries_for_unselected_people(self):
        from copy import deepcopy
        from .models import AttendanceImport

        batch = self.upload()
        stored = AttendanceImport.objects.get(pk=batch['uuid'])
        extra = deepcopy(stored.source['employees'][0])
        extra.update(code='002', name='Chưa ghép tổng HR', summary_row=None, hr_month_total=None, hr_leave_days=None)
        stored.source['employees'].append(extra)
        stored.source['row_count'] = 60
        stored.save()
        url = f"/api/v1/leave/attendance-imports/{batch['uuid']}/"
        mappings = {'001': str(self.staff.employee_profile.pk), '002': str(self.other.employee_profile.pk)}
        payload = {'mappings': mappings, 'summary_mappings': {'001': '9', '002': ''}}
        draft = self.client.post(url + 'save_mapping/', payload, format='json')
        self.assertEqual(draft.status_code, 200, draft.data)
        self.assertEqual(AttendanceRecord.objects.count(), 0)
        # Blank can explicitly clear a draft link; it never makes a row importable.
        self.assertEqual(self.client.post(url + 'commit/', {**payload, 'selected_codes': ['002']}, format='json').status_code, 400)
        self.assertEqual(AttendanceRecord.objects.count(), 0)
        self.assertEqual(AttendanceImport.objects.count(), 1)
        selected = {**payload, 'selected_codes': ['001']}
        result = self.client.post(url + 'commit/', selected, format='json')
        self.assertEqual(result.status_code, 200, result.data)
        retry = self.client.post(url + 'commit/', selected, format='json')
        self.assertEqual(retry.status_code, 200, retry.data)
        self.assertEqual(retry.data['uuid'], result.data['uuid'])
        self.assertEqual(AttendanceRecord.objects.count(), 30)
        self.assertFalse(AttendanceRecord.objects.filter(employee=self.other.employee_profile).exists())
        stored.refresh_from_db()
        self.assertIsNone(stored.committed_at)
        self.assertEqual([p['code'] for p in stored.source['employees']], ['002'])
        self.assertEqual(stored.source['employees'][0]['summary_row'], '')


    def test_exclude_pending_row_preserves_people_and_records(self):
        batch = self.upload()
        url = f"/api/v1/leave/attendance-imports/{batch['uuid']}/exclude-row/"
        before = AttendanceRecord.objects.count()
        for user in (self.staff, self.leader, self.other):
            self.client.force_authenticate(user)
            self.assertEqual(self.client.post(url, {'code':'001'}, format='json').status_code, 403)
        self.client.force_authenticate(self.hr)
        self.assertEqual(self.client.post(url, {'code':'missing'}, format='json').status_code, 400)
        for _ in range(2):
            result = self.client.post(url, {'code':'001'}, format='json')
            self.assertEqual(result.status_code, 200, result.data)
            self.assertEqual(result.data['source']['employees'], [])
        stored = AttendanceImport.objects.get(pk=batch['uuid'])
        self.assertEqual(len(stored.source['excluded_rows']), 1)
        self.assertEqual(AttendanceRecord.objects.count(), before)
        self.assertTrue(type(self.staff.employee_profile).objects.filter(pk=self.staff.employee_profile.pk).exists())
