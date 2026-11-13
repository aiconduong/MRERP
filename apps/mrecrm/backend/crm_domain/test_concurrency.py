from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from pathlib import Path
import tempfile
from django.db import connection, connections
from django.test import TransactionTestCase, override_settings
from django.core.files.uploadedfile import SimpleUploadedFile
from .models import Order, Settlement, Audit, WriteLock
from .services import preview, commit, confirm, Conflict
from .tests import context, order_row, settlement_row
from .workbooks import workbook, COLUMNS


class PostgreSQLConcurrencyTests(TransactionTestCase):
    def setUp(self):
        if connection.vendor != 'postgresql':
            self.skipTest('Requires PostgreSQL row locks')
        self.tmp = tempfile.TemporaryDirectory()
        self.settings_override = override_settings(MEDIA_ROOT=Path(self.tmp.name))
        self.settings_override.enable()
        self.addCleanup(self.tmp.cleanup)
        self.addCleanup(self.settings_override.disable)
        self.ctx = context()
        WriteLock.objects.get_or_create(pk=1)

    def batch(self, kind, rows):
        return preview(SimpleUploadedFile('concurrency.xlsx', workbook(COLUMNS[kind], rows)), kind, self.ctx)[0]

    def race(self, calls):
        barrier = Barrier(len(calls))
        def run(fn):
            connections.close_all()
            try:
                barrier.wait(timeout=10)
                fn()
                return 'ok'
            except Conflict:
                return 'conflict'
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=len(calls)) as executor:
            return list(executor.map(run, calls))

    def test_two_new_previews_cannot_create_same_order_twice(self):
        a = self.batch('orders', [order_row()]); b = self.batch('orders', [order_row(quantity='3')])
        results = self.race([lambda: commit(a.pk, 1, self.ctx), lambda: commit(b.pk, 1, self.ctx)])
        self.assertCountEqual(results, ['ok', 'conflict'])
        self.assertEqual(Order.objects.count(), 1)
        self.assertEqual(Audit.objects.count(), 1)

    def test_same_batch_retry_commits_once(self):
        batch = self.batch('orders', [order_row()])
        results = self.race([lambda: commit(batch.pk, 1, self.ctx), lambda: commit(batch.pk, 1, self.ctx)])
        self.assertEqual(results, ['ok', 'ok'])
        self.assertEqual(Order.objects.get().lines.count(), 1)
        self.assertEqual(Audit.objects.count(), 1)

    def test_cod_confirmation_race_keeps_one_confirmation(self):
        batch = self.batch('orders', [order_row()]); commit(batch.pk, 1, self.ctx)
        batch = self.batch('settlements', [settlement_row()]); commit(batch.pk, 1, self.ctx)
        item, order = Settlement.objects.get(), Order.objects.get()
        results = self.race([lambda: confirm(item, 1, order.pk, self.ctx), lambda: confirm(item, 1, order.pk, self.ctx)])
        self.assertCountEqual(results, ['ok', 'conflict'])
        self.assertEqual(Audit.objects.filter(action='settlement.confirm').count(), 1)
        item.refresh_from_db()
        self.assertEqual(item.version, 2)

    def test_two_targets_same_version_cannot_overwrite(self):
        from decimal import Decimal
        from django.utils import timezone
        from .performance import save_target
        from .models import PerformanceSummary
        base = {"team_uuid": self.ctx["team_uuid"], "employee_uuid": self.ctx["employee_uuid"], "month": timezone.localdate().strftime("%Y-%m"), "version": 0, "reason": ""}
        obj = save_target(self.ctx, {**base, "target": Decimal("100000")})
        results = self.race([lambda: save_target(self.ctx, {**base, "version": obj.version, "target": Decimal("200000"), "reason": "Kế hoạch A"}), lambda: save_target(self.ctx, {**base, "version": obj.version, "target": Decimal("300000"), "reason": "Kế hoạch B"})])
        self.assertCountEqual(results, ['ok', 'conflict'])
        self.assertEqual(PerformanceSummary.objects.get().version, 2)

    def test_target_and_performance_import_share_version(self):
        from decimal import Decimal
        from django.utils import timezone
        from .performance import save_target
        from .models import PerformanceSummary
        from .test_performance import performance_row
        base = {"team_uuid": self.ctx["team_uuid"], "employee_uuid": self.ctx["employee_uuid"], "month": timezone.localdate().strftime("%Y-%m"), "version": 0, "reason": ""}
        obj = save_target(self.ctx, {**base, "target": Decimal("100000")})
        batch = self.batch('performance', [performance_row()])
        results = self.race([lambda: save_target(self.ctx, {**base, "version": obj.version, "target": Decimal("200000"), "reason": "Kế hoạch mới"}), lambda: commit(batch.pk, 1, self.ctx)])
        self.assertCountEqual(results, ['ok', 'conflict'])
        self.assertEqual(PerformanceSummary.objects.get().version, 2)

    def test_sheet_publish_race_and_concurrent_readers(self):
        from .sheet_metrics import preview_sheet, commit_sheet, report_sheet
        from .models import SheetDay
        payload = {"kind": "sheet_metrics", "team_uuid": self.ctx["team_uuid"], "from": "2026-10-01", "to": "2026-10-31", "orders_tsv": "Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t100", "costs_tsv": "", "costs_empty": True}
        a = preview_sheet(payload, self.ctx); b = preview_sheet(payload, self.ctx)
        def read():
            for _ in range(10):
                r = report_sheet({"from": payload["from"], "to": payload["to"], "team": payload["team_uuid"]}, self.ctx)
                assert r["metrics"]["count"] in (None, 1)
                if r["coverage"]["complete"]:
                    assert len(r["groups"]["date"]) == 31
                    assert r["metrics"]["count"] == 1
        results = self.race([lambda: commit_sheet(a["uuid"], {"version": 1, "complete": True}, self.ctx), lambda: commit_sheet(b["uuid"], {"version": 1, "complete": True}, self.ctx)] + [read] * 8)
        self.assertEqual(results.count("conflict"), 1)
        self.assertEqual(SheetDay.objects.count(), 31)
