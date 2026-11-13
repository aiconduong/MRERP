from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient
from people_domain.models import AuditEvent, Employee, Team
from .models import Document, DocumentFolder, DocumentVersion
from .serializers import DocumentVersionSerializer


class DocumentFolderTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo',password='Local-Test-1234!')
        cls.folder=DocumentFolder.objects.create(name='Hồ sơ Team')
        cls.owner=Employee.objects.get(identity_user__username='leader.demo')
        cls.alpha=Team.objects.get(code='ALPHA')
        cls.doc=Document.objects.create(title='Hướng dẫn',owner=cls.owner,scope='teams',folder=cls.folder,external_url='https://example.com/guide')
        cls.doc.audience_teams.add(cls.alpha)
        Document.objects.create(title='Mật',owner=Employee.objects.get(identity_user__username='hr.demo'),scope='hr_confidential',folder=cls.folder,external_url='https://example.com/private')
        cls.private=DocumentFolder.objects.create(name='Riêng HR')
        Document.objects.create(title='Riêng',owner=Employee.objects.get(identity_user__username='hr.demo'),scope='hr_confidential',folder=cls.private,external_url='https://example.com/private2')

    def setUp(self):
        self.client=APIClient()

    def actor(self,name):
        self.client.force_authenticate(get_user_model().objects.get(username=name))

    def test_hr_create_rename_version_validation_and_audit(self):
        self.actor('hr.demo')
        response=self.client.post('/api/v1/documents/folders/',{'name':'  Tuyển dụng  '},format='json')
        self.assertEqual(response.status_code,201,response.data)
        self.assertEqual(response.data['name'],'Tuyển dụng')
        url=f"/api/v1/documents/folders/{response.data['uuid']}/"
        changed=self.client.patch(url,{'name':'JD mới','expected_version':1},format='json')
        self.assertEqual(changed.status_code,200,changed.data)
        self.assertEqual(changed.data['version'],2)
        self.assertEqual(self.client.patch(url,{'name':'Ghi đè','expected_version':1},format='json').status_code,409)
        self.assertEqual(self.client.patch(url,{'name':'   ','expected_version':2},format='json').status_code,400)
        self.assertEqual(self.client.post('/api/v1/documents/folders/',{'name':'jd mới'},format='json').status_code,400)
        self.assertTrue(AuditEvent.objects.filter(action='documents.folder.renamed',target_uuid=response.data['uuid']).exists())
        self.assertEqual(self.client.delete(url).status_code,405)

    def test_staff_leader_cannot_create_or_rename(self):
        for name in ['staff.demo','leader.demo']:
            self.actor(name)
            self.assertEqual(self.client.post('/api/v1/documents/folders/',{'name':'Không được'},format='json').status_code,403)
            self.assertEqual(self.client.patch(f'/api/v1/documents/folders/{self.folder.pk}/',{'name':'Không được','expected_version':1},format='json').status_code,403)

    def test_folder_counts_and_document_filter_respect_audience(self):
        self.actor('staff.demo')
        rows=self.client.get('/api/v1/documents/folders/').data['results']
        self.assertEqual([str(row['uuid']) for row in rows],[str(self.folder.pk)])
        self.assertEqual(rows[0]['document_count'],1)
        self.assertNotIn('owner',rows[0])
        data=self.client.get(f'/api/v1/documents/documents/?folder_uuid={self.folder.pk}').data
        self.assertEqual(data['count'],1)
        self.assertEqual(data['results'][0]['folder'],self.folder.pk)
        self.assertNotIn('storage_key',str(data))
        self.assertNotIn('example.com/private',str(data))
        self.assertEqual(self.client.get(f'/api/v1/documents/folders/{self.private.pk}/').status_code,404)
        self.assertEqual(self.client.get(f'/api/v1/documents/documents/?folder_uuid={self.private.pk}').status_code,404)
        self.actor('other.demo')
        self.assertEqual(self.client.get('/api/v1/documents/folders/').data['count'],0)

    def test_selected_folder_upload_keeps_scope_and_rejects_hidden_folder(self):
        self.actor('leader.demo')
        payload={'title':'Link mới','scope':'teams','team_uuids':[str(self.alpha.pk)],'external_url':'https://example.com/new','folder_uuid':str(self.folder.pk)}
        created=self.client.post('/api/v1/documents/documents/',payload,format='json')
        self.assertEqual(created.status_code,201,created.data)
        self.assertEqual(created.data['folder'],self.folder.pk)
        self.assertEqual(self.client.post('/api/v1/documents/documents/',{**payload,'folder_uuid':str(self.private.pk)},format='json').status_code,404)
        self.assertEqual(self.client.post('/api/v1/documents/documents/',{**payload,'scope':'company','team_uuids':[]},format='json').status_code,403)

    def test_gate_and_revoked_capability(self):
        groups=list(get_user_model().objects.get(username='hr.demo').groups.all())
        for state in ['no_permission','locked','ended']:
            user=get_user_model().objects.get(username='hr.demo')
            user.groups.set(groups)
            user.is_active=True;user.save()
            Employee.objects.filter(identity_user=user).update(employment_status='official')
            if state=='no_permission':user.groups.clear()
            elif state=='locked':user.is_active=False;user.save()
            else:user.is_active=True;user.save();Employee.objects.filter(identity_user=user).update(employment_status='terminated')
            self.client.force_authenticate(get_user_model().objects.get(pk=user.pk))
            self.assertEqual(self.client.get('/api/v1/documents/folders/').status_code,403)
            self.assertEqual(self.client.post('/api/v1/documents/folders/',{'name':'Từ chối'},format='json').status_code,403)
            self.assertEqual(self.client.patch(f'/api/v1/documents/folders/{self.folder.pk}/',{'name':'Từ chối','expected_version':1},format='json').status_code,403)

    def test_archived_counts_and_rename_keep_document_identity(self):
        from django.utils import timezone
        self.doc.archived_at=timezone.now();self.doc.save()
        self.actor('leader.demo')
        self.assertEqual(self.client.get('/api/v1/documents/folders/').data['count'],0)
        self.assertEqual(self.client.get('/api/v1/documents/folders/?include_archived=true').data['results'][0]['document_count'],1)
        self.actor('hr.demo')
        self.assertEqual(self.client.patch(f'/api/v1/documents/folders/{self.folder.pk}/',{'name':'Đã đổi tên','expected_version':1},format='json').status_code,200)
        self.doc.refresh_from_db();self.assertEqual(self.doc.folder_id,self.folder.pk)
        self.assertEqual(self.doc.folder.name,'Đã đổi tên')

    def test_recovered_version_preserves_original_author_without_account(self):
        version=DocumentVersion.objects.create(document=self.doc,number=1,uploaded_by=None,uploaded_by_name_snapshot='Người tải trước đây')
        self.assertEqual(DocumentVersionSerializer(version).data['uploaded_by_name'],'Người tải trước đây')
        self.assertNotIn('uploaded_by_name_snapshot',DocumentVersionSerializer(version).data)
