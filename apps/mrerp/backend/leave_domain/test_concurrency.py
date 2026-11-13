"""Exercise row locks using separate PostgreSQL connections, not sequential retries."""
from concurrent.futures import ThreadPoolExecutor
from tempfile import TemporaryDirectory
from threading import Barrier

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.db import connections
from django.test import TransactionTestCase, override_settings, skipUnlessDBFeature
from rest_framework.test import APIClient

from people_domain.models import AuditEvent, Team
from .models import AttendanceRecord, LeaveRequest, TeamAttendancePublication
from .test_team_attendance import PNG, BASE


@skipUnlessDBFeature('has_select_for_update')
class AttendanceAndLeaveConcurrencyTests(TransactionTestCase):
    def setUp(self):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)
        users = get_user_model().objects
        self.hr, self.leader, self.staff = [users.get(username=n) for n in ('hr.demo', 'leader.demo', 'staff.demo')]
        self.team = Team.objects.get(code='ALPHA')
        folder = TemporaryDirectory()
        settings = override_settings(MEDIA_ROOT=folder.name)
        settings.enable()
        self.addCleanup(folder.cleanup)
        self.addCleanup(settings.disable)

    def race(self, user, urls, payload=None):
        barrier = Barrier(2)
        def post(url):
            try:
                api = APIClient()
                api.force_authenticate(get_user_model().objects.get(pk=user.pk))
                barrier.wait(timeout=10)
                return api.post(url, payload or {}, format='json').status_code
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=2) as pool:
            return sorted(pool.map(post, urls))

    def draft(self, replaces=None):
        api = APIClient(); api.force_authenticate(self.hr)
        data = {'team_uuid': str(self.team.pk), 'month': '2026-10', 'period': 'week-1',
                'title': 'Bảng công giả kiểm thử', 'file': SimpleUploadedFile('qa.png', PNG, content_type='image/png')}
        if replaces: data['replaces_uuid'] = replaces
        response = api.post(BASE+'upload-preview/', data, format='multipart')
        self.assertEqual(response.status_code, 201, response.data)
        return response.data['uuid']

    def test_two_initial_publications_only_one_becomes_current(self):
        drafts = [self.draft(), self.draft()]
        self.assertEqual(self.race(self.hr, [BASE+u+'/publish/' for u in drafts]), [200, 409])
        published = TeamAttendancePublication.objects.get(published_at__isnull=False)
        self.assertEqual(published.version, 1)
        self.assertEqual(published.board.version, 1)
        self.assertEqual(AuditEvent.objects.filter(action='attendance.board.published').count(), 1)
        self.assertEqual(AttendanceRecord.objects.count(), 0)

    def test_two_replacements_preserve_old_image_and_one_new_version(self):
        first = self.draft()
        api = APIClient(); api.force_authenticate(self.hr)
        self.assertEqual(api.post(BASE+first+'/publish/').status_code, 200)
        drafts = [self.draft(first), self.draft(first)]
        self.assertEqual(self.race(self.hr, [BASE+u+'/publish/' for u in drafts]), [200, 409])
        versions = list(TeamAttendancePublication.objects.filter(published_at__isnull=False).order_by('version').values_list('version', flat=True))
        self.assertEqual(versions, [1, 2])
        self.assertEqual(TeamAttendancePublication.objects.get(pk=first).board.version, 2)
        winner = TeamAttendancePublication.objects.get(version=2)
        # Retrying the winner is idempotent and does not create version 3.
        self.assertEqual(api.post(BASE+str(winner.pk)+'/publish/').status_code, 200)
        self.assertEqual(AuditEvent.objects.filter(action='attendance.board.published').count(), 2)

    def test_two_approvals_only_one_review_and_notification(self):
        api = APIClient(); api.force_authenticate(self.staff)
        created = api.post('/api/v1/leave/requests/', {'start_date':'2026-10-08', 'end_date':'2026-10-08', 'reason':'Kiểm thử'}, format='json')
        self.assertEqual(created.status_code, 201)
        url = '/api/v1/leave/requests/'+created.data['uuid']+'/review/'
        self.assertEqual(self.race(self.leader, [url, url], {'decision':'approved'}), [200, 400])
        item = LeaveRequest.objects.get(pk=created.data['uuid'])
        self.assertEqual((item.status, item.version), ('approved', 2))
        self.assertEqual(AuditEvent.objects.filter(action='leave.request.reviewed').count(), 1)
        from dashboard_domain.models import Notification
        self.assertEqual(Notification.objects.filter(deduplication_key__startswith='leave-reviewed:').count(), 1)
