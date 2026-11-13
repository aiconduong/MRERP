from copy import deepcopy
from django.test import TestCase
from django.utils import timezone
from zoneinfo import ZoneInfo
from rest_framework.exceptions import PermissionDenied
from .test_webcake_test import WebcakeTestTests
from .webcake_report_preview import apply_test_sales


class PreviewTests(TestCase):
    setUp = WebcakeTestTests.setUp
    write_config = WebcakeTestTests.write_config
    send = WebcakeTestTests.send
    process = WebcakeTestTests.process

    def setup_report(self):
        self.send(); self.process()
        day=str(timezone.now().astimezone(ZoneInfo('Asia/Ho_Chi_Minh')).date())
        team=self.config['team_uuid']; uid=self.config['employee_uuid']
        person=dict(key=team+'/'+uid, team_uuid=team, employee_uuid=uid, name='QAADS', employee_code='QAADS')
        base={'source':'facebook_sheet','metrics':{'value':'100','count':2,'ad_cost':'20'},
            'groups':{'employee_uuid':[person], 'employee_date':[{**person,'date':day,'value':'100','count':2,'ad_cost':'20'}]}}
        return base,dict(team=team,employee=uid,view='employee_day',**{'from':day,'to':day})

    def test_preview_adds_once_without_mutating_base(self):
        base,params=self.setup_report(); before=deepcopy(base)
        for _ in range(2):
            result=apply_test_sales(base,params,self.ctx)
            self.assertEqual(float(result['metrics']['value']),350100)
            self.assertEqual(result['metrics']['count'],3)
            self.assertEqual(result['metrics']['ad_cost'],'20')
            self.assertEqual(result['test_preview']['order_count'],1)
            self.assertFalse(result['metrics']['ratio_applicable'])
        self.assertEqual(base,before)

    def test_scope_and_filters(self):
        base,params=self.setup_report()
        with self.assertRaises(PermissionDenied):
            apply_test_sales(base,{**params,'team':'other'},self.ctx)
        with self.assertRaises(PermissionDenied):
            apply_test_sales(base,params,{**self.ctx,'role':'ads'})
        result=apply_test_sales(base,{**params,'employee':'other'},self.ctx)
        self.assertEqual(result['test_preview']['order_count'],0)
        self.assertEqual(result['metrics']['value'],'100')
        result=apply_test_sales(base,{**params,'from':'2020-01-01','to':'2020-01-01'},self.ctx)
        self.assertEqual(result['test_preview']['order_count'],0)
