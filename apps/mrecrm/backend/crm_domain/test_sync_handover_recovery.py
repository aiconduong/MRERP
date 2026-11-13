from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4
from django.utils import timezone
from .test_selective_sync import SelectiveTests
from .models import CampaignCollection, CampaignCollectionItem, CampaignSchedule, Audit
from .selective_sync import tick
from .campaign_collection import step


class DetachedHandoverTests(SelectiveTests):
    def detached(self):
        row=self.schedule()
        previous=self.batch();previous.status='complete';previous.save()
        row.collection=previous;row.save()
        job=self.ready();batch=self.batch(job)
        batch.selective=False;batch.save()
        return row,batch,job

    def test_detached_legacy_yields_and_resumes_preserving_money(self):
        row,batch,job=self.detached();payload=job.payload.copy()
        tick(row,self.ctx,timezone.now())
        row.refresh_from_db();batch.refresh_from_db();job.refresh_from_db()
        self.assertEqual(batch.status,'deferred')
        self.assertEqual(row.deferred_collection_id,batch.pk)
        self.assertEqual(job.status,'held');self.assertEqual(job.payload,payload)
        self.assertTrue(row.collection.selective)
        self.assertEqual(Audit.objects.filter(action='campaign.selective_handover',object_uuid=batch.pk).count(),1)
        row.collection.status='complete';row.collection.save()
        tick(row,self.ctx,timezone.now())
        row.refresh_from_db();batch.refresh_from_db();job.refresh_from_db()
        self.assertEqual(row.collection_id,batch.pk)
        self.assertIsNone(row.deferred_collection_id)
        self.assertEqual(batch.status,'collecting');self.assertEqual(job.status,'ready')
        self.assertEqual(job.payload,payload)

    def test_detached_other_owner_is_not_adopted_and_can_finish_collection(self):
        row,batch,job=self.detached();previous=row.collection_id
        batch.actor_uuid=uuid4();batch.save()
        tick(row,self.ctx,timezone.now());row.refresh_from_db()
        self.assertEqual(row.collection_id,previous)
        self.assertEqual(row.state,'waiting')
        step(batch);batch.refresh_from_db();job.refresh_from_db()
        self.assertEqual(batch.status,'ready')
        self.assertEqual(job.status,'ready')  # Publication still requires its owner.

    def test_live_lease_or_running_job_is_never_parked(self):
        row,batch,job=self.detached();previous=row.collection_id
        batch.lease_until=timezone.now()+timedelta(minutes=1);batch.save()
        tick(row,self.ctx,timezone.now());row.refresh_from_db();job.refresh_from_db()
        self.assertEqual(row.collection_id,previous);self.assertEqual(job.status,'ready')
        batch.lease_until=None;batch.save();job.status='running';job.save()
        tick(row,self.ctx,timezone.now());row.refresh_from_db();job.refresh_from_db()
        self.assertEqual(row.collection_id,previous);self.assertEqual(job.status,'running')

    def test_paused_or_changed_revision_is_not_adopted(self):
        row,batch,job=self.detached();previous=row.collection_id
        for field,value in [('status','paused'),('revision',99),('source_revision','changed')]:
            original=getattr(batch,field);setattr(batch,field,value);batch.save()
            tick(row,self.ctx,timezone.now());row.refresh_from_db()
            self.assertEqual(row.collection_id,previous)
            setattr(batch,field,original);batch.save()

    def test_account_outside_current_scope_is_not_adopted(self):
        row,batch,job=self.detached();previous=row.collection_id
        with patch('crm_domain.campaigns.accounts_in_scope',return_value=type(self.account).objects.none()):
            tick(row,self.ctx,timezone.now())
        row.refresh_from_db();job.refresh_from_db()
        self.assertEqual(row.collection_id,previous);self.assertEqual(job.status,'ready')
