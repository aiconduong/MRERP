from django.contrib.auth import get_user_model
from django.core.management import call_command
from rest_framework.test import APITestCase
from .models import Employee

class DirectoryStatusTests(APITestCase):
    def test_counts_are_not_page_counts_and_filter_preserves_scope(self):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)
        hr = get_user_model().objects.get(username='hr.demo')
        self.client.force_login(hr)
        for i in range(25):
            Employee.objects.create(employee_code=f'TEST{i}',display_name='Filter Test',employment_status='probation' if i<23 else 'official')
        url='/api/v1/people/employees/?search=Filter%20Test'
        response=self.client.get(url+'&employment_status=probation')
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.data['count'],23)
        self.assertEqual(response.data['status_counts'],{'all':25,'official':2,'probation':23})
        self.assertTrue(all(e['employment_status']=='probation' for e in response.data['results']))
        self.assertEqual(self.client.get(url+'&employment_status=official').data['count'],2)
        self.assertEqual(self.client.get(url+'&employment_status=bad').status_code,400)
        staff=get_user_model().objects.get(username='staff.demo')
        self.client.force_login(staff)
        base=self.client.get('/api/v1/people/employees/')
        filtered=self.client.get('/api/v1/people/employees/?employment_status=official')
        self.assertEqual(base.data['count'],filtered.data['status_counts']['all'])
        self.assertLessEqual(filtered.data['count'],base.data['count'])
