import copy
import tempfile
from datetime import timedelta
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase, override_settings
from django.utils import timezone
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import load_workbook
from rest_framework.test import APIClient
from rest_framework.exceptions import PermissionDenied, ValidationError
from .models import Order, AdCost, Settlement, ImportBatch, Audit, WriteLock
from .services import preview, commit, confirm, Conflict, reconciliation
from .workbooks import workbook, COLUMNS, parse
from .tasks import purge_sources


def context(role="ceo"):
    team, other, person = str(uuid4()), str(uuid4()), str(uuid4())
    return {"employee_uuid": person, "role": role, "team_uuid": team, "company_scope": role in {"ceo", "accountant"}, "teams": [{"uuid": team, "code": "T01", "name": "Team Ánh Dương"}, {"uuid": other, "code": "T02", "name": "Team Bình Minh"}], "employees": [{"uuid": person, "code": "NV001", "name": "Nguyễn Minh Anh", "job_title": "Nhân sự chạy Ads", "rank": "staff", "team_uuid": team}]}


def order_row(code="DH001", **changes):
    return {"code": code, "line_code": "L1", "date": "2026-10-01", "team_code": "T01", "employee_code": "NV001", "source": "Google Sheet", "customer_name": "Khách giả Nguyễn An", "customer_phone": "0900000001", "customer_address": "Địa chỉ giả", "product": "Sản phẩm mẫu", "quantity": "2", "unit_price": "50000", "processing": "Đã xác nhận", "delivery": "Giao thành công", "payment": "Chưa thanh toán", "carrier": "Kho mẫu", "waybill": code + "-VD", "cod_due": "100000", **changes}


def cost_row(**changes):
    return {"code": "CP001", "date": "2026-10-01", "team_code": "T01", "employee_code": "NV001", "platform": "Meta", "account": "Tài khoản mẫu", "amount": "25000", "note": "Dữ liệu giả", **changes}


def settlement_row(**changes):
    return {"code": "TT001", "period": "Kỳ mẫu", "carrier": "Kho mẫu", "waybill": "DH001-VD", "collected": "100000", "shipping_fee": "10000", "storage_fee": "0", "return_fee": "0", "other_fee": "0", "received": "90000", "date": "2026-10-02", **changes}


class CRMTests(TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.override = override_settings(MEDIA_ROOT=Path(self.tmp.name))
        self.override.enable()
        self.ctx = context()
        WriteLock.objects.get_or_create(pk=1)
        self.client = APIClient()
        self.identity = patch("crm_domain.identity.fetch_context", side_effect=lambda request: self.ctx)
        self.identity.start()
        self.addCleanup(self.identity.stop)
        self.addCleanup(self.override.disable)
        self.addCleanup(self.tmp.cleanup)

    def upload(self, kind, rows, ctx=None):
        raw = workbook(COLUMNS[kind], rows)
        return preview(SimpleUploadedFile("qa.xlsx", raw), kind, ctx or self.ctx)[0]

    def ingest(self, kind, rows):
        batch = self.upload(kind, rows)
        return commit(batch.pk, batch.version, self.ctx)

    def test_multiline_order_and_retry_are_not_duplicates(self):
        batch = self.ingest("orders", [order_row(), order_row(line_code="L2", product="Quà mẫu", quantity="1", unit_price="25000")])
        commit(batch.pk, 1, self.ctx)
        self.assertEqual(Order.objects.count(), 1)
        self.assertEqual(Order.objects.get().lines.count(), 2)
        self.assertEqual(Order.objects.get().value, Decimal("125000"))
        same = self.ingest("orders", [order_row(), order_row(line_code="L2", product="Quà mẫu", quantity="1", unit_price="25000")])
        self.assertEqual(same.result["unchanged"], 1)
        self.assertEqual(Audit.objects.count(), 1)

    def test_stale_preview_rolls_back_entire_batch(self):
        self.ingest("orders", [order_row()])
        a = self.upload("orders", [order_row("DH002"), order_row(quantity="3")])
        self.ingest("orders", [order_row(quantity="4")])
        with self.assertRaises(Conflict):
            commit(a.pk, 1, self.ctx)
        self.assertFalse(Order.objects.filter(code="DH002").exists())

    def test_errors_prevent_partial_commit(self):
        batch = self.upload("orders", [order_row(), order_row("DH002", team_code="NO")])
        self.assertTrue(batch.errors)
        with self.assertRaises(ValidationError):
            commit(batch.pk, 1, self.ctx)
        self.assertEqual(Order.objects.count(), 0)

    def test_mapping_does_not_fuzzy_match_name(self):
        batch = self.upload("orders", [order_row(employee_code="Nguyễn Minh Anh")])
        self.assertTrue(batch.errors)

    def test_refs_revalidated_when_employee_moves(self):
        batch = self.upload("orders", [order_row()])
        moved = copy.deepcopy(self.ctx)
        moved["employees"][0]["team_uuid"] = moved["teams"][1]["uuid"]
        with self.assertRaises(Conflict):
            commit(batch.pk, 1, moved)

    def test_ads_scope_and_customer_redaction_list_detail_export(self):
        self.ingest("orders", [order_row(), order_row("OTHER", team_code="T02", employee_code=""), order_row("SHARED", employee_code="")])
        self.ctx["role"] = "ads"
        result = self.client.get("/api/v1/crm/orders/")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["count"], 1)
        own = result.data["results"][0]
        for url in ("/api/v1/crm/orders/", f"/api/v1/crm/orders/{own['uuid']}/", "/api/v1/crm/exports/orders/"):
            r = self.client.get(url)
            self.assertEqual(r.status_code, 200)
            if "exports" not in url:
                for key in ("customer_name", "customer_phone", "customer_address"):
                    self.assertNotIn(key, str(r.data))
            else:
                b = load_workbook(BytesIO(r.content));text = str(list(b.active.values));b.close()
                self.assertNotIn("Khách giả", text)
                self.assertNotIn("0900000001", text)
        other = Order.objects.get(code="OTHER")
        self.assertEqual(self.client.get(f"/api/v1/crm/orders/{other.pk}/").status_code, 404)

    def test_ads_denied_source_import_cod_and_cost_shared(self):
        batch = self.ingest("orders", [order_row()])
        self.ingest("costs", [cost_row(), cost_row(code="SHARED", employee_code="")])
        self.ctx["role"] = "ads"
        for url in ("/api/v1/crm/imports/", f"/api/v1/crm/imports/{batch.pk}/source/", "/api/v1/crm/settlements/", "/api/v1/crm/templates/orders/"):
            self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.client.get("/api/v1/crm/costs/").data["count"], 1)
        self.assertEqual(self.client.post(f"/api/v1/crm/imports/{batch.pk}/commit/", {"version": 1}).status_code, 403)

    def test_leader_outside_scope_cannot_overwrite_existing_code(self):
        self.ingest("orders", [order_row(team_code="T02", employee_code="")])
        self.ctx["role"] = "leader";self.ctx["teams"] = self.ctx["teams"][:1]
        batch = self.upload("orders", [order_row()])
        self.assertTrue(batch.errors)
        with self.assertRaises(ValidationError):
            commit(batch.pk, 1, self.ctx)
        self.assertEqual(self.client.get("/api/v1/crm/orders/").data["count"], 0)

    def test_report_matches_filters_and_distinguishes_missing_spend(self):
        self.ingest("orders", [order_row(), order_row("DH002", delivery="Hoàn hàng")])
        m = self.client.get("/api/v1/crm/reports/").data["metrics"]
        self.assertEqual(m["count"], 2)
        self.assertIsNone(m["ad_cost"])
        self.assertIsNone(m["cost_per_order"])
        self.ingest("costs", [cost_row()])
        m = self.client.get("/api/v1/crm/reports/").data["metrics"]
        self.assertEqual(m["order_value_to_ads"], Decimal("7.20"))  # ADR-0075 (04/12/2026): 90% of the order value
        self.assertEqual(m["delivered_rate"], Decimal("50.00"))
        self.assertEqual(self.client.get("/api/v1/crm/reports/?status=Hoàn%20hàng").data["metrics"]["count"], 1)

    def test_zero_cost_differs_from_missing(self):
        self.ingest("costs", [cost_row(amount="0")])
        m = self.client.get("/api/v1/crm/reports/").data["metrics"]
        self.assertEqual(m["ad_cost"], 0)
        self.assertIsNone(m["order_value_to_ads"])

    def test_cod_requires_confirmation_and_correction_reason(self):
        self.ingest("orders", [order_row()])
        self.ingest("settlements", [settlement_row()])
        order = Order.objects.get();item = Settlement.objects.get()
        self.assertIsNone(reconciliation(order)["received"])
        confirm(item, 1, order.pk, self.ctx)
        result = reconciliation(order)
        self.assertEqual(result["status"], "Đã nhận đủ")
        self.assertEqual(result["received"], Decimal("90000"))
        batch = self.upload("settlements", [settlement_row(received="85000")])
        with self.assertRaises(ValidationError):
            commit(batch.pk, 1, self.ctx)
        commit(batch.pk, 1, self.ctx, reason="Đính chính file giả")
        item.refresh_from_db()
        self.assertIsNone(item.confirmed_at)
        self.assertEqual(Audit.objects.filter(action="import.update").get().reason, "Đính chính file giả")

    def test_cod_multiple_transfers_and_missing_fee(self):
        self.ingest("orders", [order_row()]);order = Order.objects.get()
        for code in ("TT001", "TT002"):
            self.ingest("settlements", [settlement_row(code=code, collected="50000", shipping_fee="5000", received="45000")])
            item = Settlement.objects.get(code=code);confirm(item, 1, order.pk, self.ctx)
        self.assertEqual(reconciliation(order)["received"], Decimal("90000"))
        self.assertEqual(reconciliation(order)["status"], "Đã nhận đủ")
        item.refresh_from_db();item.storage_fee = None;item.save(update_fields=["storage_fee"])
        self.assertIsNone(reconciliation(order)["fees"])
        self.assertEqual(reconciliation(order)["status"], "Cần kiểm tra")

    def test_cod_ambiguous_or_unmatched_cannot_confirm(self):
        self.ingest("orders", [order_row(), order_row("DH002", waybill="DH001-VD")])
        self.ingest("settlements", [settlement_row()]);item = Settlement.objects.get()
        with self.assertRaises(ValidationError):
            confirm(item, 1, Order.objects.first().pk, self.ctx)
        item.waybill = "NONE";item.save()
        self.assertFalse(self.client.get("/api/v1/crm/settlements/").data["results"][0]["can_confirm"])

    def test_leader_cannot_confirm_cod(self):
        self.ingest("orders", [order_row()]);self.ingest("settlements", [settlement_row()])
        self.ctx["role"] = "leader"
        item = Settlement.objects.get()
        response = self.client.post(f"/api/v1/crm/settlements/{item.pk}/confirm/", {"version": 1, "order_uuid": str(Order.objects.get().pk)})
        self.assertEqual(response.status_code, 403)

    def test_waybill_cannot_change_after_confirm(self):
        self.ingest("orders", [order_row()]);self.ingest("settlements", [settlement_row()])
        confirm(Settlement.objects.get(), 1, Order.objects.get().pk, self.ctx)
        batch = self.upload("orders", [order_row(waybill="DIFFERENT")])
        self.assertTrue(batch.errors)

    def test_retention_preserves_records_and_audit(self):
        batch = self.ingest("orders", [order_row()]);source = Path(self.tmp.name) / batch.storage_key
        ImportBatch.objects.filter(pk=batch.pk).update(expires_at=timezone.now()-timedelta(seconds=1))
        self.assertEqual(self.client.get(f"/api/v1/crm/imports/{batch.pk}/source/").status_code, 410)
        self.assertEqual(purge_sources()["purged"], 1)
        self.assertEqual(purge_sources()["purged"], 0)
        self.assertFalse(source.exists());self.assertEqual(Order.objects.count(), 1);self.assertEqual(Audit.objects.count(), 1)

    def test_formula_rejected(self):
        raw = workbook(COLUMNS["orders"], [order_row()]);book = load_workbook(BytesIO(raw));book.active['J2'] = '=1+1';stream = BytesIO();book.save(stream)
        rows, errors = parse(stream.getvalue(), "qa.xlsx", "orders", self.ctx)
        self.assertTrue(errors);self.assertEqual(rows, [])

    def test_file_and_date_validation(self):
        for name, raw in (("bad.csv", b"x"), ("bad.xlsx", b"broken"), ("too.xlsx", b"x"*(10*1024*1024+1))):
            with self.assertRaises(ValidationError):
                parse(raw, name, "orders", self.ctx)
        self.assertEqual(self.client.get("/api/v1/crm/orders/?team=not-a-uuid").status_code, 400)
        self.assertEqual(self.client.get("/api/v1/crm/orders/?page=-1").status_code, 400)
        self.assertEqual(self.client.get("/api/v1/crm/reports/?from=bad").status_code, 400)

    def test_source_scope_after_grant_change(self):
        batch = self.ingest("orders", [order_row()])
        self.ctx["role"] = "leader";self.ctx["teams"] = self.ctx["teams"][1:]
        self.assertEqual(self.client.get(f"/api/v1/crm/imports/{batch.pk}/source/").status_code, 403)

    def test_scope_rechecked_on_detail_export_and_report(self):
        self.ingest("orders", [order_row()]);order = Order.objects.get()
        self.ctx["role"] = "ads";self.ctx["team_uuid"] = self.ctx["teams"][1]["uuid"]
        self.assertEqual(self.client.get("/api/v1/crm/orders/").data["count"], 0)
        self.assertEqual(self.client.get(f"/api/v1/crm/orders/{order.pk}/").status_code, 404)
        self.assertEqual(self.client.get("/api/v1/crm/reports/").data["metrics"]["count"], 0)

    def test_bridge_fail_closed_no_cookie(self):
        self.identity.stop()
        self.assertEqual(APIClient().get("/api/v1/crm/orders/").status_code, 403)

    def test_bridge_network_failure_is_503_without_cookie_leak(self):
        from urllib.error import URLError
        self.identity.stop()
        from django.conf import settings
        client = APIClient();client.cookies[settings.MRERP_SESSION_COOKIE_NAME] = "fake-session-secret"
        with patch("crm_domain.identity.build_opener") as opener:
            opener.return_value.open.side_effect = URLError("fake-session-secret")
            response = client.get("/api/v1/crm/orders/")
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("fake-session-secret", str(response.data))

    def test_fractional_quantity_rounds_half_up(self):
        self.ingest("orders", [order_row(quantity="0.25", unit_price="1.02")])
        self.assertEqual(Order.objects.get().value, Decimal("0.26"))

    def test_product_search_never_duplicates_report_orders(self):
        self.ingest("orders", [order_row(), order_row(line_code="L2")])
        report = self.client.get("/api/v1/crm/reports/?search=Sản").data
        self.assertEqual(report["metrics"]["count"], 1)
        self.assertEqual(report["groups"]["date"][0]["count"], 1)
        self.assertEqual(report["metrics"]["value"], Decimal("180000"))  # ADR-0075: 90%

    def test_workbook_row_limit_macro_and_auxiliary_formula(self):
        from zipfile import ZipFile, ZIP_DEFLATED
        raw = workbook(COLUMNS["costs"], [cost_row(code=f"C{i}") for i in range(5001)])
        with self.assertRaises(ValidationError):
            parse(raw, "qa.xlsx", "costs", self.ctx)
        stream = BytesIO(workbook(COLUMNS["costs"], [cost_row()]))
        with ZipFile(stream, "a", ZIP_DEFLATED) as archive:
            archive.writestr("xl/vbaProject.bin", b"fake")
        with self.assertRaises(ValidationError):
            parse(stream.getvalue(), "qa.xlsx", "costs", self.ctx)
        book = load_workbook(BytesIO(workbook(COLUMNS["costs"], [cost_row()])))
        book.create_sheet("Extra")["A1"] = "=1+1"
        stream = BytesIO();book.save(stream)
        with self.assertRaises(ValidationError):
            parse(stream.getvalue(), "qa.xlsx", "costs", self.ctx)

    def test_import_detail_post_is_not_supported(self):
        batch = self.ingest("orders", [order_row()])
        self.assertEqual(self.client.post(f"/api/v1/crm/imports/{batch.pk}/", {}).status_code, 405)

    def test_decimal_report_json_never_uses_float(self):
        self.ingest("costs", [cost_row(amount="9999999999999999.99")])
        response = self.client.get("/api/v1/crm/reports/")
        self.assertEqual(response.json()["metrics"]["ad_cost"], "9999999999999999.99")

    def test_invalid_file_error_has_readable_detail(self):
        response = self.client.post("/api/v1/crm/imports/", {"kind": "orders", "file": SimpleUploadedFile("broken.xlsx", b"broken")}, format="multipart")
        self.assertEqual(response.status_code, 400)
        self.assertIn("XLSX", response.json()["detail"])
