from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth.models import Permission
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase
from django.utils import timezone
from rest_framework.test import APITestCase

from people_domain.models import AuditEvent
from . import test_team_attendance as existing
from .models import AttendanceRecord, TeamAttendanceBoard, TeamAttendancePublication
from .source_retention import expires_at, purge_expired_sources, source_available, source_path
from .test_attendance_import import fixture_bytes

BASE = existing.BASE


class RetentionCalendarTests(SimpleTestCase):
    def test_three_calendar_months_and_exact_boundary(self):
        for start, end in [('2026-01-31', '2026-04-30'), ('2026-11-30', '2027-02-28'),
                           ('2027-11-30', '2028-02-29'), ('2026-07-06', '2026-10-06')]:
            with self.subTest(start=start):
                posted = timezone.make_aware(datetime.fromisoformat(start+'T09:30:00'))
                expiry = timezone.make_aware(datetime.fromisoformat(end+'T09:30:00'))
                item = SimpleNamespace(published_at=posted, created_at=posted, file_deleted_at=None)
                self.assertEqual(expires_at(item), expiry)
                self.assertFalse(source_available(item, expiry))

    def test_namespace_rejects_other_modules_and_traversal(self):
        for key in ['documents/'+('a'*32)+'.xlsx', 'attendance-team/../docs.xlsx',
                    '/attendance-team/'+('a'*32)+'.png', 'attendance-team/source.png']:
            with self.assertRaises(ValueError):
                source_path(key)


class RetentionAndReplacementTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        existing.TeamAttendanceTests.setUpTestData.__func__(cls)

    setUp = existing.TeamAttendanceTests.setUp

    def upload(self, *, period=None, replacement=None, team=None, sheet=False, user=None):
        actor = user or self.hr
        self.client.force_authenticate(type(actor).objects.get(pk=actor.pk))
        values = {'team_uuid': str((team or self.alpha).pk), 'month': '2026-09' if sheet else '2026-10',
                  'title': 'Bảng kiểm thử', 'read_attendance': sheet,
                  'file': SimpleUploadedFile('test.xlsx' if sheet else 'test.png',
                      fixture_bytes() if sheet else existing.PNG,
                      content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' if sheet else 'image/png')}
        if period: values['period'] = period
        if replacement: values['replaces_uuid'] = str(replacement)
        return self.client.post(BASE+'upload-preview/', values, format='multipart')

    def publish(self, draft, *, sheet=False):
        self.client.force_authenticate(type(self.hr).objects.get(pk=self.hr.pk))
        return self.client.post(BASE+str(draft['uuid'])+'/publish/',
            {'mappings': {'00001': str(self.staff.employee_profile.pk)}} if sheet else {}, format='json')

    def age(self, uuid, *, draft=False):
        older = timezone.make_aware(datetime(2026, 1, 31, 9, 30))
        values = {'created_at': older}
        if not draft: values['published_at'] = older
        TeamAttendancePublication.objects.filter(pk=uuid).update(**values)
        return timezone.make_aware(datetime(2026, 4, 30, 9, 30))

    def test_hr_can_replace_legacy_month_image_without_opening_new_month_image_uploads(self):
        original = self.upload().data
        self.assertEqual(self.publish(original).status_code, 200)
        self.assertEqual(self.upload(period='month').status_code, 400)
        replacement = self.upload(period='month', replacement=original['uuid'])
        self.assertEqual(replacement.status_code, 201, replacement.data)
        published = self.publish(replacement.data)
        self.assertEqual(published.data['version'], 2)
        self.assertEqual(published.data['period'], 'month')
        self.assertEqual(AttendanceRecord.objects.count(), 0)
        response = self.client.get(original['download_url'])
        self.assertEqual(b''.join(response.streaming_content), existing.PNG)
        self.assertEqual(self.upload(period='month', replacement=original['uuid']).status_code, 409)

    def test_replacement_scope_privacy_permissions_and_stale_publish(self):
        original = self.upload().data
        self.assertEqual(self.upload(period='month', replacement=original['uuid']).status_code, 404)
        self.publish(original)
        self.assertEqual(self.upload(period='month', replacement=original['uuid'], team=self.beta).status_code, 400)
        self.assertEqual(self.upload(period='week-1', replacement=original['uuid']).status_code, 400)
        for user in [self.staff, self.leader, self.ceo]:
            self.assertEqual(self.upload(period='month', replacement=original['uuid'], user=user).status_code, 403)
        permission = Permission.objects.get(codename='publish_team_attendance_board')
        group = self.hr.groups.first()
        group.permissions.remove(permission)
        self.assertEqual(self.upload(period='month', replacement=original['uuid']).status_code, 403)
        group.permissions.add(permission)
        self.hr.is_active = False
        self.hr.save(update_fields=['is_active'])
        self.assertEqual(self.upload(period='month', replacement=original['uuid']).status_code, 403)
        self.hr.is_active = True
        self.hr.save(update_fields=['is_active'])
        actor = self.hr.employee_profile
        actor.employment_status = 'ended'
        actor.save(update_fields=['employment_status'])
        self.assertEqual(self.upload(period='month', replacement=original['uuid']).status_code, 403)
        actor.employment_status = 'official'
        actor.save(update_fields=['employment_status'])
        self.hr = type(self.hr).objects.get(pk=self.hr.pk)
        first = self.upload(period='month', replacement=original['uuid']).data
        second = self.upload(period='month', replacement=original['uuid']).data
        self.assertEqual(self.publish(first).status_code, 200)
        self.assertEqual(self.publish(second).status_code, 409)

    def test_expired_source_access_is_scoped_and_redacts_cache_before_cleanup(self):
        original = self.upload().data
        self.publish(original)
        now = self.age(original['uuid'])
        with patch('leave_domain.source_retention.timezone.now', return_value=now):
            self.client.force_authenticate(self.staff)
            detail = self.client.get(BASE+str(original['uuid'])+'/')
            self.assertFalse(detail.data['file_available'])
            self.assertNotIn('storage_key', detail.data)
            self.assertEqual(self.client.get(original['download_url']).status_code, 410)
            self.assertEqual(self.client.get(original['preview_url']).status_code, 410)
            self.client.force_authenticate(self.other)
            self.assertEqual(self.client.get(original['download_url']).status_code, 404)
            self.assertEqual(self.client.get(BASE+str(original['uuid'])+'/').status_code, 404)
            self.staff.is_active = False
            self.staff.save(update_fields=['is_active'])
            self.client.force_authenticate(self.staff)
            self.assertEqual(self.client.get(original['download_url']).status_code, 403)

    def test_dry_run_and_cleanup_preserve_workdays_import_and_version_history(self):
        draft = self.upload(period='month', sheet=True).data
        self.assertEqual(self.publish(draft, sheet=True).status_code, 200)
        now = self.age(draft['uuid'])
        item = TeamAttendancePublication.objects.get(pk=draft['uuid'])
        records = list(AttendanceRecord.objects.values('pk', 'data', 'version', 'batch_id'))
        grid = item.preview['monthly_grid']
        file = source_path(item.storage_key)
        self.assertTrue(file.exists())
        self.assertTrue(item.preview['sheets'])
        report = purge_expired_sources(dry_run=True, now=now)
        self.assertEqual(report['expired'], 1)
        self.assertEqual(report['purged'], 0)
        self.assertTrue(file.exists())
        with patch('leave_domain.source_retention.timezone.now', return_value=now):
            detail = self.client.get(BASE+str(item.pk)+'/').data
            self.assertNotIn('sheets', detail['preview'])
            self.assertEqual(detail['preview']['monthly_grid'], grid)
        report = purge_expired_sources(now=now)
        self.assertEqual(report['purged'], 1)
        self.assertGreater(report['bytes_removed'], 0)
        self.assertFalse(file.exists())
        item.refresh_from_db()
        self.assertEqual(item.preview['monthly_grid'], grid)
        self.assertNotIn('sheets', item.preview)
        self.assertEqual(item.version, 1)
        self.assertTrue(item.file_deleted_at)
        self.assertEqual(list(AttendanceRecord.objects.values('pk', 'data', 'version', 'batch_id')), records)
        self.assertTrue(item.attendance_import.source['employees'])
        self.assertEqual(purge_expired_sources(now=now)['purged'], 0)
        self.assertEqual(AuditEvent.objects.filter(action='attendance.source.expired').count(), 1)

    def test_old_draft_cannot_publish_and_cleanup_does_not_touch_new_drafts(self):
        old = self.upload().data
        now = self.age(old['uuid'], draft=True)
        fresh = self.upload(period='week-1').data
        with patch('leave_domain.source_retention.timezone.now', return_value=now):
            self.assertEqual(self.publish(old).status_code, 410)
            self.assertEqual(self.publish(fresh).status_code, 200)
        self.assertEqual(purge_expired_sources(now=now)['purged'], 1)
        self.assertIsNone(TeamAttendancePublication.objects.get(pk=old['uuid']).published_at)
        self.assertTrue(source_path(TeamAttendancePublication.objects.get(pk=fresh['uuid']).storage_key).exists())

    def test_source_with_live_reference_is_not_deleted(self):
        original = self.upload().data
        self.publish(original)
        now = self.age(original['uuid'])
        old = TeamAttendancePublication.objects.get(pk=original['uuid'])
        board = TeamAttendanceBoard.objects.create(team=self.beta, month=old.board.month, version=1)
        live = TeamAttendancePublication.objects.create(board=board, filename=old.filename,
            storage_key=old.storage_key, content_type=old.content_type, size=old.size,
            title='Nguồn dùng chung', created_by=self.hr, version=1, published_at=now)
        report = purge_expired_sources(now=now)
        self.assertEqual(report['deferred_shared'], 1)
        self.assertEqual(report['purged'], 0)
        self.assertTrue(source_path(live.storage_key).exists())
