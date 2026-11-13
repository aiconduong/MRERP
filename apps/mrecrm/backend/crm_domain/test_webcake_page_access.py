import json
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase

from .test_webcake_shared_ads import SharedAdsPilotTests
from .test_webcake_webhook import WebhookTests
from .models import Order, WebcakeWebhookInbox


class DeploymentPageAccessTests(TestCase):
    send = WebhookTests.send
    process = WebhookTests.process

    def setUp(self):
        SharedAdsPilotTests.setUp(self)
        self.first.policy['report_binding']['employee_code'] = 'LINHTX'
        self.first.save()
        self.access = dict(version=1, enabled=True, team_uuid=str(self.first.team_uuid), pages={
            self.pages[0]: dict(enabled=True, ads_code='LINHTX'),
            self.pages[1]: dict(enabled=True, ads_code='DIEPEDU')})
        self.path = Path(self.directory.name) / 'pages.json'
        self.write_access()
        env = patch.dict('os.environ', {'CRM_ENV': 'production', 'WEBCAKE_PAGE_ACCESS_FILE': str(self.path)})
        env.start(); self.addCleanup(env.stop)

    def write_access(self):
        self.path.write_text(json.dumps(self.access), encoding='utf-8')

    def test_two_owners_and_replay(self):
        SharedAdsPilotTests.test_one_key_two_people_and_replay_one_order_each(self)

    def test_outside_page_wrong_ads_and_missing_key(self):
        self.assertEqual(self.send(location=f'https://www.webcake.me/preview/{uuid4()}/').status_code, 403)
        self.assertEqual(self.send(fields={'radio': {'ads': 'DIEPEDU'}}).status_code, 403)
        self.c['token'] = 'invalid-' * 10
        self.assertEqual(self.send().status_code, 401)
        self.assertFalse(WebcakeWebhookInbox.objects.exists())

    def test_missing_corrupt_and_disabled_config_fail_closed(self):
        self.path.unlink()
        self.assertEqual(self.send().status_code, 401)
        self.path.write_text('{bad', encoding='utf-8')
        self.assertEqual(self.send().status_code, 401)
        self.access['enabled'] = False
        self.write_access()
        self.assertEqual(self.send().status_code, 401)

    def test_disable_page_between_receive_and_processing(self):
        self.assertEqual(self.send().status_code, 202)
        self.access['pages'][self.pages[0]]['enabled'] = False
        self.write_access()
        self.process()
        self.assertFalse(Order.objects.exists())
        self.assertEqual(self.send().status_code, 403)

    def test_no_legacy_bypass(self):
        self.c['dynamic_webhook_connections'] = False
        self.assertEqual(self.send().status_code, 401)
        self.c['dynamic_webhook_connections'] = True
        self.c['report_webhook']['enabled'] = False
        self.assertEqual(self.send().status_code, 401)

    def test_team_mode_accepts_new_page_but_checks_ads_and_owner(self):
        self.access['mode'] = 'team'
        self.write_access()
        self.c['shared_ads_pilots'][0]['scope'] = 'team'
        self.c['shared_ads_pilots'][0]['new_employee_report_from'] = '2026-11-01'
        self.assertEqual(self.send(location=f'https://www.webcake.me/preview/{uuid4()}/').status_code, 202)
        missing = self.send(location=f'https://www.webcake.me/preview/{uuid4()}/', fields={'radio': {'ads': ''}})
        self.assertEqual(missing.status_code, 202)
        self.assertEqual(missing.data['state'], 'pending')
        result = self.send(location=f'https://www.webcake.me/preview/{uuid4()}/', fields={'radio': {'ads': 'UNKNOWN'}})
        self.assertEqual(result.status_code, 202)
        self.assertEqual(result.data['state'], 'pending')

    def test_team_mode_does_not_allow_policy_from_other_team(self):
        from .webcake_page_access import permits_policy
        self.access['mode'] = 'team'; self.write_access()
        policy = dict(self.first.policy)
        self.assertTrue(permits_policy(policy))
        policy['team_uuid'] = str(uuid4())
        self.assertFalse(permits_policy(policy))

    def test_unknown_mode_is_denied(self):
        self.access['mode'] = 'all'; self.write_access()
        self.assertEqual(self.send().status_code, 401)

    def test_revoked_employee_not_published(self):
        self.assertEqual(self.send().status_code, 202)
        self.ctx['employees'] = []
        self.process()
        self.assertFalse(Order.objects.exists())
