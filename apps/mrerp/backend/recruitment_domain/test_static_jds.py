import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.core.management import call_command
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from documents_domain.models import Document
from .models import HiringRequest, RecruitmentJDContent
from .static_jds import _read_catalog, static_jd_ready


class StaticJDTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)

    def setUp(self):
        self.user = get_user_model().objects.get(username='leader.demo')
        self.employee = self.user.employee_profile
        self.source = 'https://qa.larksuite.com/docx/QA'
        self.jd = Document.objects.create(title='JD QA', category='JD MRECOM', scope='company', owner=self.employee, external_url=self.source)
        RecruitmentJDContent.objects.create(document=self.jd, source_url=self.source, content='Old compatible copy')
        self.temporary = TemporaryDirectory(prefix='mrerp-static-jd-test-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        directory = self.root / str(self.jd.pk)
        directory.mkdir()
        self.hashes = {}
        for name in ('index.html', 'jd.css', 'apply.js', 'cover.webp', 'logo.webp'):
            body = f'Synthetic {name}'.encode()
            (directory / name).write_bytes(body)
            self.hashes[name] = hashlib.sha256(body).hexdigest()
        self.entry = {'key': str(self.jd.pk), 'title': self.jd.title, 'source_url': self.source,
                      'content': 'Prepared HR JD, all text.', 'files': self.hashes}
        self.write_catalog([self.entry])
        setting = override_settings(MRERP_STATIC_JD_ROOT=self.root, MRERP_RECRUITMENT_STATIC_REQUIRED=True)
        setting.enable()
        self.addCleanup(setting.disable)
        self.addCleanup(_read_catalog.cache_clear)
        self.client.force_login(self.user)
        self.preview = f'/api/v1/recruitment/jd-preview/{self.jd.pk}/'

    def write_catalog(self, templates):
        (self.root / 'registry.json').write_text(json.dumps({'version': 2, 'openings': [], 'templates': templates}), encoding='utf-8')
        _read_catalog.cache_clear()

    def submit(self):
        return self.client.post('/api/v1/recruitment/requests/', {'team_uuid': str(self.employee.team_id), 'title': 'ignored', 'jd_document': str(self.jd.pk), 'headcount': 1, 'submit': True}, format='json')

    def approve(self, identifier):
        self.client.force_login(get_user_model().objects.get(username='hr.demo'))
        return self.client.post(f'/api/v1/recruitment/requests/{identifier}/review/', {'decision': 'approved', 'note': ''}, format='json')

    def test_authorized_preview_and_options_expose_only_required_metadata(self):
        response = self.client.get(self.preview)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(set(response.data), {'uuid', 'title', 'url', 'static_ready'})
        self.assertTrue(response.data['static_ready'])
        option = next(p for p in self.client.get('/api/v1/recruitment/options/').data['positions'] if p['uuid'] == str(self.jd.pk))
        self.assertTrue(option['static_ready'])
        self.assertEqual(option['content'], self.entry['content'])
        self.assertEqual(option['preview_url'], f'/recruitment/jd-preview/{self.jd.pk}')

    def test_preview_denies_missing_capability_and_document_scope(self):
        self.client.force_login(get_user_model().objects.get(username='staff.demo'))
        self.assertEqual(self.client.get(self.preview).status_code, 403)
        self.client.force_login(self.user)
        self.jd.scope = 'hr_confidential'
        self.jd.save()
        self.assertEqual(self.client.get(self.preview).status_code, 404)
        self.jd.scope = 'company'
        self.jd.archived_at = timezone.now()
        self.jd.save()
        self.assertEqual(self.client.get(self.preview).status_code, 404)

    def test_preview_requires_document_permission_even_with_create_capability(self):
        self.user.groups.clear()
        self.user.user_permissions.add(Permission.objects.get(content_type__app_label='recruitment_domain', codename='create_hiring_request'))
        self.assertEqual(self.client.get(self.preview).status_code, 404)

    def test_preview_denies_locked_and_terminated_accounts(self):
        self.user.is_active = False
        self.user.save()
        self.assertEqual(self.client.get(self.preview).status_code, 403)
        self.user.is_active = True
        self.user.save()
        self.client.force_login(self.user)
        self.employee.employment_status = 'terminated'
        self.employee.save()
        self.assertEqual(self.client.get(self.preview).status_code, 403)

    def test_new_request_uses_catalog_content_and_publishes_after_review(self):
        response = self.submit()
        self.assertEqual(response.status_code, 201, response.data)
        item = HiringRequest.objects.get(pk=response.data['uuid'])
        self.assertEqual(item.status, 'pending')
        self.assertEqual(item.description, self.entry['content'])
        self.assertFalse(hasattr(item, 'opening'))
        self.assertEqual(self.approve(item.pk).status_code, 200)
        item.refresh_from_db()
        public = self.client.get(f'/api/v1/public/recruitment/openings/{item.opening.slug}/')
        self.assertEqual(public.status_code, 200)
        self.assertEqual(public.data['jd_url'], self.source)
        self.assertEqual(public.data['jd_content'], self.entry['content'])
        self.jd.archived_at = timezone.now()
        self.jd.save()
        self.assertEqual(self.client.get(f'/api/v1/public/recruitment/openings/{item.opening.slug}/').status_code, 404)

    def test_missing_catalog_cannot_submit_or_approve(self):
        response = self.submit()
        self.assertEqual(response.status_code, 201, response.data)
        identifier = response.data['uuid']
        self.write_catalog([])
        self.assertEqual(self.approve(identifier).status_code, 400)
        item = HiringRequest.objects.get(pk=identifier)
        self.assertEqual(item.status, 'pending')
        self.assertFalse(hasattr(item, 'opening'))
        self.client.force_login(self.user)
        before = HiringRequest.objects.count()
        response = self.submit()
        self.assertEqual(response.status_code, 400)
        self.assertEqual(HiringRequest.objects.count(), before)

    def test_checksum_and_unsafe_path_fail_closed(self):
        (self.root / str(self.jd.pk) / 'index.html').write_text('changed', encoding='utf-8')
        _read_catalog.cache_clear()
        self.assertFalse(static_jd_ready(self.source))
        self.entry['key'] = '../outside'
        self.write_catalog([self.entry])
        self.assertFalse(static_jd_ready(self.source))
