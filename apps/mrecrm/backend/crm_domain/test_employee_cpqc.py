from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, AuthenticationFailed
from .test_campaigns import CampaignTests
from .models import CampaignCollection, CampaignCollectionItem, CampaignCoverage, EmployeeCampaignCoverage, CampaignDay, CpqcPolicy, ReportPublication
from .campaigns import publish_ready
from .selective_sync import reconcile_and_publish, money_check
from .cpqc import converted


class EmployeeCpqcTests(TestCase):
    setUp = CampaignTests.setUp
    job = CampaignTests.job
    ready = CampaignTests.ready

    def request_refresh(self, **kwargs):
        return self.client.post('/api/v1/crm/cpqc/refresh/', {'team': self.team, 'employee': self.second, 'date': str(self.day), **kwargs}, format='json')

    def base(self):
        job = self.ready(spend='10')
        publish_ready(job, self.ctx, batch_source_revision='')
        CpqcPolicy.objects.create(team_uuid=self.team, actor_uuid=self.me, date_from=self.day, date_to=self.day, committed_at=timezone.now(), inventory_complete=True,
            rules={'mode': 'all_recognized', 'campaigns': [], 'accounts': [{'account_id': 'act_123', 'currency': 'USD', 'rate': '26250'}]})
        return job

    def target(self, spend='20'):
        job=self.ready(spend=spend)
        batch=CampaignCollection.objects.create(connection=self.connection, actor_uuid=self.me, revision=1, date_from=self.day, date_to=self.day, selective=True, telemetry={'kind':'employee_day','employee':self.second})
        CampaignCollectionItem.objects.create(collection=batch,account=self.account,date_from=self.day,date_to=self.day,job=job)
        return batch,job

    def amounts(self):
        return converted(self.team,self.day,self.day,self.ctx['employees'],include_unassigned=True)[0]

    def test_only_target_changes_and_source_trace_remains_true(self):
        old=self.base(); before=self.amounts(); batch,job=self.target()
        reconcile_and_publish(batch,self.ctx)
        after=self.amounts()
        self.assertEqual(CampaignCoverage.objects.get().reset_id,old.pk)
        self.assertEqual(EmployeeCampaignCoverage.objects.get().reset_id,job.pk)
        self.assertEqual(Decimal(after[(self.second,str(self.day))]['ad_cost']),Decimal(20)*26250)
        for key,value in before.items():
            if key[0]!=self.second:self.assertEqual(after[key]['ad_cost'],value['ad_cost'])
        traces=converted(self.team,self.day,self.day,self.ctx['employees'])[3]
        self.assertEqual(traces[(self.second,str(self.day))][0]['snapshot'],str(job.pk))
        self.assertEqual(money_check(self.team,self.day,self.day,self.ctx)['difference'],'0.000000')
        reconcile_and_publish(batch,self.ctx)
        self.assertEqual(self.amounts(),after)

    def test_full_newer_snapshot_supersedes_overlay(self):
        self.base();batch,job=self.target();reconcile_and_publish(batch,self.ctx)
        batch.status='complete';batch.save()
        full=self.ready(spend='30');publish_ready(full,self.ctx,batch_source_revision='')
        self.assertEqual(Decimal(self.amounts()[(self.second,str(self.day))]['ad_cost']),Decimal(30)*26250)

    def test_new_campaign_and_zero_replace_not_add(self):
        self.base();batch,job=self.target('0')
        job.payload['catalog'].append({'id':'9','name':'LINHTX - new','status':'ACTIVE'})
        job.payload['spend'][f'9:{self.day}']='7';job.save()
        reconcile_and_publish(batch,self.ctx)
        self.assertEqual(Decimal(self.amounts()[(self.second,str(self.day))]['ad_cost']),Decimal(7)*26250)

    def test_corrupt_source_rolls_back_and_does_not_emit(self):
        self.base();before=self.amounts();events=ReportPublication.objects.count();batch,job=self.target()
        job.payload['spend'][f'999:{self.day}']='20';job.save()
        with self.assertRaises(ValueError):reconcile_and_publish(batch,self.ctx)
        self.assertEqual(self.amounts(),before)
        self.assertFalse(EmployeeCampaignCoverage.objects.exists())
        self.assertEqual(ReportPublication.objects.count(),events)

    def test_request_deduplicates_and_has_no_payload(self):
        self.base()
        with patch('crm_domain.employee_cpqc.dispatch'):
            one=self.request_refresh();two=self.request_refresh()
        self.assertEqual(one.status_code,202,one.data)
        self.assertEqual(one.data['uuid'],two.data['uuid'])
        self.assertEqual(CampaignCollection.objects.count(),1)
        self.assertNotIn('payload',str(one.data))
        self.assertEqual(CampaignCollectionItem.objects.get().date_from,self.day)

    def test_roles_outside_scope_and_invalid_session(self):
        for role in ['ads','accountant','staff']:
            self.ctx['role']=role;self.assertEqual(self.request_refresh().status_code,403)
        self.ctx['role']='leader'
        self.assertEqual(self.request_refresh(team=self.other_team).status_code,403)
        self.assertEqual(self.request_refresh(employee=str(uuid4())).status_code,403)
        for exc in [PermissionDenied('inactive'),AuthenticationFailed('locked')]:
            with patch('crm_domain.identity.fetch_context',side_effect=exc):
                self.assertIn(self.request_refresh().status_code,[401,403])

    def test_background_rechecks_permission_and_pause(self):
        from .employee_cpqc import publish_employee_collection
        self.base();batch,job=self.target()
        with patch('crm_domain.automation_context.automation_context',side_effect=ValueError('revoked')):
            publish_employee_collection(str(batch.pk))
        self.assertFalse(EmployeeCampaignCoverage.objects.exists())
        batch.refresh_from_db();self.assertEqual(batch.status,'blocked')
        batch.status='paused';batch.save()
        with patch('crm_domain.automation_context.automation_context',return_value=self.ctx):publish_employee_collection(str(batch.pk))
        self.assertFalse(EmployeeCampaignCoverage.objects.exists())

    def test_background_completes_with_fresh_context(self):
        from .employee_cpqc import publish_employee_collection
        self.base();batch,job=self.target()
        with patch('crm_domain.automation_context.automation_context',return_value=self.ctx):publish_employee_collection(str(batch.pk))
        batch.refresh_from_db();self.assertEqual(batch.status,'complete')

    def test_legacy_missing_mode_does_not_discover_unknown_accounts(self):
        from .models import CampaignAccount
        self.base();batch,job=self.target();reconcile_and_publish(batch,self.ctx)
        batch.status='complete';batch.created_at=timezone.now()-timedelta(minutes=2);batch.save()
        new=CampaignAccount.objects.create(connection=self.connection,account_id='act_999',name='New source',currency='USD',timezone='Asia/Ho_Chi_Minh')
        response=self.request_refresh(mode='missing')
        self.assertEqual(response.status_code,202,response.data)
        self.assertEqual(set(CampaignCollectionItem.objects.filter(collection_id=response.data['uuid']).values_list('account_id',flat=True)),{self.account.pk})
        self.assertEqual(response.data['expected'],1)
        self.assertFalse(response.data['reconciled'])

    def test_closed_month_and_conflicting_request_are_rejected(self):
        self.assertEqual(self.request_refresh(date='2020-01-01').status_code,400)
        self.base();one=self.request_refresh()
        self.assertEqual(one.status_code,202)
        waiting=self.request_refresh(employee=self.me)
        self.assertEqual(waiting.status_code,202)
        self.assertEqual(waiting.data['status'],'waiting')

    def paused_full(self, lease=False):
        job=self.ready(spend='12')
        batch=CampaignCollection.objects.create(connection=self.connection, actor_uuid=self.me, revision=1,
            date_from=self.day,date_to=self.day,status='paused',
            lease_until=timezone.now()+timedelta(minutes=1) if lease else None)
        CampaignCollectionItem.objects.create(collection=batch,account=self.account,date_from=self.day,date_to=self.day,job=job)
        return batch,job

    def test_paused_batch_allows_reload_preserves_checkpoint_and_deduplicates(self):
        self.base();paused,old=self.paused_full()
        original=old.payload.copy()
        one=self.request_refresh();two=self.request_refresh()
        self.assertEqual(one.status_code,202,one.data)
        self.assertEqual(one.data['uuid'],two.data['uuid'])
        old.refresh_from_db();paused.refresh_from_db()
        self.assertEqual(old.payload,original)
        self.assertEqual(old.status,'ready');self.assertEqual(paused.status,'paused')
        current=self.client.get('/api/v1/crm/campaigns/collections/',{'team':self.team,'from':str(self.day),'to':str(self.day)})
        self.assertEqual(current.data['collection']['uuid'],one.data['uuid'])
        response=self.client.post(f'/api/v1/crm/campaigns/collections/{paused.pk}/action/',{'action':'resume'},format='json')
        self.assertEqual(response.status_code,409)

    def test_target_waits_for_paused_worker_then_reads_despite_parked_ready_snapshot(self):
        from .campaign_collection import step
        base=self.base();base.fetched_at=timezone.now()-timedelta(hours=1);base.save(update_fields=['fetched_at']);paused,old=self.paused_full(lease=True)
        response=self.request_refresh();self.assertEqual(response.status_code,202,response.data)
        target=CampaignCollection.objects.get(pk=response.data['uuid'])
        with patch('crm_domain.automation_context.automation_context',return_value=self.ctx), patch('crm_domain.campaign_collection.collect_campaigns') as collect:
            step(target);collect.assert_not_called()
            paused.lease_until=None;paused.save()
            step(target);collect.assert_called_once()
        old.refresh_from_db();self.assertEqual(old.status,'held')
        self.assertIsNotNone(target.items.get().job_id)
        self.assertNotEqual(target.items.get().job_id,old.pk)

    def test_resuming_old_snapshot_does_not_replace_new_employee_money(self):
        self.base();paused,old=self.paused_full()
        old.status='held';old.save()
        target,new=self.target('20');reconcile_and_publish(target,self.ctx)
        target.status='complete';target.save()
        with patch('crm_domain.campaign_collection.dispatch'):
            response=self.client.post(f'/api/v1/crm/campaigns/collections/{paused.pk}/action/',{'action':'resume'},format='json')
        self.assertEqual(response.status_code,200,response.data)
        old.refresh_from_db();self.assertEqual(old.status,'ready')
        publish_ready(old,self.ctx,batch_source_revision='')
        self.assertEqual(Decimal(self.amounts()[(self.second,str(self.day))]['ad_cost']),Decimal(20)*26250)

    def test_shared_refresh_publishes_all_rows_without_employee_overlay(self):
        self.base(); batch,job=self.target('20')
        batch.telemetry.update(shared_scope=True,scope_accounts=[str(self.account.pk)])
        batch.save()
        reconcile_and_publish(batch,self.ctx)
        self.assertEqual(CampaignCoverage.objects.get().reset_id,job.pk)
        self.assertFalse(EmployeeCampaignCoverage.objects.exists())
        check=money_check(self.team,self.day,self.day,self.ctx)
        self.assertEqual(check['status'],'matched')
        self.assertEqual(Decimal(check['source']),Decimal(60)*26250)
        self.assertEqual(Decimal(check['unassigned']),Decimal(20)*26250)
        from .campaign_collection import info
        from .employee_cpqc import publish_employee_collection
        with patch('crm_domain.automation_context.automation_context',return_value=self.ctx):
            publish_employee_collection(str(batch.pk))
        batch.refresh_from_db()
        self.assertTrue(info(batch)['reconciled'])
        self.connection.revision+=1;self.connection.save()
        self.assertTrue(info(batch)['scope_changed'])
        self.assertFalse(info(batch)['reconciled'])

    def test_reuse_fresh_shared_snapshot_and_reject_stale_or_changed_revision(self):
        from .campaign_collection import step
        old=self.base()
        response=self.request_refresh()
        batch=CampaignCollection.objects.get(pk=response.data['uuid'])
        from .employee_cpqc import reusable_snapshot
        self.assertIsNone(reusable_snapshot(batch,self.account,self.day))
        old.fetched_at=timezone.now();old.save(update_fields=['fetched_at'])
        with patch('crm_domain.automation_context.automation_context',return_value=self.ctx), patch('crm_domain.campaign_collection.collect_campaigns') as collect:
            self.assertTrue(step(batch));collect.assert_not_called()
        self.assertEqual(batch.items.get().job_id,old.pk)
        self.assertTrue(batch.items.get().evidence['reused'])
        from .employee_cpqc import reusable_snapshot
        old.fetched_at=timezone.now()-timedelta(minutes=31);old.save()
        self.assertIsNone(reusable_snapshot(batch,self.account,self.day))
        old.fetched_at=timezone.now();old.source_revision='changed';old.save()
        self.assertIsNone(reusable_snapshot(batch,self.account,self.day))

    def test_known_mode_excludes_new_account_and_reports_known_scope(self):
        from .models import CampaignAccount
        self.base()
        new=CampaignAccount.objects.create(connection=self.connection,account_id='act_1',name='New',currency='USD',timezone='Asia/Shanghai')
        with patch('crm_domain.employee_cpqc.dispatch'):
            response=self.request_refresh(mode='known')
        self.assertEqual(response.data['expected'],1)
        items=CampaignCollectionItem.objects.filter(collection_id=response.data['uuid'])
        self.assertEqual(items.get(account=self.account).priority,0)
        self.assertFalse(items.filter(account=new).exists())
        self.assertEqual(response.data['remaining'],1)
        self.assertTrue(response.data['known_only'])
        self.assertFalse(response.data['reconciled'])

    def test_waiting_request_promotes_and_paused_waiting_stays_paused(self):
        from .campaign_collection import dispatch_collections
        self.base()
        first=self.request_refresh()
        second=self.request_refresh(employee=self.me)
        self.assertEqual(second.data['status'],'waiting')
        with patch('crm_domain.campaign_collection.dispatch'), patch('crm_domain.employee_cpqc.publish_employee_collection.delay'):
            dispatch_collections()
            row=CampaignCollection.objects.get(pk=second.data['uuid'])
            self.assertEqual(row.status,'waiting')
            CampaignCollection.objects.filter(pk=first.data['uuid']).update(status='complete')
            dispatch_collections()
            row.refresh_from_db();self.assertEqual(row.status,'collecting')
        response=self.client.post(f'/api/v1/crm/campaigns/collections/{row.pk}/action/',{'action':'pause'},format='json')
        self.assertEqual(response.status_code,200)
        with patch('crm_domain.campaign_collection.dispatch'), patch('crm_domain.employee_cpqc.publish_employee_collection.delay'):
            dispatch_collections()
        row.refresh_from_db();self.assertEqual(row.status,'paused')

    def test_no_known_source_never_falls_back_to_all_accounts(self):
        with patch('crm_domain.employee_cpqc.dispatch') as dispatch:
            response = self.request_refresh()
        self.assertEqual(response.status_code,409)
        self.assertEqual(response.data['code'],'no_known_sources')
        dispatch.assert_not_called()
        self.assertFalse(CampaignCollection.objects.exists())

    def test_legacy_run_is_retired_without_losing_published_money(self):
        self.base(); before=self.amounts(); legacy,job=self.target()
        legacy.telemetry.update(shared_scope=True);legacy.save()
        payload=job.payload.copy()
        response=self.request_refresh()
        self.assertEqual(response.status_code,202,response.data)
        legacy.refresh_from_db();job.refresh_from_db()
        self.assertEqual(legacy.status,'cancelled')
        self.assertEqual(job.status,'failed')
        self.assertEqual(job.payload,payload)
        self.assertEqual(self.amounts(),before)
        self.assertNotEqual(response.data['uuid'],str(legacy.pk))

    def test_reload_publishes_only_target_and_retains_other_sources_on_failure(self):
        from .models import CampaignAccount, CampaignReset
        from .employee_cpqc import publish_employee_collection
        self.base(); original=self.amounts()
        other=CampaignAccount.objects.create(connection=self.connection,account_id='act_999',name='Other',currency='USD',timezone='Asia/Shanghai')
        prior=self.ready(names=['LINHTX - other'],spend='3');prior.account=other;prior.save()
        publish_ready(prior,self.ctx,batch_source_revision='')
        before=self.amounts()
        response=self.request_refresh();batch=CampaignCollection.objects.get(pk=response.data['uuid'])
        self.assertEqual(batch.items.count(),2)
        new=self.ready(spend='20')
        batch.items.filter(account=self.account).update(job=new)
        failed=CampaignReset.objects.create(account=other,status='failed',revision=1,actor_uuid=self.me,date_from=self.day,date_to=self.day,currency='USD',timezone=other.timezone,error_code='timeout')
        batch.items.filter(account=other).update(job=failed)
        with patch('crm_domain.automation_context.automation_context',return_value=self.ctx):
            publish_employee_collection(str(batch.pk))
        self.assertEqual(CampaignCoverage.objects.get(account=other).reset_id,prior.pk)
        self.assertEqual(Decimal(self.amounts()[(self.me,str(self.day))]['ad_cost']),Decimal(original[(self.me,str(self.day))]['ad_cost']))
        self.assertEqual(CampaignDay.objects.filter(reset=new,employee_uuid=self.second).get().spend,Decimal('20'))
        self.assertNotEqual(self.amounts(),before)
        from .campaign_collection import info
        batch.refresh_from_db();self.assertEqual(info(batch)['checked'],1)
        self.assertFalse(info(batch)['reconciled'])

    def test_background_discovery_adds_source_to_next_reload(self):
        from .models import CampaignAccount
        self.base()
        new=CampaignAccount.objects.create(connection=self.connection,account_id='act_999',name='Discovered',currency='USD',timezone='Asia/Shanghai')
        discovered=self.ready(names=['LINHTX - new source']);discovered.account=new;discovered.save()
        publish_ready(discovered,self.ctx,batch_source_revision='')
        response=self.request_refresh()
        self.assertEqual(response.data['expected'],2)
        new.available=False;new.save()
        from .employee_cpqc import known_account_ids
        from .campaigns import accounts_in_scope
        self.assertEqual(accounts_in_scope(self.ctx,self.team).filter(pk__in=known_account_ids(self.team,self.second)).count(),1)

    def test_background_yields_and_resumes_with_its_checkpoint(self):
        from .campaign_collection import dispatch_collections
        self.base();background,job=self.paused_full()
        background.status='collecting';background.save()
        original=job.payload.copy()
        response=self.request_refresh()
        self.assertEqual(response.data['status'],'collecting')
        background.refresh_from_db();self.assertEqual(background.status,'paused')
        self.assertTrue(background.telemetry['resume_after_employee_reload'])
        CampaignCollection.objects.filter(pk=response.data['uuid']).update(status='complete')
        with patch('crm_domain.campaign_collection.dispatch'), patch('crm_domain.employee_cpqc.publish_employee_collection.delay'):
            dispatch_collections()
        background.refresh_from_db();job.refresh_from_db()
        self.assertEqual(background.status,'collecting')
        self.assertEqual(job.payload,original)


    def test_blocked_background_does_not_block_known_reload_or_lose_error(self):
        from .campaign_collection import dispatch_collections
        self.base(); background, job = self.paused_full()
        background.status = 'blocked'; background.error_code = 'permission'; background.save()
        response = self.request_refresh()
        self.assertEqual(response.data['status'], 'collecting')
        background.refresh_from_db()
        self.assertEqual(background.status, 'paused')
        CampaignCollection.objects.filter(pk=response.data['uuid']).update(status='complete')
        with patch('crm_domain.campaign_collection.dispatch'), patch('crm_domain.employee_cpqc.publish_employee_collection.delay'):
            dispatch_collections()
        background.refresh_from_db()
        self.assertEqual(background.status, 'blocked')
        self.assertEqual(background.error_code, 'permission')

    def test_retire_legacy_command_is_dry_run_and_idempotent(self):
        from django.core.management import call_command
        from io import StringIO
        old = self.base()
        before = self.amounts()
        legacy, job = self.target()
        output = StringIO()
        call_command('retire_legacy_employee_refreshes', stdout=output)
        legacy.refresh_from_db()
        self.assertEqual(legacy.status, 'collecting')
        call_command('retire_legacy_employee_refreshes', apply=True, stdout=output)
        legacy.refresh_from_db(); job.refresh_from_db()
        self.assertEqual(legacy.status, 'cancelled')
        self.assertEqual(job.status, 'failed')
        self.assertTrue(job.payload)
        call_command('retire_legacy_employee_refreshes', apply=True, stdout=output)
        self.assertTrue(output.getvalue().endswith('Retired: 0\n'))
        self.assertEqual(self.amounts(), before)
        self.assertEqual(CampaignCoverage.objects.get().reset_id, old.pk)


    @override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default':{'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
    def test_aggregate_cache_reuses_only_same_publication(self):
        self.base()
        args = (self.team,self.day,self.day,self.ctx['employees'])
        before = converted(*args, include_traces=False)
        with patch('crm_domain.employee_cpqc.scoped_rows', side_effect=AssertionError('cached')):
            self.assertEqual(converted(*args, include_traces=False), before)
        batch, job = self.target('22.089')
        reconcile_and_publish(batch,self.ctx)
        after = converted(*args, include_traces=False)
        self.assertNotEqual(before[2], after[2])
        self.assertEqual(Decimal(after[0][(self.second,str(self.day))]['ad_cost']), Decimal('22.089')*26250)
        with patch('django.core.cache.cache.get', side_effect=ConnectionError):
            self.assertEqual(converted(*args, include_traces=False), after)

    def test_ledger_default_period_includes_newer_overlay_day(self):
        if self.day.day == 1:
            self.skipTest('Needs a previous day in the same month')
        old = self.base()
        previous = self.day - timedelta(days=1)
        CampaignCoverage.objects.filter(reset=old).update(date=previous)
        CampaignDay.objects.filter(reset=old).update(date=previous)
        batch, job = self.target('20')
        reconcile_and_publish(batch,self.ctx)
        response = self.client.get('/api/v1/crm/campaigns/cost-details/', {'team':self.team,'employee':self.second})
        self.assertEqual(response.status_code,200,response.data)
        self.assertEqual(response.data['to'], str(self.day))
        self.assertIn(str(job.pk), {v for row in response.data['results'] for v in row['snapshots']})

    @override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default':{'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
    def test_statistics_cache_invalidates_on_employee_publication(self):
        self.base()
        query={'team':self.team,'from':str(self.day),'to':str(self.day),'report_source':'facebook_sheet'}
        before=self.client.get('/api/v1/crm/reports/', query)
        self.assertEqual(before.status_code,200,before.data)
        batch,job=self.target('20')
        reconcile_and_publish(batch,self.ctx)
        after=self.client.get('/api/v1/crm/reports/', query)
        self.assertEqual(after.status_code,200,after.data)
        self.assertEqual(Decimal(after.data['metrics']['ad_cost'])-Decimal(before.data['metrics']['ad_cost']), Decimal('262500'))
        self.assertNotEqual(before.data['source_signature'],after.data['source_signature'])

    @override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default':{'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
    def test_compressed_trace_cache_preserves_decimal_and_invalidates(self):
        from django.core.cache import cache
        cache.clear()
        self.base()
        args=(self.team,self.day,self.day,self.ctx['employees'])
        before=converted(*args)
        self.assertTrue(before[3])
        with patch('crm_domain.employee_cpqc.scoped_rows',side_effect=AssertionError('cache missed')):
            self.assertEqual(converted(*args),before)
        batch,job=self.target('22.089')
        reconcile_and_publish(batch,self.ctx)
        after=converted(*args)
        self.assertNotEqual(before[2],after[2])
        self.assertEqual(Decimal(after[0][(self.second,str(self.day))]['ad_cost']),Decimal('22.089')*Decimal('26250'))
        with patch('django.core.cache.cache.get',return_value=b'invalid-compressed-cache'):
            self.assertEqual(converted(*args),after)

    def test_optimized_rows_equal_reference_selection(self):
        from .employee_cpqc import overlays, scoped_rows
        self.base()
        batch, job = self.target('22.089')
        reconcile_and_publish(batch, self.ctx)
        covers = list(CampaignCoverage.objects.select_related('reset'))
        extra = overlays([self.account], self.day, self.day, covers)
        base = {(c.account_id, c.date):c for c in covers}
        overlay = {(c.account_id, c.date, str(c.employee_uuid)):c for c in extra}
        expected = []
        for row in CampaignDay.objects.filter(reset_id__in={c.reset_id for c in covers+extra}).select_related('reset'):
            selected = overlay.get((row.reset.account_id,row.date,str(row.employee_uuid))) or base.get((row.reset.account_id,row.date))
            if selected and selected.reset_id == row.reset_id:
                expected.append(row)
        fields = ('reset_id','campaign_id','date','employee_uuid','spend','website_leads','basis')
        project = lambda rows: sorted((tuple(str(getattr(r,f)) for f in fields) for r in rows))
        self.assertEqual(project(scoped_rows(covers,extra,self.day,self.day)),project(expected))
        self.assertEqual(project(scoped_rows(covers,extra,self.day,self.day,nonzero=True)),project(r for r in expected if r.spend))

    @override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default':{'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
    def test_cost_ledger_uses_same_overlay_and_rejects_old_signature(self):
        self.base()
        url = '/api/v1/crm/campaigns/cost-details/'
        params = {'team':self.team, 'from':str(self.day), 'to':str(self.day), 'employee':self.second}
        before = self.client.get(url, params)
        self.assertEqual(before.status_code, 200, before.data)
        batch, job = self.target('22.089')
        reconcile_and_publish(batch, self.ctx)
        after = self.client.get(url, params)
        self.assertEqual(after.status_code, 200, after.data)
        expected = Decimal(self.amounts()[(self.second,str(self.day))]['ad_cost'])
        self.assertEqual(Decimal(after.data['totals']['cpqc']), expected)
        self.assertEqual(Decimal(after.data['totals']['spend']['USD']), Decimal('22.089'))
        self.assertNotEqual(before.data['source_signature'], after.data['source_signature'])
        self.assertEqual(self.client.get(url, {**params, 'row':before.data['results'][0]['key'],
            'signature':before.data['source_signature']}).status_code, 409)
        row = after.data['results'][0]
        detail = self.client.get(url, {**params, 'row':row['key'], 'signature':after.data['source_signature']})
        self.assertEqual({r['snapshot'] for r in detail.data['results']}, {str(job.pk)})


from django.test import TransactionTestCase
from django.db import connection, close_old_connections
from rest_framework.test import APIClient
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest import skipUnless


class EmployeeRefreshConcurrencyTests(TransactionTestCase):
    setUp=CampaignTests.setUp
    job=CampaignTests.job
    ready=CampaignTests.ready
    base=EmployeeCpqcTests.base

    @skipUnless(connection.vendor=='postgresql','Row-lock concurrency needs PostgreSQL')
    def test_simultaneous_requests_create_one_collection(self):
        self.base();barrier=Barrier(2)
        def send():
            close_old_connections()
            try:
                barrier.wait(timeout=10)
                response=APIClient().post('/api/v1/crm/cpqc/refresh/',{'team':self.team,'employee':self.second,'date':str(self.day)},format='json')
                return response.status_code,response.data
            finally:close_old_connections()
        with patch('crm_domain.employee_cpqc.dispatch'),ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(lambda _:send(),range(2)))
        self.assertEqual([r[0] for r in results],[202,202],results)
        self.assertEqual(results[0][1]['uuid'],results[1][1]['uuid'])
        self.assertEqual(CampaignCollection.objects.count(),1)
