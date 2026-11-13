import hashlib
import uuid
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError, PermissionDenied
from .models import Order, OrderLine, AdCost, Settlement, ImportBatch, Audit, WriteLock, PerformanceSummary
from .policy import require_write, scope, allowed_batch
from .workbooks import parse, FEES

MODELS = {"orders": Order, "costs": AdCost, "settlements": Settlement, "performance": PerformanceSummary}


class Conflict(APIException):
    status_code = 409
    default_detail = "Dữ liệu đã thay đổi. Xem trước lại trước khi xác nhận."


def snapshot(obj):
    data = {}
    for f in obj._meta.fields:
        if f.name not in {"uuid", "version", "updated_at"}:
            value = getattr(obj, f.attname)
            data[f.name] = str(value) if value is not None and not isinstance(value, (int, bool)) else value
    if isinstance(obj, Order):
        data["lines"] = [{"code": x.code, "product": x.product, "quantity": str(x.quantity) if x.quantity is not None else None, "unit_price": str(x.unit_price) if x.unit_price is not None else None} for x in obj.lines.order_by("code")]
    return data


def comparable(data, kind):
    result = dict(data)
    if kind == "performance":
        for key in ("confirmed_at", "confirmed_by", "confirmed_name", "source_batch"):
            result.pop(key, None)
    if kind == "orders":
        result["lines"] = sorted(result["lines"], key=lambda x: x["code"])
    if kind == "settlements":
        for key in ("order", "confirmed_at", "confirmed_by"):
            result.pop(key, None)
    return result


def candidates(row):
    return Order.objects.filter(waybill=row["waybill"], carrier=row["carrier"]).order_by("code")


def preview(upload, kind, ctx):
    require_write(ctx, kind)
    if kind not in MODELS:
        raise ValidationError("Loại dữ liệu không hợp lệ.")
    if upload.size > 10 * 1024 * 1024:
        raise ValidationError("File vượt 10 MB.")
    raw = upload.read()
    rows, errors = parse(raw, upload.name, kind, ctx)
    baseline, changes = {}, []
    model = MODELS[kind]
    for row in rows:
        old = model.objects.filter(code=row["code"]).first()
        if kind == 'orders' and old and hasattr(old, 'webcake_report'):
            errors.append({'row':row['code'],'message':'Đơn Webcake được quản lý từ webhook; không ghi đè bằng file.'})
            continue
        if old and kind != "settlements" and not scope(model.objects.filter(pk=old.pk), ctx).exists():
            errors.append({"row": row["code"], "message": "Mã bản ghi đã có ngoài phạm vi được phép."})
            continue
        baseline[row["code"]] = old.version if old else 0
        before = snapshot(old) if old else {}
        unchanged = old is not None and comparable(before, kind) == comparable(row, kind)
        if kind == "performance":
            from .performance import validate_target_change
            try:
                validate_target_change(old, row["clearance_target"], row["date"], ctx, "preview", preview=True)
            except (ValidationError, PermissionDenied) as exc:
                errors.append({"row": row["code"], "message": str(exc.detail)})
        changes.append({"code": row["code"], "action": "unchanged" if unchanged else "update" if old else "create", "before": before, "after": row})
        if old and kind == "orders" and old.settlements.filter(confirmed_at__isnull=False).exists() and (old.waybill != row["waybill"] or old.carrier != row["carrier"]):
            errors.append({"row": row["code"], "message": "Đơn đã có COD xác nhận; không được thay vận đơn/kho vận."})
    key = f"sources/{uuid.uuid4().hex}.xlsx"
    path = settings.MEDIA_ROOT / key
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)
    try:
        batch = ImportBatch.objects.create(kind=kind, actor_uuid=ctx["employee_uuid"], filename=Path(upload.name).name[:255], storage_key=key, sha256=hashlib.sha256(raw).hexdigest(), rows=rows, errors=errors, baseline=baseline, team_uuids=sorted({r["team_uuid"] for r in rows if r.get("team_uuid")}), expires_at=timezone.now() + timedelta(days=90))
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return batch, changes


def batch_payload(batch, ctx):
    allowed_batch(batch, ctx)
    changes = []
    model = MODELS[batch.kind]
    for row in batch.rows:
        old = model.objects.filter(code=row["code"]).first()
        if old and batch.kind != "settlements" and not scope(model.objects.filter(pk=old.pk), ctx).exists():
            raise PermissionDenied("Dữ liệu đã chuyển ngoài phạm vi hiện tại.")
        before = snapshot(old) if old else {}
        action = "unchanged" if old and comparable(before, batch.kind) == comparable(row, batch.kind) else "update" if old else "create"
        changes.append({"code": row["code"], "action": action, "before": before, "after": row})
    return {"uuid": str(batch.pk), "kind": batch.kind, "filename": batch.filename, "version": batch.version, "created_at": batch.created_at, "committed_at": batch.committed_at, "errors": batch.errors, "changes": changes, "result": batch.result, "source_available": not batch.purged_at and batch.expires_at > timezone.now()}


def revalidate_refs(rows, ctx):
    teams = {t["uuid"] for t in ctx["teams"]}
    employees = {e["uuid"]: e for e in ctx["employees"]}
    for row in rows:
        if row.get("team_uuid") not in teams:
            raise PermissionDenied("Team không còn nằm trong phạm vi được phép.")
        employee = row.get("employee_uuid")
        if employee and (employee not in employees or employees[employee]["team_uuid"] != row["team_uuid"]):
            raise Conflict("Nhân sự đã đổi Team hoặc employment. Xem trước lại.")


@transaction.atomic
def commit(batch_id, version, ctx, reason=""):
    WriteLock.objects.select_for_update().get(pk=1)
    batch = ImportBatch.objects.select_for_update().get(pk=batch_id)
    allowed_batch(batch, ctx)
    if batch.committed_at:
        return batch
    if batch.version != version:
        raise Conflict()
    if batch.errors:
        raise ValidationError("File còn lỗi; sửa file và xem trước lại.")
    if batch.kind != "settlements":
        revalidate_refs(batch.rows, ctx)
    model = MODELS[batch.kind]
    counts = {"created": 0, "updated": 0, "unchanged": 0}
    for row in batch.rows:
        old = model.objects.select_for_update().filter(code=row["code"]).first()
        if (old.version if old else 0) != batch.baseline.get(row["code"]):
            raise Conflict()
        if old and batch.kind != "settlements" and not scope(model.objects.filter(pk=old.pk), ctx).exists():
            raise PermissionDenied("Bản ghi ngoài phạm vi.")
        before = snapshot(old) if old else {}
        if old and comparable(before, batch.kind) == comparable(row, batch.kind):
            if batch.kind != "performance" or old.confirmed_at:
                counts["unchanged"] += 1
                continue
        if batch.kind == "performance":
            from .performance import validate_target_change
            validate_target_change(old, row["clearance_target"], row["date"], ctx, reason)
        if old and batch.kind == "settlements" and old.confirmed_at and not reason.strip():
            raise ValidationError("Cần lý do sửa dòng COD đã xác nhận.")
        if old and batch.kind == "orders" and old.settlements.filter(confirmed_at__isnull=False).exists() and (old.waybill != row["waybill"] or old.carrier != row["carrier"]):
            raise Conflict("Vận đơn đã có COD xác nhận, không được thay đổi.")
        values = {k: v for k, v in row.items() if k != "lines"}
        obj = old or model()
        for k, v in values.items():
            setattr(obj, k, v)
        if batch.kind == "settlements":
            obj.order = None
            obj.confirmed_at = obj.confirmed_by = None
        if batch.kind == "performance":
            obj.confirmed_at = timezone.now()
            obj.confirmed_by = ctx["employee_uuid"]
            obj.confirmed_name = ctx.get("display_name") or next((e["name"] for e in ctx["employees"] if e["uuid"] == ctx["employee_uuid"]), "Người xác nhận")
            obj.source_batch = batch
        obj.version = old.version + 1 if old else 1
        obj.save()
        if batch.kind == "orders":
            obj.lines.all().delete()
            OrderLine.objects.bulk_create([OrderLine(order=obj, **line) for line in row["lines"]])
        obj.refresh_from_db()
        Audit.objects.create(actor_uuid=ctx["employee_uuid"], action="import.update" if old else "import.create", kind=batch.kind, object_uuid=obj.pk, before=before, after=snapshot(obj), reason=reason.strip())
        counts["updated" if old else "created"] += 1
    batch.committed_at = timezone.now()
    batch.version += 1
    batch.result = counts
    batch.save()
    return batch


@transaction.atomic
def confirm(settlement, version, order_uuid, ctx, reason=""):
    require_write(ctx, "settlements")
    if ctx.get('scope_version') == 2 and not scope(Order.objects.filter(pk=order_uuid), ctx).exists():
        raise PermissionDenied('Đơn ngoài phạm vi Team.')
    WriteLock.objects.select_for_update().get(pk=1)
    item = Settlement.objects.select_for_update().get(pk=settlement.pk)
    if item.confirmed_at and str(item.order_id) == str(order_uuid) and version == item.version:
        return item
    if item.version != version:
        raise Conflict()
    matches = candidates({"waybill": item.waybill, "carrier": item.carrier})
    if matches.count() != 1 or str(matches.first().pk) != str(order_uuid):
        raise ValidationError("Vận đơn chưa khớp duy nhất. Kiểm tra mã đơn/vận đơn ở nguồn trước.")
    before = snapshot(item)
    item.order_id = order_uuid
    item.confirmed_at = timezone.now()
    item.confirmed_by = ctx["employee_uuid"]
    item.version += 1
    item.save()
    Audit.objects.create(actor_uuid=ctx["employee_uuid"], action="settlement.confirm", kind="settlements", object_uuid=item.pk, before=before, after=snapshot(item), reason=reason)
    return item


def total_known(values):
    values = list(values)
    return sum(values, Decimal(0)) if values and all(v is not None for v in values) else None


def reconciliation(order):
    rows = list(order.settlements.filter(confirmed_at__isnull=False))
    collected = total_known(x.collected for x in rows)
    received = total_known(x.received for x in rows)
    fees = total_known(total_known(getattr(x, k) for k in FEES) for x in rows)
    transfer_gap = collected - fees - received if all(x is not None for x in (collected, fees, received)) else None
    collection_gap = order.cod_due - collected if order.cod_due is not None and collected is not None else None
    if not rows:
        status = "Chưa nhận tiền"
    elif transfer_gap is None or collection_gap is None or transfer_gap != 0 or collection_gap < 0:
        status = "Cần kiểm tra"
    elif collection_gap == 0:
        status = "Đã nhận đủ"
    else:
        status = "Đã nhận một phần"
    return {"status": status, "cod_due": order.cod_due, "collected": collected, "fees": fees, "received": received, "transfer_gap": transfer_gap, "collection_gap": collection_gap}
