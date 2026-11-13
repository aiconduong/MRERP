import json
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from people_domain.models import Team

from .models import Document
from django.contrib.auth import get_user_model
from people_domain.models import Employee


class DocumentApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_demo", password="Local-Demo-1234!")
        cls.alpha = Team.objects.get(code="ALPHA")

    def setUp(self):
        self.client = APIClient()
        self.media = tempfile.TemporaryDirectory()
        self.override = override_settings(MEDIA_ROOT=self.media.name)
        self.override.enable()

    def tearDown(self):
        self.override.disable()
        self.media.cleanup()

    def login(self, username):
        self.assertTrue(self.client.login(username=username, password="Local-Demo-1234!"))

    def _create_team_document(self):
        self.login("leader.demo")
        # Historical file fixture: new public uploads are disabled by ADR-0046.
        from config.file_storage import save_upload
        from .models import DocumentVersion, DocumentFile
        owner=Employee.objects.get(identity_user__username='leader.demo')
        doc=Document.objects.create(title='Legacy Team file',owner=owner,scope='teams')
        doc.audience_teams.add(self.alpha)
        version=DocumentVersion.objects.create(document=doc,number=1,uploaded_by=owner.identity_user)
        DocumentFile.objects.create(version=version,**save_upload(SimpleUploadedFile('guide.txt',b'hello team',content_type='text/plain'),'documents'))
        return self.client.get(f'/api/v1/documents/documents/{doc.pk}/')

    def test_link_only_rejects_empty_link_and_every_file_upload(self):
        from .models import DocumentFile, DocumentVersion
        self.login('leader.demo')
        payload={'title':'New','scope':'teams','team_uuids':json.dumps([str(self.alpha.pk)])}
        self.assertEqual(self.client.post('/api/v1/documents/documents/',payload,format='multipart').status_code,400)
        for url in ['', 'https://example.com/jd']:
            response=self.client.post('/api/v1/documents/documents/',{**payload,'external_url':url,'attachments':SimpleUploadedFile('new.txt',b'new',content_type='text/plain')},format='multipart')
            self.assertEqual(response.status_code,400,response.data)
        self.assertFalse(Document.objects.exists())
        self.assertFalse(DocumentFile.objects.exists())
        self.assertFalse(DocumentVersion.objects.exists())
        self.assertEqual(list(__import__('pathlib').Path(self.media.name).rglob('*')),[])
        legacy=self._create_team_document()
        response=self.client.post(f"/api/v1/documents/documents/{legacy.data['uuid']}/versions/",{'attachments':SimpleUploadedFile('next.txt',b'next',content_type='text/plain')},format='multipart')
        self.assertEqual(response.status_code,400)
        self.assertEqual(DocumentVersion.objects.count(),1)

    def test_external_link_validation_scope_and_archive(self):
        self.login("leader.demo")
        payload = {"title": "Lark JD", "scope": "teams", "team_uuids": [str(self.alpha.pk)],
                   "external_url": "https://example.com/docx/jd"}
        created = self.client.post("/api/v1/documents/documents/", payload, format="json")
        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data["versions"], [])
        uid = created.data["uuid"]
        for url in ["javascript:alert(1)", "http://example.com", "https://user:pass@example.com"]:
            response = self.client.post("/api/v1/documents/documents/", {**payload, "external_url": url}, format="json")
            self.assertEqual(response.status_code, 400)
        denied = self.client.post(f"/api/v1/documents/documents/{uid}/versions/", {
            "attachments": SimpleUploadedFile("x.txt", b"x", content_type="text/plain")}, format="multipart")
        self.assertEqual(denied.status_code, 400)
        self.client.logout(); self.login("other.demo")
        self.assertEqual(self.client.get(f"/api/v1/documents/documents/{uid}/").status_code, 404)
        self.client.logout(); self.login("staff.demo")
        self.assertEqual(self.client.get(f"/api/v1/documents/documents/{uid}/").data["external_url"], payload["external_url"])
        self.assertEqual(self.client.post("/api/v1/documents/documents/", payload, format="json").status_code, 403)
        self.client.logout(); self.login("leader.demo")
        self.assertEqual(self.client.post(f"/api/v1/documents/documents/{uid}/archive/").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/documents/documents/").data["count"], 0)

    def test_team_audience_and_protected_download(self):
        created = self._create_team_document()
        file_uuid = created.data["versions"][0]["files"][0]["uuid"]
        self.client.logout()
        self.login("staff.demo")
        self.assertEqual(self.client.get("/api/v1/documents/documents/").data["count"], 1)
        download = self.client.get(f"/api/v1/documents/files/{file_uuid}/download/")
        self.assertEqual(download.status_code, 200)
        # Consume the test client's streaming iterator: its wrapper closes the file
        # while protecting TestCase's outer transaction from request_finished hooks.
        self.assertEqual(b"".join(download.streaming_content), b"hello team")
        self.client.logout()
        self.login("other.demo")
        self.assertEqual(self.client.get("/api/v1/documents/documents/").data["count"], 0)
        self.assertEqual(self.client.get(f"/api/v1/documents/files/{file_uuid}/download/").status_code, 403)

    def test_staff_cannot_upload_and_owner_can_archive_restore(self):
        created = self._create_team_document()
        uuid = created.data["uuid"]
        archived = self.client.post(f"/api/v1/documents/documents/{uuid}/archive/")
        self.assertEqual(archived.status_code, 200)
        self.assertTrue(archived.data["is_archived"])
        restored = self.client.post(f"/api/v1/documents/documents/{uuid}/restore/")
        self.assertEqual(restored.status_code, 200)
        self.assertFalse(restored.data["is_archived"])
        self.client.logout()
        self.login("staff.demo")
        denied = self.client.post("/api/v1/documents/documents/", {
            "title": "Không được phép", "scope": "company",
            "attachments": SimpleUploadedFile("x.txt", b"x", content_type="text/plain"),
        }, format="multipart")
        self.assertEqual(denied.status_code, 403)

    def test_ceo_company_read_capability_includes_team_documents(self):
        created = self._create_team_document()
        self.client.logout()
        self.login("ceo.demo")
        response = self.client.get("/api/v1/documents/documents/")
        self.assertEqual(response.status_code, 200)
        self.assertIn(created.data["uuid"], [item["uuid"] for item in response.data["results"]])

    def test_revoked_capability_blocks_list_detail_download_and_new_version(self):
        created = self._create_team_document()
        user = get_user_model().objects.get(username='leader.demo')
        user.groups.clear()
        self.client.force_authenticate(get_user_model().objects.get(pk=user.pk))
        detail = f"/api/v1/documents/documents/{created.data['uuid']}/"
        file_uuid = created.data['versions'][0]['files'][0]['uuid']
        for url in ['/api/v1/documents/documents/', detail, f'/api/v1/documents/files/{file_uuid}/download/']:
            with self.subTest(url=url): self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.client.post(detail+'versions/', {'note':'Không được phép'}, format='json').status_code, 403)

    def test_account_and_employment_gate_covers_download_and_mutation(self):
        created = self._create_team_document()
        user = get_user_model().objects.get(username='leader.demo')
        detail = f"/api/v1/documents/documents/{created.data['uuid']}/"
        file_uuid = created.data['versions'][0]['files'][0]['uuid']
        for state in ['locked', 'ended']:
            user.is_active = state != 'locked'; user.save()
            Employee.objects.filter(identity_user=user).update(employment_status='terminated' if state=='ended' else 'official')
            self.client.force_authenticate(get_user_model().objects.get(pk=user.pk))
            for url in ['/api/v1/documents/documents/', detail, f'/api/v1/documents/files/{file_uuid}/download/']:
                with self.subTest(state=state, url=url): self.assertEqual(self.client.get(url).status_code, 403)
            self.assertEqual(self.client.post(detail+'archive/').status_code, 403)
        self.assertIsNone(Document.objects.get(pk=created.data['uuid']).archived_at)
