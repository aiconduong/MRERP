import copy
from datetime import date
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.test import APIClient
from .models import Audit, PerformanceSummary, WriteLock
from .services import Conflict, preview, commit
from .performance import save_target
from .tests import context, order_row, cost_row
from .workbooks import workbook, COLUMNS


def performance_row(**changes):
    return {"month": timezone.localdate().strftime("%Y-%m"), "team_code": "T01", "employee_code": "NV001",
            "personal_sales": "1000000", "clearance_target": "100000", "clearance_sales": "125000",
            "clearance_profit": "-5000", "clearance_cost": "25000", **changes}


class PerformanceTests(TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.override = override_settings(MEDIA_ROOT=Path(self.tmp.name))
        self.override.enable()
        self.addCleanup(self.override.disable); self.addCleanup(self.tmp.cleanup)
        self.ctx = context()
        self.person = self.ctx["employee_uuid"]
        self.peer = str(uuid4())
        self.ctx["employees"].append({"uuid": self.peer, "code": "NV002", "name": "Trần Quốc Bảo", "job_title": "Nhân sự chạy Ads", "team_uuid": self.ctx["team_uuid"]})
        self.ctx["performance_employees"] = copy.deepcopy(self.ctx["employees"])
        WriteLock.objects.get_or_create(pk=1)
        self.client = APIClient()
        p = patch("crm_domain.identity.fetch_context", side_effect=lambda request: self.ctx)
        p.start(); self.addCleanup(p.stop)

    def upload(self, rows, kind="performance"):
        return preview(SimpleUploadedFile("mau.xlsx", workbook(COLUMNS[kind], rows)), kind, self.ctx)[0]

    def ingest(self, rows, kind="performance", reason=""):
        b = self.upload(rows, kind)
        return commit(b.pk, b.version, self.ctx, reason)

    def report(self, **params):
        return self.client.get("/api/v1/crm/performance/", {"team": self.ctx["team_uuid"], "month": timezone.localdate().strftime("%Y-%m"), **params})

    def target(self, **changes):
        return {"team_uuid": self.ctx["team_uuid"], "employee_uuid": self.person, "month": timezone.localdate().strftime("%Y-%m"), "target": Decimal("100000"), "version": 0, "reason": "", **changes}

    def test_preview_not_published_and_confirmed_source_kept_separate(self):
        b = self.upload([performance_row()])
        self.assertFalse(PerformanceSummary.objects.exists())
        self.assertTrue(all(r["personal_sales"] is None for r in self.report().data["results"]))
        commit(b.pk, b.version, self.ctx)
        rows = self.report().data["results"]
        own = next(r for r in rows if r["employee_uuid"] == self.person)
        self.assertEqual(own["completion"], Decimal("125.00"))
        self.assertEqual(own["clearance_profit"], Decimal("-5000.00"))
        self.assertEqual(own["computed"]["value"], Decimal(0))
        self.assertEqual(own["rank"], 1)
        details = self.client.get(f"/api/v1/crm/performance/{own['uuid']}/").data
        self.assertTrue(details["confirmed_at"])
        self.assertEqual(details["source_filename"], "mau.xlsx")
        self.assertEqual(len(details["history"]), 1)

    def test_dense_ties_missing_values_and_zero_targets(self):
        self.ingest([performance_row(), performance_row(employee_code="NV002", clearance_target="0", clearance_sales="", clearance_profit="0")])
        rows = self.report().data["results"]
        self.assertEqual([r["rank"] for r in rows], [1, 1])
        rows = self.report(metric="completion").data["results"]
        self.assertEqual([r["rank"] for r in rows], [1, None])
        self.assertIsNone(rows[1]["completion"])
        self.ingest([performance_row(employee_code="NV002", personal_sales="900000", clearance_target="0", clearance_sales="", clearance_profit="0")])
        self.assertEqual([r["rank"] for r in self.report().data["results"]], [1, 2])

    def test_ads_peer_aggregate_without_raw_record_or_file_access(self):
        batch = self.ingest([performance_row(employee_code="NV002")])
        today = timezone.localdate().replace(day=1).isoformat()
        self.ingest([order_row(date=today, employee_code="NV002"), order_row("SHARED", date=today, employee_code="")], "orders")
        self.ingest([cost_row(date=today, employee_code="NV002"), cost_row(code="SHARED", date=today, employee_code="", amount="0")], "costs")
        self.ctx["role"] = "ads"; self.ctx["employees"] = self.ctx["employees"][:1]
        r = self.report(); self.assertEqual(r.status_code, 200)
        peer = next(x for x in r.data["results"] if x["employee_uuid"] == self.peer)
        self.assertEqual(peer["computed"]["count"], 1)
        self.assertEqual(r.data["unassigned"]["ad_cost"], Decimal(0))
        self.assertEqual(r.data["computed_totals"]["count"], 2)
        detail = self.client.get(f"/api/v1/crm/performance/{peer['uuid']}/")
        self.assertEqual(detail.status_code, 200)
        for field in ("customer_phone", "customer_address", "storage_key", "source_batch_uuid", "source_filename"):
            self.assertNotIn(field, str(detail.data))
        for kind in ("orders", "costs"):
            self.assertEqual(self.client.get(f"/api/v1/crm/{kind}/").data["count"], 0)
            self.assertEqual(self.client.get(f"/api/v1/crm/exports/{kind}/").status_code, 200)
        self.assertEqual(self.client.get(f"/api/v1/crm/imports/{batch.pk}/source/").status_code, 403)
        self.assertEqual(self.client.get("/api/v1/crm/exports/performance/").status_code, 404)
        self.assertEqual(self.report(team=self.ctx["teams"][1]["uuid"]).status_code, 403)

    def test_roles_and_current_scope(self):
        self.ingest([performance_row()])
        self.ctx["role"] = "accountant"
        self.assertEqual(self.report().status_code, 200)
        self.assertEqual(self.client.post("/api/v1/crm/targets/", self.target(), format="json").status_code, 403)
        self.assertEqual(self.client.get("/api/v1/crm/templates/performance/").status_code, 403)
        self.ctx["role"] = "leader"; self.ctx["teams"] = self.ctx["teams"][:1]
        self.assertEqual(self.report().status_code, 200)
        self.assertEqual(self.report(team=str(uuid4())).status_code, 403)
        row = PerformanceSummary.objects.get()
        self.ctx["teams"] = []
        self.assertEqual(self.client.get(f"/api/v1/crm/performance/{row.pk}/").status_code, 404)

    def test_target_reason_version_and_past_policy(self):
        self.ctx["role"] = "leader"
        obj = save_target(self.ctx, self.target())
        with self.assertRaises(Conflict): save_target(self.ctx, self.target(target=Decimal("200000")))
        with self.assertRaises(ValidationError): save_target(self.ctx, self.target(version=obj.version, target=Decimal("200000")))
        obj = save_target(self.ctx, self.target(version=obj.version, target=Decimal("200000"), reason="Điều chỉnh kế hoạch"))
        self.assertEqual(obj.version, 2)
        old_month = date(2020, 1, 1).strftime("%Y-%m")
        with self.assertRaises(PermissionDenied): save_target(self.ctx, self.target(month=old_month))
        self.ctx["role"] = "ceo"
        self.assertEqual(save_target(self.ctx, self.target(month=old_month)).clearance_target, Decimal("100000"))
        self.assertEqual(Audit.objects.filter(action="performance.target").count(), 3)

    def test_import_retry_and_stale_target_roll_back(self):
        obj = save_target(self.ctx, self.target())
        b = self.upload([performance_row(), performance_row(employee_code="NV002")])
        save_target(self.ctx, self.target(version=obj.version, target=Decimal("200000"), reason="Đổi mục tiêu"))
        with self.assertRaises(Conflict): commit(b.pk, b.version, self.ctx, "Cập nhật file")
        self.assertFalse(PerformanceSummary.objects.filter(employee_uuid=self.peer).exists())
        done = self.ingest([performance_row(clearance_target="200000")])
        commit(done.pk, 1, self.ctx)
        same = self.ingest([performance_row(clearance_target="200000")])
        self.assertEqual(same.result["unchanged"], 1)
        self.assertEqual(PerformanceSummary.objects.count(), 1)

    def test_invalid_workbook_is_all_or_nothing(self):
        for changes in ({"month": "2026-13"}, {"employee_code": "Nguyễn Minh Anh"}, {"team_code": "T02"}, {"personal_sales": "-1"}, {"clearance_cost": "=1+1"}):
            b = self.upload([performance_row(employee_code="NV002"), performance_row(**changes)])
            self.assertTrue(b.errors)
            with self.assertRaises(ValidationError): commit(b.pk, 1, self.ctx)
        self.assertFalse(PerformanceSummary.objects.exists())
        self.assertTrue(self.upload([performance_row(), performance_row()]).errors)

    def test_formula_rejected_and_decimal_json_exact(self):
        raw = workbook(COLUMNS["performance"], [performance_row()])
        book = load_workbook(BytesIO(raw)); book.active["D2"] = "=1+1"; out = BytesIO(); book.save(out); book.close()
        b = preview(SimpleUploadedFile("formula.xlsx", out.getvalue()), "performance", self.ctx)[0]
        self.assertTrue(b.errors)
        self.ingest([performance_row(personal_sales="9999999999999999.99")])
        row = next(r for r in self.report().json()["results"] if r["employee_uuid"] == self.person)
        self.assertEqual(row["personal_sales"], "9999999999999999.99")

    def test_report_group_sum_and_multiline_deduplication(self):
        rows = [order_row(), order_row(line_code="L2", quantity="1", unit_price="25000"), order_row("PEER", employee_code="NV002"), order_row("SHARED", employee_code="")]
        self.ingest(rows, "orders")
        self.ingest([cost_row(), cost_row(code="SHARED", employee_code="", amount="0")], "costs")
        data = self.client.get("/api/v1/crm/reports/?search=Sản").data
        groups = data["groups"]["employee_uuid"]
        self.assertEqual(sum(r["count"] for r in groups), 2)  # Unassigned remains only in Team total.
        self.assertEqual(sum(r["value"] for r in groups), data["metrics"]["value"] - Decimal("90000"))  # ADR-0075: 90% shown
        self.assertEqual(sum(r["ad_cost"] or Decimal(0) for r in groups), data["metrics"]["ad_cost"])
        self.assertEqual(data["metrics"]["count"], 3)

    def test_missing_spend_zero_target_and_invalid_filters(self):
        self.ingest([performance_row(clearance_target="", clearance_sales="0", personal_sales="0")])
        own = next(r for r in self.report().data["results"] if r["employee_uuid"] == self.person)
        self.assertEqual(own["rank"], 1); self.assertIsNone(own["completion"])
        self.assertIsNone(own["computed"]["ad_cost"])
        for params in ({"team": "bad"}, {"month": "2026-13"}, {"metric": "clearance_cost"}): self.assertEqual(self.report(**params).status_code, 400)
        self.assertEqual(self.client.get("/api/v1/crm/performance/").status_code, 400)

    def test_employee_move_revalidates_preview(self):
        b = self.upload([performance_row()])
        self.ctx["employees"][0]["team_uuid"] = self.ctx["teams"][1]["uuid"]
        with self.assertRaises(Conflict): commit(b.pk, 1, self.ctx)

    def test_import_target_reason_and_past_changes(self):
        self.ingest([performance_row()])
        b = self.upload([performance_row(clearance_target="200000")])
        with self.assertRaises(ValidationError): commit(b.pk, 1, self.ctx)
        self.assertEqual(PerformanceSummary.objects.get().clearance_target, Decimal("100000"))
        self.ctx["role"] = "leader"
        b = self.upload([performance_row(month="2020-01")])
        self.assertTrue(b.errors)

    def test_account_bridge_errors_fail_closed(self):
        from crm_domain.identity import IdentityUnavailable
        from rest_framework.exceptions import AuthenticationFailed
        for exc in (AuthenticationFailed(), IdentityUnavailable()):
            with patch("crm_domain.identity.fetch_context", side_effect=exc):
                self.assertIn(self.report().status_code, (403, 503))

    def test_source_retention_preserves_summary_and_history(self):
        b = self.ingest([performance_row()])
        from .tasks import purge_sources
        from datetime import timedelta
        b.expires_at = timezone.now() - timedelta(days=1); b.save()
        purge_sources()
        obj = PerformanceSummary.objects.get()
        self.assertIsNotNone(obj.confirmed_at)
        self.assertEqual(self.client.get(f"/api/v1/crm/imports/{b.pk}/source/").status_code, 410)
        self.assertEqual(len(self.client.get(f"/api/v1/crm/performance/{obj.pk}/").data["history"]), 1)
