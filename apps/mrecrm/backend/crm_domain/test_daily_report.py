from decimal import Decimal
from rest_framework.exceptions import AuthenticationFailed
from unittest.mock import patch
from django.test import TestCase
from . import test_performance
from .tests import order_row, cost_row


class DailyReportTests(TestCase):
    setUp = test_performance.PerformanceTests.setUp
    upload = test_performance.PerformanceTests.upload
    ingest = test_performance.PerformanceTests.ingest

    def test_daily_totals_multiline_shared_and_cost_only_days(self):
        self.ingest([order_row(), order_row(line_code="L2", quantity="1", unit_price="25000"), order_row("PEER", date="2026-10-02", employee_code="NV002")], "orders")
        self.ingest([cost_row(), cost_row(code="ZERO", date="2026-10-02", amount="0"), cost_row(code="SHARED", date="2026-10-03", employee_code="", amount="3000")], "costs")
        data = self.client.get("/api/v1/crm/reports/").data
        cells = data["groups"]["employee_date"]
        self.assertEqual(sum(r["count"] for r in cells), data["metrics"]["count"])
        self.assertEqual(sum(r["value"] for r in cells), data["metrics"]["value"])
        # ADR-0070: employee rows show current Ads staff only. Shared costs
        # stay in Team/day totals, not in a synthetic employee row.
        visible_cost = sum(r["ad_cost"] or Decimal(0) for r in cells)
        self.assertEqual(visible_cost, Decimal("25000"))
        self.assertEqual(data["metrics"]["ad_cost"], Decimal("28000"))
        self.assertEqual(data["metrics"]["ad_cost"] - visible_cost, Decimal("3000"))
        for group in ("date", "team_uuid"):
            self.assertEqual(sum(r["ad_cost"] or Decimal(0) for r in data["groups"][group]), Decimal("28000"))
        lookup = {(r["key"], r["date"]): r for r in cells}
        self.assertEqual(lookup[self.person, "2026-10-01"]["count"], 1)
        self.assertEqual(lookup[self.person, "2026-10-01"]["value"], Decimal("112500"))  # ADR-0075: 90%
        self.assertEqual(lookup[self.person, "2026-10-02"]["ad_cost"], Decimal(0))
        self.assertIsNone(lookup[self.peer, "2026-10-02"]["ad_cost"])
        self.assertNotIn(("unassigned", "2026-10-03"), lookup)
        shared_day = next(r for r in data["groups"]["date"] if r["key"] == "2026-10-03")
        self.assertEqual(shared_day["count"], 0)
        self.assertEqual(shared_day["value"], Decimal(0))
        self.assertEqual(shared_day["ad_cost"], Decimal("3000"))
        filtered = self.client.get("/api/v1/crm/reports/?from=2026-10-02&to=2026-10-02").data["groups"]["employee_date"]
        self.assertTrue(all(r["date"] == "2026-10-02" for r in filtered))

    def test_daily_scope_redaction_and_invalid_account(self):
        self.ingest([order_row(), order_row("PEER", employee_code="NV002")], "orders")
        self.ctx["role"] = "ads"
        data = self.client.get("/api/v1/crm/reports/").data
        self.assertEqual({r["key"] for r in data["groups"]["employee_date"]}, {self.person})
        for field in ("customer_phone", "customer_address", "customer_name", "waybill"):
            self.assertNotIn(field, str(data))
        self.ctx["role"] = "leader"; self.ctx["teams"] = []
        self.assertEqual(self.client.get("/api/v1/crm/reports/").data["groups"]["employee_date"], [])
        with patch("crm_domain.identity.fetch_context", side_effect=AuthenticationFailed()):
            self.assertEqual(self.client.get("/api/v1/crm/reports/").status_code, 403)
