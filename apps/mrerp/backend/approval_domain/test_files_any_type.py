"""User 01/12/2026 ("người ta muốn gửi gì lên kệ người ta"): Yêu cầu chính thức takes any file — empty, any type.
A file that fails the type/content checks is stored as application/octet-stream: download only (attachment +
nosniff), never an inline preview. Size (20 MB) and count limits stay."""
from datetime import timedelta
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from . import services
from .models import OfficialRequest, RequestFile
from .tests import BASE, Base, png


class AnyFileTests(Base):
    def send(self, *files):
        self.as_('staff')
        missing = self.client.get(f'{BASE}/form-options/').data['missing_steps_by_kind']['other']
        data = {'kind': 'other', 'due_date': (timezone.localdate() + timedelta(days=2)).isoformat(), 'level': 'high',
                'content': 'Gửi tệp', 'files': list(files),
                **({'stand_in': str(self.u('hr').employee_profile.pk)} if missing else {})}
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f'{BASE}/requests/', data, format='multipart')

    def test_empty_and_unusual_files_are_accepted(self):
        empty = SimpleUploadedFile('testnote.txt', b'', content_type='text/plain')
        odd = SimpleUploadedFile('bang-gia.rar', b'Rar!\x1a\x07\x00data', content_type='application/vnd.rar')
        noext = SimpleUploadedFile('README', b'hello', content_type='application/octet-stream')
        r = self.send(empty, odd, noext, png())
        self.assertEqual(r.status_code, 201, r.data)
        files = {f.original_name: f for f in RequestFile.objects.all()}
        self.assertEqual(set(files), {'testnote.txt', 'bang-gia.rar', 'README', 'hoa-don.png'})
        self.assertEqual(files['testnote.txt'].size, 0)
        self.assertEqual(files['bang-gia.rar'].content_type, 'application/octet-stream')
        self.assertTrue(files['bang-gia.rar'].storage_key.endswith('.bin'))
        self.assertEqual(files['hoa-don.png'].content_type, 'image/png')  # a real image still previews

    def test_unchecked_file_is_download_only(self):
        html = SimpleUploadedFile('trang.html', b'<html><script>alert(1)</script>', content_type='text/html')
        fake = SimpleUploadedFile('anh.png', b'<svg onload=alert(1)>', content_type='image/png')
        self.assertEqual(self.send(html, fake).status_code, 201)
        for f in RequestFile.objects.all():
            self.assertEqual(f.content_type, 'application/octet-stream')
            self.assertEqual(self.client.get(f'{BASE}/files/{f.pk}/preview/').status_code, 404)
            r = self.client.get(f'{BASE}/files/{f.pk}/download/')
            self.assertEqual(r.status_code, 200)
            self.assertTrue(r['Content-Disposition'].startswith('attachment'))
            self.assertEqual(r['Content-Type'], 'application/octet-stream')
            self.assertEqual(r['X-Content-Type-Options'], 'nosniff')
            # read the stream to the end: the test client then closes the file itself without closing the test DB connection
            b"".join(r.streaming_content)

    def test_size_and_name_limits_stay(self):
        with mock.patch.object(services, 'MAX_FILE_SIZE', 10):
            self.assertEqual(self.send(SimpleUploadedFile('lon.txt', b'x' * 11, content_type='text/plain')).status_code, 400)
        self.assertEqual(self.send(*[png(f'{i}.png') for i in range(6)]).status_code, 400)
        self.assertFalse(OfficialRequest.objects.exists())
