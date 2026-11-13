from unittest.mock import patch
from django.test import TestCase
from .test_webcake_history import HistoryTests
from .models import WebcakeWebhookInbox, WebcakeReportOrder, Order


class AttributionHistoryTests(TestCase):
    setUpBase=HistoryTests.setUpBase
    post=HistoryTests.post
    send=HistoryTests.send
    scan=HistoryTests.scan
    commit=HistoryTests.commit
    def setUp(self):
        HistoryTests.setUp(self)
        self.env=patch.dict('os.environ',{'WEBCAKE_ADS_ATTRIBUTION_ENABLED':'1'});self.env.start();self.addCleanup(self.env.stop)
        self.raw['fields']['radio_input_3']=self.owner['code']

    def test_history_queues_new_receipt_then_publishes_once(self):
        from .webcake_webhook import process_pending
        run=self.scan();self.commit(run);run.refresh_from_db()
        self.assertEqual(run.state,'done')
        receipt=WebcakeWebhookInbox.objects.get()
        self.assertEqual(receipt.attribution['history_run'],str(run.pk))
        self.assertFalse(WebcakeReportOrder.objects.exists())
        process_pending(self.c)
        receipt.refresh_from_db();self.assertEqual(receipt.state,'accepted',receipt.reason)
        self.assertEqual(Order.objects.count(),1)
        before=list(WebcakeReportOrder.objects.values())
        again=self.scan();self.commit(again);process_pending(self.c)
        self.assertEqual(before,list(WebcakeReportOrder.objects.values()))

    def test_shared_page_accepts_other_radio_without_reassigning_page(self):
        from uuid import uuid4
        from .webcake_webhook import process_pending
        person={'uuid':str(uuid4()),'name':'Other staff','code':'OTHER','team_uuid':self.team,'webcake_eligible':True}
        self.ctx['employees'].append(person)
        self.payload['fields']['radio']={'ads':'OTHER','pick':'Buy Combo 2 Books = 1199 PHP + Freeship'}
        owner_id=self.page.connection_id
        response=self.send(self.shared);self.assertEqual(response.status_code,202,response.data)
        process_pending(self.c)
        row=WebcakeWebhookInbox.objects.get();self.assertEqual(row.state,'accepted',row.reason)
        self.assertEqual(str(row.employee_uuid),person['uuid'])
        self.page.refresh_from_db();self.assertEqual(self.page.connection_id,owner_id)
