from concurrent.futures import ThreadPoolExecutor
from threading import Event
from time import monotonic
from django.db import connection, connections, transaction, DatabaseError
from django.test import TransactionTestCase
from .models import WriteLock, CampaignConnection
from .report_snapshot import report_snapshot
from .test_cpqc import CpqcTests


class SnapshotConcurrencyTests(TransactionTestCase):
    def setUp(self):
        WriteLock.objects.get_or_create(pk=1)
        CpqcTests.setUp(self)
    snapshot = CpqcTests.snapshot
    sheet = CpqcTests.sheet
    preview = CpqcTests.preview
    commit = CpqcTests.commit
    publish = CpqcTests.publish
    report = CpqcTests.report

    def require_postgres(self):
        if connection.vendor != 'postgresql':
            self.skipTest('Requires PostgreSQL MVCC')

    def test_report_returns_previous_committed_data_while_publisher_holds_lock(self):
        self.require_postgres(); self.publish()
        locked, release = Event(), Event()
        def writer():
            connections.close_all()
            try:
                with transaction.atomic():
                    WriteLock.objects.select_for_update().get(pk=1)
                    # Uncommitted source updates must not leak to report readers.
                    self.snapshot(spend='999')
                    locked.set(); release.wait(5)
                    transaction.set_rollback(True)
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(writer)
            try:
                self.assertTrue(locked.wait(5))
                started=monotonic(); response=self.report()
                self.assertLess(monotonic()-started,1.5)
                self.assertEqual(response.status_code,200)
                self.assertEqual(float(response.data['metrics']['ad_cost']),2160900)
            finally:
                release.set();future.result(timeout=5)

    def test_snapshot_stays_consistent_when_writer_commits_between_queries(self):
        self.require_postgres()
        pk=self.connection.pk
        def writer():
            connections.close_all()
            try:
                CampaignConnection.objects.filter(pk=pk).update(revision=2)
            finally:
                connections.close_all()
        with report_snapshot():
            self.assertEqual(CampaignConnection.objects.get(pk=pk).revision,1)
            with ThreadPoolExecutor(max_workers=1) as pool:
                pool.submit(writer).result(timeout=5)
            with report_snapshot():
                self.assertEqual(CampaignConnection.objects.get(pk=pk).revision,1)
        self.assertEqual(CampaignConnection.objects.get(pk=pk).revision,2)

    def test_read_context_rejects_writes(self):
        self.require_postgres()
        with self.assertRaises(DatabaseError), report_snapshot():
            CampaignConnection.objects.filter(pk=self.connection.pk).update(revision=2)


    def test_schedule_does_not_occupy_worker_waiting_for_another_publisher(self):
        self.require_postgres()
        from .campaign_schedule import run_schedule
        from .models import CampaignSchedule
        from datetime import timedelta
        from django.utils import timezone
        CampaignSchedule.objects.create(connection=self.connection, actor_uuid=self.me,
            enabled=True, next_run_at=timezone.now()+timedelta(days=1))
        locked, release = Event(), Event()
        def writer():
            connections.close_all()
            try:
                with transaction.atomic():
                    WriteLock.objects.select_for_update().get(pk=1)
                    locked.set(); release.wait(5)
            finally: connections.close_all()
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(writer)
            try:
                self.assertTrue(locked.wait(5))
                started=monotonic(); run_schedule(self.connection.pk)
                self.assertLess(monotonic()-started,1.0)
            finally:
                release.set();future.result(timeout=5)

    def test_schedule_removed_before_delivery_is_a_noop(self):
        from .campaign_schedule import run_schedule
        from .models import CampaignSchedule
        self.assertFalse(CampaignSchedule.objects.filter(pk=self.connection.pk).exists())
        run_schedule(self.connection.pk)
        self.assertFalse(CampaignSchedule.objects.filter(pk=self.connection.pk).exists())
