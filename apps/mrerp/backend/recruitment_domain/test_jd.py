from datetime import timedelta
from django.core.management import call_command
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase
from documents_domain.models import Document
from .models import HiringRequest, RecruitmentJDContent
from .services import edit_request
from rest_framework.exceptions import ValidationError

class JDTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)

    def setUp(self):
        self.user=get_user_model().objects.get(username='leader.demo')
        self.employee=self.user.employee_profile
        self.jd=Document.objects.create(title='JD Test',category='JD MRECOM',scope='company',owner=self.employee,external_url='https://example.com/jd')
        RecruitmentJDContent.objects.create(document=self.jd,source_url=self.jd.external_url,content='Nội dung JD chuẩn\nYêu cầu và quyền lợi.')
        self.client.force_login(self.user)

    def test_select_submit_and_scope(self):
        options=self.client.get('/api/v1/recruitment/options/')
        self.assertEqual(options.status_code,200)
        self.assertIn(str(self.jd.pk),[d['uuid'] for d in options.data['positions']])
        team=options.data['teams'][0]['uuid']
        response=self.client.post('/api/v1/recruitment/requests/',{'team_uuid':team,'title':'ignored','headcount':2,'justification':'Bổ sung','jd_document':str(self.jd.pk)},format='json')
        self.assertEqual(response.status_code,201,response.data)
        item=HiringRequest.objects.get(pk=response.data['uuid'])
        self.assertEqual(item.title,'JD Test')
        self.assertEqual(item.jd_url,self.jd.external_url)
        item=edit_request(self.user,item,{'deadline':timezone.localdate()+timedelta(days=15)})
        item=edit_request(self.user,item,submit=True)
        self.assertEqual(item.status,'pending')
        self.assertFalse(hasattr(item,'opening'))
        self.jd.scope='hr_confidential';self.jd.save()
        self.assertNotIn(str(self.jd.pk),[d['uuid'] for d in self.client.get('/api/v1/recruitment/options/').data['positions']])
        response=self.client.post('/api/v1/recruitment/requests/',{'team_uuid':team,'title':'ignored','headcount':2,'justification':'Bổ sung','jd_document':str(self.jd.pk)},format='json')
        self.assertEqual(response.status_code,400)
        self.client.force_login(get_user_model().objects.get(username='staff.demo'))
        self.assertEqual(self.client.get('/api/v1/recruitment/options/').status_code,403)

    def test_archive_rejects_existing_draft(self):
        item=HiringRequest.objects.create(team=self.employee.team,requester=self.employee,title='JD Test',jd_document=self.jd,jd_url=self.jd.external_url,justification='Bổ sung',deadline=timezone.localdate())
        self.jd.archived_at=timezone.now();self.jd.save()
        with self.assertRaises(ValidationError): edit_request(self.user,item,submit=True)

    def test_one_action_submit_without_reason_deadline_and_public_snapshot(self):
        from .services import review_hiring_request, close_opening
        from .public import PublicOpeningViewSet, PublicOpeningSerializer
        team=self.client.get('/api/v1/recruitment/options/').data['teams'][0]['uuid']
        response=self.client.post('/api/v1/recruitment/requests/',{'team_uuid':team,'title':'ignored','headcount':1,'jd_document':str(self.jd.pk),'submit':True},format='json')
        self.assertEqual(response.status_code,201,response.data)
        item=HiringRequest.objects.get(pk=response.data['uuid'])
        self.assertEqual(item.status,'pending')
        self.assertEqual(item.justification,'')
        self.assertIsNone(item.deadline)
        expected='Nội dung JD chuẩn\nYêu cầu và quyền lợi.'
        self.assertEqual(item.description,expected)
        hr=get_user_model().objects.get(username='hr.demo')
        review_hiring_request(actor_user=hr,hiring_request=item,decision='approved',note='')
        opening=item.opening
        self.assertTrue(PublicOpeningViewSet().get_queryset().filter(pk=opening.pk).exists())
        RecruitmentJDContent.objects.filter(document=self.jd).update(content='Changed later')
        self.assertEqual(PublicOpeningSerializer(opening).data['description'],expected)
        self.assertEqual(PublicOpeningSerializer(opening).data['jd_content'],expected)
        self.assertNotIn('justification',PublicOpeningSerializer(opening).data)
        close_opening(hr,opening)
        self.assertFalse(PublicOpeningViewSet().get_queryset().filter(pk=opening.pk).exists())

    def test_original_jd_can_be_submitted_and_published_without_text_copy(self):
        from .services import review_hiring_request
        from .serializers import OpeningSerializer
        RecruitmentJDContent.objects.all().delete()
        team=self.client.get('/api/v1/recruitment/options/').data['teams'][0]['uuid']
        response=self.client.post('/api/v1/recruitment/requests/',{'team_uuid':team,'title':'ignored','headcount':1,'jd_document':str(self.jd.pk),'submit':True},format='json')
        self.assertEqual(response.status_code,201,response.data)
        item=HiringRequest.objects.get(pk=response.data['uuid'])
        self.assertEqual(item.description,'')
        self.assertEqual(item.status,'pending')
        self.assertFalse(hasattr(item,'opening'))
        review_hiring_request(actor_user=get_user_model().objects.get(username='hr.demo'),hiring_request=item,decision='approved',note='')
        item.refresh_from_db()
        self.assertTrue(OpeningSerializer(item.opening).data['public_available'])
        public=self.client.get(f'/api/v1/public/recruitment/openings/{item.opening.slug}/')
        self.assertEqual(public.status_code,200)
        self.assertEqual(public.data['jd_url'],self.jd.external_url)

    def test_original_jd_view_url_is_lark_only_and_honors_document_scope(self):
        from .models import JobOpening
        from .public import PublicOpeningSerializer
        item=HiringRequest(team=self.employee.team,requester=self.employee,title='JD Test',jd_document=self.jd,jd_url='https://company.larksuite.com/docx/Approved123?tracking=value#heading')
        opening=JobOpening(hiring_request=item,team=self.employee.team,title=item.title)
        serializer=PublicOpeningSerializer()
        self.assertEqual(serializer.get_jd_view_url(opening),'https://company.larksuite.com/docx/Approved123')
        for url in ['http://company.larksuite.com/docx/Approved123','https://larksuite.com.evil.test/docx/Approved123','https://user:pass@company.larksuite.com/docx/Approved123','https://company.larksuite.com:8443/docx/Approved123','https://company.larksuite.com/drive/folder/private','javascript:alert(1)']:
            item.jd_url=url
            self.assertEqual(serializer.get_jd_view_url(opening),'')
        item.jd_url='https://company.larksuite.com/docx/Approved123'
        self.jd.scope='hr_confidential'
        self.assertEqual(serializer.get_jd_view_url(opening),'')
        self.jd.scope='company';self.jd.archived_at=timezone.now()
        self.assertEqual(serializer.get_jd_view_url(opening),'')
