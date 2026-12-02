"""Explicitly published Sheet values, isolated from transactional orders/costs."""
import csv
import zipfile
from datetime import datetime
from openpyxl import load_workbook
import io
import re
from collections import Counter
from datetime import date, timedelta
from decimal import Decimal, localcontext
from uuid import UUID

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError

from .models import ImportBatch, SheetDay, WriteLock, Audit
from .services import Conflict


class SheetInput(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["sheet_metrics"])
    team_uuid = serializers.UUIDField()
    employee_uuid = serializers.UUIDField(required=False)
    sources = serializers.ListField(child=serializers.ChoiceField(choices=["orders", "costs"]), allow_empty=False, default=lambda: ["orders", "costs"])
    orders_file = serializers.FileField(required=False)
    costs_file = serializers.FileField(required=False)
    # Keep wire names aligned with existing report filters.
    orders_tsv = serializers.CharField(allow_blank=True, default="", max_length=2_000_000, trim_whitespace=False)
    costs_tsv = serializers.CharField(allow_blank=True, default="", max_length=2_000_000, trim_whitespace=False)
    orders_empty = serializers.BooleanField(default=False)
    costs_empty = serializers.BooleanField(default=False)
    mapping = serializers.DictField(child=serializers.UUIDField(), default=dict)

    def get_fields(self):
        fields = super().get_fields()
        fields.update({"from": serializers.DateField(), "to": serializers.DateField()})
        return fields


def writer(ctx):
    if ctx.get("role") not in {"ceo", "accountant"}:
        raise PermissionDenied("Chỉ CEO/Kế toán được nhập và đọc nguồn Sheet.")


def dates(start, end):
    try:
        a, b = date.fromisoformat(start), date.fromisoformat(end)
    except (TypeError, ValueError):
        raise ValidationError("Chọn ngày bắt đầu/kết thúc hợp lệ.") from None
    if a > b or a.strftime("%Y-%m") != b.strftime("%Y-%m"):
        raise ValidationError("Kỳ phải nằm trong cùng một tháng lịch.")
    return [a + timedelta(days=i) for i in range((b - a).days + 1)]


def money(raw):
    raw = raw.strip().replace("\u00a0", "")
    # Explicit Vietnamese locale: dot groups thousands, comma separates decimals.
    if not re.fullmatch(r"(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,6})?", raw):
        raise ValueError("Tiền phải là số Việt Nam không âm, tối đa 6 số lẻ.")
    n = Decimal(raw.replace(".", "").replace(",", "."))
    if n >= Decimal("1e18"):
        raise ValueError("Số tiền vượt giới hạn 18 chữ số nguyên.")
    return n


def parse_tsv(raw, empty, kind, period, person=None):
    if empty:
        if raw.strip():
            raise ValidationError("Đã chọn không phát sinh nhưng vẫn có dữ liệu dán.")
        return [], [], []
    if not raw.strip():
        raise ValidationError("Dán đủ hai nguồn hoặc chọn Không phát sinh cho nguồn trống.")
    lines = list(csv.reader(io.StringIO(raw), delimiter="\t"))
    header = [c.strip().lstrip("\ufeff") for c in lines.pop(0)]
    if header != (["Ngày"] + ([] if person else ["Mã nhân sự"]) + ["Doanh số" if kind == "orders" else "CPQC"]):
        raise ValidationError("Sai tiêu đề. Nhập theo người dùng hai cột Ngày và Doanh số/CPQC; nhập Team dùng thêm Mã nhân sự.")
    if len(lines) > 20_000:
        raise ValidationError("Mỗi nguồn tối đa 20.000 dòng.")
    rows, errors, warnings = [], [], []
    for i, cells in enumerate(lines, 2):
        if not any(c.strip() for c in cells):
            continue
        parsed = None
        try:
            if person and len(cells) != 2:
                raise ValueError("Chỉ nhận đúng hai cột.")
            if person and len(cells) == 2:
                cells = [cells[0], person["code"], cells[1]]
            if len(cells) != 3 or (person and len(header) != 2):
                raise ValueError("Chỉ nhận đúng ba cột, không lưu cột khác.")
            d, code, value = [v.strip() for v in cells]
            if not code or len(code) > 100:
                raise ValueError("Thiếu mã nhân sự hoặc mã quá dài.")
            if "/" in d:
                parts = d.split("/")
                if len(parts) == 2:
                    parts.append(str(period[0].year))
                    warnings.append(f"{kind} dòng {i}: dùng năm {period[0].year}.")
                day, month, year = map(int, parts)
                parsed = date(year, month, day)
            else:
                parsed = date.fromisoformat(d)
            if parsed not in period:
                raise ValueError("Ngày ngoài kỳ đã chọn.")
            rows.append({"date": parsed.isoformat(), "code": code, "amount": str(money(value)), "kind": kind})
        except (ValueError, TypeError):
            errors.append({"row": f"{kind}:{i}", "message": "Ngày nằm ngoài kỳ đã chọn." if parsed is not None and parsed not in period else "Sai ngày, mã, số tiền hoặc số cột; kiểm tra theo mẫu."})
    if not rows and not errors:
        errors.append({"row": kind, "message": "Nguồn không có dòng: chọn Không phát sinh nếu đã kiểm tra."})
    duplicates = sum(n - 1 for n in Counter((r["date"], r["code"], r["amount"]) for r in rows).values() if n > 1)
    if duplicates:
        warnings.append(f"{kind}: {duplicates} dòng trùng hoàn toàn vẫn được tính. Kiểm tra trước khi xác nhận.")
    return rows, errors, warnings


def baseline(team, period):
    return {r.date.isoformat(): str(r.batch_id) for r in SheetDay.objects.filter(team_uuid=team, date__in=period)}


def totals(people):
    with localcontext() as context:
        context.prec = 40
        return {key: (None if any(p.get(key) is None for p in people) else
                      sum(p[key] for p in people) if key == "count" else
                      str(sum((Decimal(p[key]) for p in people), Decimal(0))))
                for key in ("count", "value", "ad_cost")}


def file_text(upload):
    """Read only the allowed tabular values; never persist the original workbook."""
    if upload.size > 2_000_000:
        raise ValidationError("File tối đa 2 MB.")
    name = upload.name.lower()
    try:
        if name.endswith(".xlsx"):
            with zipfile.ZipFile(upload) as archive:
                if sum(i.file_size for i in archive.infolist()) > 20_000_000:
                    raise ValidationError("File giải nén quá lớn.")
            upload.seek(0)
            wb = load_workbook(upload, read_only=True, data_only=False, keep_links=False)
            try:
                sheets = [ws for ws in wb.worksheets if ws.sheet_state == "visible"]
                if len(sheets) != 1:
                    raise ValidationError("Mẫu chỉ có một sheet hiển thị.")
                values = []
                for row in sheets[0].iter_rows():
                    if len(values) > 20_000 or len(row) > 3:
                        raise ValidationError("File vượt số dòng/cột của mẫu.")
                    if any(c.data_type == "f" for c in row):
                        raise ValidationError("File có công thức. Hãy copy và dán giá trị vào mẫu trước khi nhập.")
                    cells = []
                    for cell in row:
                        value = cell.value
                        if isinstance(value, (datetime, date)):
                            value = value.date().isoformat() if isinstance(value, datetime) else value.isoformat()
                        elif isinstance(value, (int, float, Decimal)) and not isinstance(value, bool):
                            value = format(Decimal(str(value)), "f").replace(".", ",")
                        cells.append("" if value is None else str(value))
                    values.append(cells)
            finally:
                wb.close()
        elif name.endswith((".csv", ".tsv")):
            raw = upload.read().decode("utf-8-sig")
            delimiter = "\t" if name.endswith(".tsv") or "\t" in raw.splitlines()[0] else ";" if ";" in raw.splitlines()[0] else ","
            values = list(csv.reader(io.StringIO(raw), delimiter=delimiter))
        else:
            raise ValidationError("Chọn file .xlsx, .csv hoặc .tsv theo mẫu.")
        out = io.StringIO()
        csv.writer(out, delimiter="\t", lineterminator="\n").writerows(values)
        return out.getvalue()
    except ValidationError:
        raise
    except Exception:
        raise ValidationError("Không đọc được file. Dùng mẫu XLSX/CSV/TSV hợp lệ, mã hóa UTF-8.") from None


def difference(after, before):
    with localcontext() as context:
        context.prec = 40
        return {k: str(Decimal(str(after[k])) - Decimal(str(before[k]))) if before[k] is not None and after[k] is not None else None for k in before}


def preview_sheet(data, ctx):
    writer(ctx)
    serializer = SheetInput(data=data)
    serializer.is_valid(raise_exception=True)
    v = serializer.validated_data
    period = dates(data.get("from"), data.get("to"))
    team = next((t for t in ctx["teams"] if t["uuid"] == str(v["team_uuid"])), None)
    if not team:
        raise PermissionDenied("Team ngoài phạm vi hiện tại.")
    person = None
    if v.get("employee_uuid"):
        person = next((e for e in ctx["employees"] if e["uuid"] == str(v["employee_uuid"]) and e["team_uuid"] == team["uuid"]), None)
        if not person:
            raise PermissionDenied("Nhân sự không thuộc Team được chọn hoặc ngoài phạm vi hiện tại.")
    sources = list(dict.fromkeys(v["sources"]))
    if not person and set(sources) != {"orders", "costs"}:
        raise ValidationError("Nhập cả Team phải đủ hai nguồn.")
    rows, errors, warnings = [], [], []
    for kind in sources:
        raw = v[f"{kind}_tsv"]
        if v.get(f"{kind}_file"):
            if raw.strip():
                raise ValidationError("Mỗi nguồn chỉ chọn file hoặc dán dữ liệu.")
            raw = file_text(v[f"{kind}_file"])
        r, e, w = parse_tsv(raw, v[f"{kind}_empty"], kind, period, person)
        rows += r; errors += e; warnings += w
    people = {e["uuid"]: e for e in ctx["employees"]}
    from .campaign_identity import source_references
    by_code = {}
    # Source identifiers (for example an Ads campaign prefix) remain independent
    # of the current HR/attendance code. Reuse only verified UUID bindings.
    for e in source_references(list(people.values())):
        by_code.setdefault(e["code"], []).append(e)
    mapping, unmapped = {}, []
    for code in sorted({r["code"] for r in rows}):
        candidates = by_code.get(code, [])
        matched = person or (people.get(str(v["mapping"].get(code))) if code in v["mapping"] else candidates[0] if len(candidates) == 1 else None)
        if not matched:
            unmapped.append(code)
        else:
            mapping[code] = matched
    roster = {e["uuid"]: e for e in people.values() if e["team_uuid"] == team["uuid"]}
    roster.update({p["uuid"]: p for p in mapping.values()})
    if person:
        roster = {person["uuid"]: person}
    daily = {d.isoformat(): {uid: {"employee_uuid": uid, "employee_code": p["code"], "name": p["name"], "count": 0, "value": "0", "ad_cost": "0"} for uid, p in roster.items()} for d in period}
    for row in rows:
        if row["code"] not in mapping:
            continue
        p = daily[row["date"]][mapping[row["code"]]["uuid"]]
        field = "value" if row["kind"] == "orders" else "ad_cost"
        with localcontext() as decimal_context:
            decimal_context.prec = 40
            p[field] = str(Decimal(p[field]) + Decimal(row["amount"]))
        p["count"] += row["kind"] == "orders"
    published = {day: list(p.values()) for day, p in daily.items()}
    with transaction.atomic():
        WriteLock.objects.select_for_update().get(pk=1)
        old = list(SheetDay.objects.filter(team_uuid=team["uuid"], date__in=period))
        before_people = [p for d in old for p in d.people if not person or p["employee_uuid"] == person["uuid"]]
        if person:
            old_by_day = {d.date.isoformat(): d for d in old}
            for day, ps in published.items():
                prior = next((p for p in old_by_day[day].people if p["employee_uuid"] == person["uuid"]), {}) if day in old_by_day else {}
                for field, source in (("count", "orders"), ("value", "orders"), ("ad_cost", "costs")):
                    if source not in sources:
                        ps[0][field] = prior.get(field)
        before = totals(before_people) if len(before_people) >= len(period) else {"count": None, "value": None, "ad_cost": None}
        after = totals([p for ps in published.values() for p in ps])
        batch = ImportBatch.objects.create(kind="sheet_metrics", actor_uuid=ctx["employee_uuid"], filename="Sheet TSV", storage_key="", sha256="", expires_at=timezone.now()+timedelta(days=90), rows=rows, errors=errors, team_uuids=[team["uuid"]], baseline=baseline(team["uuid"], period), result={
            "from": period[0].isoformat(), "to": period[-1].isoformat(), "team": team,
            "mapping": mapping, "unmapped": unmapped, "warnings": warnings, "employee": person, "sources": sources,
            "days": published, "before": before, "after": after,
            "delta": difference(after, before),
        })
    return sheet_payload(batch, ctx)


def sheet_payload(batch, ctx):
    writer(ctx)
    if not set(batch.team_uuids) <= {t["uuid"] for t in ctx["teams"]}:
        raise PermissionDenied("Team ngoài phạm vi hiện tại.")
    return {"uuid": str(batch.pk), "kind": batch.kind, "version": batch.version, "errors": batch.errors,
            "committed_at": batch.committed_at, "result": batch.result,
            "source_available": not batch.purged_at and batch.expires_at > timezone.now(),
            "rows": batch.rows if not batch.purged_at and batch.expires_at > timezone.now() else []}


def commit_sheet(pk, data, ctx):
    writer(ctx)
    with transaction.atomic():
        WriteLock.objects.select_for_update().get(pk=1)
        batch = get_object_or_404(ImportBatch.objects.select_for_update(), pk=pk, kind="sheet_metrics")
        sheet_payload(batch, ctx)
        if batch.committed_at:
            return sheet_payload(batch, ctx)
        if data.get("version") != batch.version:
            raise Conflict("Phiên bản đã thay đổi. Xem trước lại.")
        if data.get("complete") is not True or batch.errors or batch.result["unmapped"]:
            raise ValidationError("Sửa lỗi và xác nhận đầy đủ nguồn đã chọn trước khi phát hành.")
        if batch.expires_at <= timezone.now():
            raise ValidationError("Nguồn hết hạn; hãy tạo preview mới.")
        r = batch.result
        current = {e["uuid"] for e in ctx["employees"]}
        if any(p["employee_uuid"] not in current for ps in r["days"].values() for p in ps):
            raise Conflict("Tham chiếu nhân sự đã đổi. Xem trước lại.")
        if r.get("employee") and not any(e["uuid"] == r["employee"]["uuid"] and e["team_uuid"] == r["team"]["uuid"] for e in ctx["employees"]):
            raise Conflict("Nhân sự đã chuyển Team. Xem trước lại.")
        period = dates(r["from"], r["to"])
        if baseline(r["team"]["uuid"], period) != batch.baseline:
            raise Conflict("Kỳ đã được người khác cập nhật. Xem trước lại.")
        reason = str(data.get("reason", "")).strip()
        if len(reason) > 2000 or (batch.baseline and not reason):
            raise ValidationError("Thay thế số liệu cần lý do (tối đa 2.000 ký tự).")
        for day, ps in r["days"].items():
            publication = []
            if r.get("employee"):
                previous = SheetDay.objects.filter(team_uuid=r["team"]["uuid"], date=day).first()
                publication = [p for p in previous.people if p["employee_uuid"] != r["employee"]["uuid"]] if previous else []
                prior = next((p for p in previous.people if p["employee_uuid"] == r["employee"]["uuid"]), {}) if previous else {}
            else:
                prior = {}
            for p in ps:
                metadata = dict(prior.get("sources", {}))
                for source in r.get("sources", ["orders", "costs"]):
                    metadata[source] = {"batch_uuid": str(batch.pk), "published_at": timezone.now().isoformat()}
                publication.append({**p, "sources": metadata})
            SheetDay.objects.update_or_create(team_uuid=r["team"]["uuid"], date=day, defaults={"batch": batch, "people": publication})
        batch.committed_at = timezone.now(); batch.version += 1
        batch.result = {**r, "reason": reason}
        batch.save(update_fields=["committed_at", "version", "result"])
        Audit.objects.create(actor_uuid=ctx["employee_uuid"], action="sheet.publish", kind=batch.kind, object_uuid=batch.pk, before=batch.baseline, after={"from": r["from"], "to": r["to"], "totals": r["after"], "reason": reason})
        from .report_publication import record_publication
        record_publication('sheet', batch.pk, r['from'], r['to'])
        return sheet_payload(batch, ctx)


def report_sheet(params, ctx, details=True):
    period = dates(params.get("from"), params.get("to"))
    teams = {t["uuid"]: t for t in ctx["teams"]}
    if ctx["role"] == "ads" and not ctx.get("team_read_access"):
        teams = {k: v for k, v in teams.items() if k == ctx.get("team_uuid")}
    selected = params.get("team")
    if selected:
        if selected not in teams:
            raise PermissionDenied("Team ngoài phạm vi báo cáo.")
        teams = {selected: teams[selected]}
    employee = params.get("employee")
    if employee:
        try:
            UUID(employee)
        except ValueError:
            raise ValidationError("Mã nhân sự không hợp lệ.") from None
    # One SELECT obtains both coverage and values from the same committed DB snapshot.
    # Only the batch publication time is read here, not the whole import batch.
    records = list(SheetDay.objects.filter(team_uuid__in=teams, date__in=period).select_related("batch")
                   .only("team_uuid", "date", "people", "batch", "batch__committed_at"))
    if employee:
        historical = {str(r.team_uuid) for r in records if any(p["employee_uuid"] == employee for p in r.people)}
        current_team = {e["team_uuid"] for e in ctx.get("performance_employees", ctx["employees"]) if e["uuid"] == employee}
        relevant = historical | current_team
        teams = {k: v for k, v in teams.items() if k in relevant}
        if not teams:
            raise ValidationError("Nhân sự không có dữ liệu hoặc tham chiếu trong Team đã chọn.")
        records = [r for r in records if str(r.team_uuid) in teams]
    refs = ctx.get("performance_employees", ctx["employees"])
    from .campaign_identity import report_display_references
    identities = report_display_references(refs)
    index = {(str(r.team_uuid), r.date): r for r in records}
    missing_pairs = {(team, d) for team in teams for d in period if (team, d) not in index or (employee and not any(p["employee_uuid"] == employee for p in index[team, d].people))}
    missing = [{"team_uuid": team, "date": d.isoformat()} for team, d in sorted(missing_pairs)]
    daily, people = [], {}
    for r in records:
        for p in r.people:
            if employee and p["employee_uuid"] != employee:
                continue
            key = f"{r.team_uuid}/{p['employee_uuid']}"
            # A month-independent verified campaign alias supplies the label.
            # Preserve the recorded UUID and Team; never move historical amounts.
            ref = identities.get(p['employee_uuid'])
            name = ref['name'] if ref else p['name']
            code = ref['code'] if ref else p['employee_code']
            identity = {"key": key, "team_uuid": str(r.team_uuid), "employee_uuid": p["employee_uuid"], "name": name + " · " + teams[str(r.team_uuid)]["name"], "employee_code": code}
            people[key] = identity
            daily.append({**p, **identity, "date": r.date.isoformat(), "version": str(r.batch_id), "published_at": r.batch.committed_at.isoformat()})
    # ERP supplies the current roster even before any Sheet publication exists.
    # Historical rows stay on their recorded Team; never reassign their amounts.
    daily_keys = {(p["key"], p["date"]) for p in daily}
    # User 26/11/2026: someone who joined after the period is not listed in it (an empty row in older months).
    # A wrong join day never hides money: a person with Sheet rows or Webcake sales in the period stays.
    late = {e["uuid"] for e in refs if e.get("joined_on") and e["joined_on"] > period[-1].isoformat()}
    if late:
        from .models import WebcakeReportOrder
        late -= {p["employee_uuid"] for p in people.values()}
        late -= {str(u) for u in WebcakeReportOrder.objects.filter(binding__employee_uuid__in=late, date__range=(period[0], period[-1]))
                 .values_list("binding__employee_uuid", flat=True)}
    for e in refs:
        if e["uuid"] in late:
            continue
        e = identities[e['uuid']]
        team_id = e["team_uuid"]
        if team_id not in teams or (employee and e["uuid"] != employee):
            continue
        key = f"{team_id}/{e['uuid']}"
        identity = {"key": key, "team_uuid": team_id, "employee_uuid": e["uuid"],
                    "name": e["name"] + " · " + teams[team_id]["name"], "employee_code": e["code"]}
        people.setdefault(key, identity)
        for day in period:
            if (key, day.isoformat()) not in daily_keys:
                daily.append({**identity, "date": day.isoformat(), "count": None, "value": None,
                              "ad_cost": None, "version": None, "published_at": None})
    present = {(p["key"], p["date"]) for p in daily}
    for identity in people.values():
        for day in period:
            if (identity["key"], str(day)) not in present:
                daily.append({**identity, "date": str(day), "count": None, "value": None, "ad_cost": None,
                              "version": None, "published_at": None})
    result = summarize_report(daily, list(people.values()), period, teams, "sheet")
    if details and params.get('view') == 'product_day':
        from .sheet_cost_details import report_details
        details = report_details(period, teams, employee, ctx)
        if details is not None:
            result['product_costs'] = details
    return result


def observed_totals(rows):
    result = {}
    coverage = {}
    with localcontext() as context:
        context.prec = 40
        for key in ("count", "value", "ad_cost"):
            known = [p[key] for p in rows if p.get(key) is not None]
            result[key] = (sum(known) if key == "count" else format(sum((Decimal(v) for v in known), Decimal(0)), "f")) if known else None
            coverage[key] = {"known": len(known), "expected": len(rows), "days": len({p["date"] for p in rows if p.get(key) is not None})}
    cost_keys = {(p["key"], p["date"]) for p in rows if p.get("ad_cost") is not None}
    value_keys = {(p["key"], p["date"]) for p in rows if p.get("value") is not None}
    result["ratio_applicable"] = not any(p.get("sales_scope_partial", False) for p in rows) and bool(cost_keys) and cost_keys == value_keys and all(p.get("cost_complete", True) for p in rows if p.get("ad_cost") is not None)
    return result, coverage


def person_refs(rows):
    """The identity of each person row a report step rebuilds: the five keys every row has, plus, for a GG
    "Nhân sự mới" row (26/11/2026), its Ads code and start day so the screen can offer the ERP picker."""
    return [{k: r[k] for k in ('key', 'employee_uuid', 'team_uuid', 'employee_code', 'name')}
            | {k: r[k] for k in ('new_code', 'new_since', 'fixed_from') if k in r} for r in rows]  # ADR-0118: fixed_from


def summarize_report(daily, people, period, teams, source):
    def aggregate(rows):
        values, coverage = observed_totals(rows)
        # Monitoring totals use the displayed sums, not an average of daily
        # percentages. Keep observed_totals' stricter ranking contract intact.
        if any(r.get('ratio_scope') == 'configured_sources' for r in rows):
            from .report_ratios import aggregate_ratio_available
            values['ratio_applicable'] = aggregate_ratio_available(values)
            from .report_ratios import confirmed_zero_total
            values['sales_confirmed_zero'] = confirmed_zero_total(rows)
        return {**values, "metric_coverage": coverage, "complete": bool(rows) and all(v["known"] == v["expected"] for v in coverage.values()) and all(p.get("cost_complete", True) for p in rows)}
    # Group once (same row order as filtering the list per group), not one scan per group.
    by_key, by_date, by_team, by_team_date = {}, {}, {}, {}
    for r in daily:
        by_key.setdefault(r["key"], []).append(r)
        by_date.setdefault(r["date"], []).append(r)
        by_team.setdefault(r["team_uuid"], []).append(r)
        by_team_date.setdefault((r["team_uuid"], r["date"]), []).append(r)
    person_groups = [{**p, **aggregate(by_key.get(p["key"], []))} for p in people]
    dates_group = [{"key": str(d), **aggregate(by_date.get(str(d), []))} for d in period]
    from .report_ratios import daily_total_available
    for group in dates_group:
        rows = by_date.get(group['key'], [])
        if any(r.get('ratio_scope') == 'configured_sources' for r in rows):
            from .report_ratios import aggregate_ratio_available
            group['ratio_applicable'] = aggregate_ratio_available(group)
            from .report_ratios import confirmed_zero_total
            group['sales_confirmed_zero'] = confirmed_zero_total(rows)
            group['ratio_scope'] = 'configured_sources'
    team_groups = [{"key": t, **aggregate(by_team.get(t, []))} for t in teams]
    summary = aggregate(daily)
    missing = [{"team_uuid": t, "date": str(d)} for t in teams for d in period if any(p.get(k) is None or (k == "ad_cost" and not p.get("cost_complete", True)) for p in by_team_date.get((t, str(d)), []) for k in ("count", "value", "ad_cost"))]
    return {"source": source, "metrics": {k: summary[k] for k in ("count", "value", "ad_cost", "ratio_applicable", "sales_confirmed_zero") if k in summary},
            "groups": {"employee_uuid": person_groups, "employee_date": daily, "date": dates_group, "team_uuid": team_groups},
            "coverage": {"complete": summary["complete"], "missing": missing, "metrics": summary["metric_coverage"], "period_days": len(period)},
            "definitions": "Tổng theo dữ liệu hiện có · Ngày chưa có dữ liệu giữ —; chỉ xác nhận không phát sinh mới là 0. Sheet cộng giá trị đã nhập, không tính lại đơn hoặc tỷ giá."}
