"""State changes for official requests (ADR-0093). Every change: row lock, re-check, audit, notify."""
import tempfile
import zipfile
from pathlib import Path

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Max
from django.utils import timezone
from rest_framework.exceptions import APIException, NotFound, PermissionDenied, ValidationError

from config.file_storage import delete_stored_file, save_upload
from people_domain.access import get_actor_employee
from people_domain.models import Employee
from people_domain.services import audit

from . import access
from .channels import send_whatsapp
from .models import MAX_QUOTES, ApprovalPosition, CeoDelegation, OfficialRequest, PurchaseCategory, RequestDecision, RequestFile, RequestQuote, ResourceType
from .worktime import working_minutes

R = OfficialRequest
MAX_FILE_SIZE = 20 * 1024 * 1024
MAX_FILES_PER_ROUND = 5
ZIP_MAX_FILES = 300


class Conflict(APIException):
    status_code = 409
    default_code = "conflict"
    default_detail = "Yêu cầu đã thay đổi. Tải lại rồi thử lại."


# ---------- notifications ----------
def _employees(ids):
    return list(Employee.objects.filter(pk__in=set(ids)))


def _notify(ids, *, title, body, request, key):
    from dashboard_domain.services import notify

    for person in _employees(ids):
        # A savepoint per notice: a duplicate key (already reminded) must not poison an outer transaction.
        with transaction.atomic():
            created = notify(recipient=person, kind="approval", title=title, body=body, target_type="approval",
                             target_uuid=request.pk, deduplication_key=f"{key}:{person.pk}"[:160])
        if created is not None:
            send_whatsapp(person, f"{title}\n{body}")


def _due_text(request):
    if request.kind == R.Kind.PAYMENT_APPROVAL:
        return "đã chi trước"
    return f"cần xử lý {request.due_date:%d/%m/%Y}" if request.due_date else ""


def chain_ids(request):
    ids = []
    for step in range(request.last_step + 1):
        ids += access.role_holders(request, step)
    return [pk for pk in ids if pk != request.requester_id]


# ---------- routing ----------
def _log(request, *, step, action, actor=None, user=None, note="", via=RequestDecision.Via.DIRECT, day=None):
    return RequestDecision.objects.create(request=request, round=request.round, step=step, action=action, actor=actor,
                                          actor_user=user, note=note, via=via, delegation_day=day)


# Steps that are never skipped: money cannot leave or be locked, nor a quote be made, by "nobody".
NEVER_SKIPPED = {"leader_quote", "buyer", "cashier", "lock"}


def _skip_reason(request, step):
    key = request.key_at(step)
    holders = access.role_holders(request, step)
    # User-confirmed 19/11/2026: anyone may create; a CEO's or Admin's own request skips the Leader and CEO steps.
    if key in ("leader", "ceo") and access.is_ceo_or_admin(request.requester):
        return "Yêu cầu của CEO hoặc Admin."
    if key == "leader":
        if request.requester_id in holders:
            return "Người tạo là Leader của Team."
        if not request.requester_team_id:
            return "Người tạo không thuộc Team nào."
        return None
    if key in NEVER_SKIPPED:
        return None
    if not access.step_actor_ids(request, step) and request.requester_id in holders:
        return "Người tạo giữ vị trí của bước này."
    return None


def _enter(request, user):
    """Move to the first step that someone (other than the creator) can decide; skip steps the creator holds."""
    while request.current_step <= request.last_step:
        reason = _skip_reason(request, request.current_step)
        if reason:
            _log(request, step=request.current_step, action=RequestDecision.Action.SKIP, actor=request.requester, user=user, note=reason)
            if request.current_step == request.last_step:
                break
            request.current_step += 1
            continue
        request.furthest_step = max(request.furthest_step, request.current_step)
        request.step_started_at = timezone.now()
        return False
    request.status = R.Status.APPROVED
    request.closed_at = timezone.now()
    request.furthest_step = request.last_step
    return True


MISSING = {
    "leader": "Team của bạn chưa có Leader.",
    "treasurer": "Chưa có Thủ quỹ hoặc Kế toán thanh toán.",
    "ceo": "Chưa có CEO hoặc Trợ lý.",
    "assistant": "Chưa có Trợ lý.",
    "chief": "Chưa có Kế toán trưởng.",
    "lock": "Chưa có Kế toán trưởng.",
    "buyer": "Nhóm hàng này chưa có người phụ trách mua.",
    "purchase_head": "Chưa có Trưởng bộ phận mua.",
    "receive": "Chưa có Kế toán thanh toán.",
    "payment_acc": "Chưa có Kế toán thanh toán.",
    "general_acc": "Chưa có Kế toán tổng hợp.",
    "cashier": "Chưa có Thủ quỹ chi tiền (khác người tạo).",
}


def missing_steps(request, *, probe=False):
    """Steps nobody could decide for this creator. User 27/11/2026: the creator picks who handles each of them
    (RequestStandIn) instead of being blocked. `probe`: the form before an item group is chosen."""
    out, seen = [], set()
    for step in range(request.last_step + 1):
        key = request.key_at(step)
        if key in seen or (probe and key == "buyer" and not request.category_id):
            continue  # the buyer depends on the item group chosen in the form
        if _skip_reason(request, step) is None and not access.step_actor_ids(request, step):
            seen.add(key)
            out.append({"key": key, "label": request.step_label_at(step), "text": MISSING.get(key, "Thiếu người duyệt.")})
    return out


def missing_positions(request):
    """Texts of the steps nobody could decide (kept for the form's notice)."""
    return [m["text"] for m in missing_steps(request, probe=True)]


def _stand_ins(raw, request, actor):
    """User 27/11/2026 ("quy trình phải ngắn gọn"): ONE person, picked by the creator, handles every step nobody
    could decide for this request. Anyone working, never the creator. Not asked when no step is empty."""
    from uuid import UUID
    needed = missing_steps(request)
    value = str(raw or '').strip()
    if not needed:
        if value:
            raise ValidationError({"stand_in": "Yêu cầu này đã đủ người xử lý, không cần chọn."})
        return {}
    if not value:
        raise ValidationError({"stand_in": "Chọn người xử lý thay cho: " + ", ".join(m["label"] for m in needed) + "."})
    try:
        pk = UUID(value)
    except ValueError:
        raise ValidationError({"stand_in": "Người xử lý không hợp lệ."}) from None
    if pk == actor.pk:
        raise ValidationError({"stand_in": "Không tự chọn mình xử lý yêu cầu của mình."})
    if not access._usable(Employee.objects.filter(pk=pk)).exists():
        raise ValidationError({"stand_in": "Người được chọn không còn làm việc hoặc chưa có tài khoản."})
    return {m["key"]: pk for m in needed}


# User 01/12/2026 ("ở yêu cầu đề nghị thanh toán thay vì chỉ chọn 1 người để xử lý, hãy cho chọn y hệt như trong
# phần cài đặt này … ngoại trừ leader và CEO"): the creator of a Đề nghị thanh toán sees every position of Cài đặt,
# filled with its holders, and may pick other people for this request. Row -> (step keys it covers, most people).
PAYMENT_ROWS = {"purchase_head": (("purchase_head",), 1), "payment_acc": (("payment_acc",), 1), "general_acc": (("general_acc",), 1),
                "chief": (("chief", "lock"), 1), "assistant": (("assistant",), 5), "cashier": (("cashier",), 2),
                "leader": (("leader",), 1)}  # leader: only when the creator's Team has no Leader (as before, ADR-0110)


def payment_defaults(request):
    """Per row: the people Cài đặt gives this creator (never the creator), whether the row is skipped, whether
    someone must be picked. Computed before any pick of this request."""
    rows = {}
    for row, (keys, _) in PAYMENT_ROWS.items():
        step = request.step_keys.index(keys[0])
        skipped = _skip_reason(request, step) is not None
        people = [] if skipped else [pk for pk in access.holders_for_key(request, keys[0]) if pk != request.requester_id]
        if row == "leader" and (skipped or people):
            continue  # the Leader of the creator decides, or the step is skipped: nothing to pick
        rows[row] = {"step": step, "keys": keys, "people": people, "skipped": skipped, "label": request.step_label_at(step)}
    return rows


def _payment_handlers(raw, request, actor):
    """The people the creator picked per position. A row left as Cài đặt gives it (or empty) follows Cài đặt; a row
    with other people is stored for this request only (RequestStandIn). Same limits as ADR-0110: never the creator,
    only people working with an account."""
    import json
    from uuid import UUID
    try:
        picks = json.loads(raw) if isinstance(raw, str) else raw
    except ValueError:
        picks = None
    if not isinstance(picks, dict) or set(picks) - set(PAYMENT_ROWS):
        raise ValidationError({"handlers": "Danh sách người xử lý không hợp lệ."})
    defaults = payment_defaults(request)
    chosen = {}
    for row, value in picks.items():
        if row not in defaults:
            raise ValidationError({"handlers": "Bước Leader do Leader của Team bạn xử lý."})
        if not isinstance(value, list) or len(value) > PAYMENT_ROWS[row][1]:
            raise ValidationError({"handlers": f"{defaults[row]['label']}: chọn tối đa {PAYMENT_ROWS[row][1]} người."})
        try:
            ids = list(dict.fromkeys(UUID(str(v)) for v in value))
        except ValueError:
            raise ValidationError({"handlers": "Người xử lý không hợp lệ."}) from None
        if actor.pk in ids:
            raise ValidationError({"handlers": "Không tự chọn mình xử lý yêu cầu của mình."})
        if len(access._usable(Employee.objects.filter(pk__in=ids))) != len(ids):
            raise ValidationError({"handlers": "Người được chọn không còn làm việc hoặc chưa có tài khoản."})
        if ids and set(ids) != set(defaults[row]["people"]):
            for key in PAYMENT_ROWS[row][0]:
                chosen[key] = ids
    request._stand_ins = chosen
    empty = [m["label"] for m in missing_steps(request)]
    if empty:
        raise ValidationError({"handlers": "Chọn người cho: " + ", ".join(empty) + "."})
    return chosen


# ---------- files ----------
def _store_files(request, uploads, actor, stored):
    """Writes files and rows; `stored` collects keys so the caller can delete them if the transaction fails."""
    for upload in uploads:
        meta = save_upload(upload, "approvals", max_file_size=MAX_FILE_SIZE, any_type=True)
        stored.append(meta["storage_key"])
        RequestFile.objects.create(request=request, round=request.round, uploaded_by=actor, **meta)


def _check_uploads(uploads, *, required):
    if required and not uploads:
        raise ValidationError({"files": "Cần ít nhất 1 tệp bằng chứng."})
    if len(uploads) > MAX_FILES_PER_ROUND:
        raise ValidationError({"files": f"Tối đa {MAX_FILES_PER_ROUND} tệp mỗi lần trình."})


# ---------- create ----------
def _validate_fields(data):
    kind, group = data["kind"], data.get("group")
    if kind not in R.CREATABLE:
        raise ValidationError({"kind": "Loại này đã gộp vào Duyệt chủ trương và Đề nghị thanh toán."})
    errors = {}
    # User 27/11/2026: with no item group set up yet, the creator picks who buys (stand-in) instead of being blocked.
    if kind == R.Kind.PURCHASE and not data.get("category") and PurchaseCategory.objects.filter(is_active=True).exists():
        errors["category"] = "Chọn nhóm hàng."
    if kind == R.Kind.PAYMENT:
        if not data.get("amount"):
            errors["amount"] = "Nhập số tiền."
    if not data.get("due_date"):
        errors["due_date"] = "Chọn ngày."
    elif data["due_date"] < timezone.localdate():
        errors["due_date"] = "Ngày cần xử lý không được ở quá khứ."
    if not data.get("level"):
        errors["level"] = "Chọn mức độ."
    if not (data.get("content") or "").strip():
        errors["content"] = "Ghi nội dung."
    if errors:
        raise ValidationError(errors)


def _purchase_to_pay(actor, parent_uuid, amount, lock=False):
    """ADR-0100: a payment linked to a chủ trương needs the creator's own approved one, paid once, within its amount.
    ADR-0117 (user 28/11/2026): the link is optional; without it the payment goes on its own."""
    qs = R.objects.select_for_update() if lock else R.objects
    parent = qs.filter(pk=parent_uuid, kind=R.Kind.PURCHASE).first()
    if parent is None or parent.requester_id != actor.pk:
        raise ValidationError({"parent": "Không tìm thấy chủ trương của bạn."})
    if parent.status != R.Status.APPROVED:
        raise ValidationError({"parent": "Chủ trương chưa được duyệt nên chưa thanh toán được."})
    if parent.payments.exclude(status__in=[R.Status.CANCELLED, R.Status.REFUSED]).exists():
        raise ValidationError({"parent": "Chủ trương này đã có đề nghị thanh toán."})
    if amount > (parent.amount or 0):
        raise ValidationError({"amount": f"Số tiền vượt số đã duyệt ({parent.amount:,} ₫).".replace(",", ".")})
    return parent


def create_request(*, user, data, uploads):
    actor = get_actor_employee(user)
    _validate_fields(data)
    kind = data["kind"]
    # Duyệt chủ trương may start without a file; the buyer adds quotes later.
    _check_uploads(uploads, required=kind != R.Kind.PURCHASE)
    category = None
    if kind == R.Kind.PURCHASE and data.get("category"):
        category = PurchaseCategory.objects.filter(pk=data["category"], is_active=True).select_related("buyer").first()
        if category is None:
            raise ValidationError({"category": "Nhóm hàng không còn dùng được."})
    stored = []
    for attempt in range(3):
        try:
            with transaction.atomic():
                actor = Employee.objects.select_for_update().get(pk=actor.pk)
                parent = (_purchase_to_pay(actor, data["parent"], data["amount"], lock=True)
                          if kind == R.Kind.PAYMENT and data.get("parent") else None)
                now = timezone.now()
                number = (R.objects.aggregate(top=Max("number"))["top"] or 0) + 1
                request = R(number=number, kind=kind, category=category or (parent.category if parent else None), parent=parent,
                            amount=data.get("amount") if kind == R.Kind.PAYMENT else None,
                            due_date=data.get("due_date"), level=data.get("level"),
                            content=(data.get("content") or "").strip(), requester=actor, requester_team=actor.team,
                            sent_at=now, step_started_at=now)
                if kind == R.Kind.PAYMENT and data.get("handlers") not in (None, ""):
                    chosen = _payment_handlers(data["handlers"], request, actor)
                else:
                    chosen = {key: [pk] for key, pk in _stand_ins(data.get("stand_in"), request, actor).items()}
                request._stand_ins = chosen
                problems = [m["text"] for m in missing_steps(request)]
                if problems:
                    raise ValidationError({"route": problems})
                request.save()
                from .models import RequestStandIn
                for key, ids in chosen.items():
                    for pk in ids:
                        RequestStandIn.objects.create(request=request, key=key, employee_id=pk)
                _store_files(request, uploads, actor, stored)
                done = _enter(request, user)
                request.save()
                audit(actor=user, action="approval.request.created", target=request,
                      changes={"code": request.code, "kind": kind, "category": category.name if category else None,
                               "parent": parent.code if parent else None, "amount": request.amount, "files": len(uploads),
                               "stand_ins": {k: [str(v) for v in ids] for k, ids in chosen.items()}})
                transaction.on_commit(lambda: _after_create(request, done))
                return request
        except IntegrityError:
            for key in stored:
                delete_stored_file(key)
            stored = []
            if attempt == 2:
                raise Conflict("Không cấp được mã yêu cầu. Thử lại.")
        except Exception:
            for key in stored:
                delete_stored_file(key)
            raise


def _after_create(request, done):
    _notify(chain_ids(request), title=f"Yêu cầu mới {request.code}", body=f"{request.title} · {request.requester.display_name} · {_due_text(request)}",
            request=request, key=f"approval-new:{request.pk}")
    if not done:
        _notify(access.step_actor_ids(request), title=f"{request.code} chờ bạn: {request.step_label_at(request.current_step)}", body=request.title,
                request=request, key=f"approval-step:{request.pk}:{request.round}:{request.current_step}")


# ---------- decide ----------
def _locked(request, expected_version):
    locked = R.objects.select_for_update().get(pk=request.pk)
    if expected_version is not None and locked.version != expected_version:
        raise Conflict()
    return locked


def decide(*, user, request, decision, note="", expected_version=None, quote=None, voucher_no="", confirm_lock=False):
    """approve / reject (send back to the creator) / refuse (CEO says no to a chủ trương). Step-specific inputs:
    the confirmed quote, the cash voucher number, and the chief accountant's final check."""
    actor = get_actor_employee(user)
    note = (note or "").strip()
    voucher_no = (voucher_no or "").strip()[:60]
    if decision not in {"approve", "reject", "refuse"}:
        raise ValidationError({"decision": "Chọn Đồng ý hoặc Từ chối."})
    if decision in {"reject", "refuse"} and not note:
        raise ValidationError({"note": "Ghi lý do để người tạo biết cần bổ sung gì." if decision == "reject" else "Ghi lý do không duyệt."})
    with transaction.atomic():
        locked = _locked(request, expected_version)
        if locked.status != R.Status.IN_REVIEW:
            raise Conflict("Yêu cầu không còn ở bước chờ duyệt.")
        if access.decided_by(locked, actor.pk):
            raise Conflict("Bạn đã quyết ở bước này trong lần trình này.")
        if not access.can_decide(user, locked):
            raise PermissionDenied("Bạn không phải người duyệt của bước này.")
        step, key = locked.current_step, locked.current_key
        if decision == "reject" and not locked.returnable_at(step):
            raise ValidationError({"decision": "Bước này không trả về được."})
        if decision == "refuse" and not (locked.kind == R.Kind.PURCHASE and key == "ceo"):
            raise ValidationError({"decision": "Chỉ CEO ở bước duyệt chủ trương được không duyệt."})
        changes = {}
        if decision == "approve":
            if key == "buyer" and not locked.quotes.exists():
                raise ValidationError({"quotes": "Thêm ít nhất 1 báo giá."})
            if key == "leader_quote":
                chosen = locked.quotes.filter(pk=quote).first() if quote else None
                if chosen is None:
                    raise ValidationError({"quote": "Chọn một báo giá."})
                locked.chosen_quote, locked.amount = chosen, chosen.price
                changes["quote"] = {"vendor": chosen.vendor, "price": chosen.price}
            if key == "cashier":
                if not voucher_no:
                    raise ValidationError({"voucher_no": "Ghi số phiếu chi."})
                locked.voucher_no = voucher_no
                changes["voucher_no"] = voucher_no
            if key == "lock" and not confirm_lock:
                raise ValidationError({"confirm_lock": "Đối chiếu đủ hoá đơn, phiếu chi và hạch toán trước khi khoá."})
        via, day = access.via_for(locked, actor.pk, step)
        try:
            with transaction.atomic():
                _log(locked, step=step, action=decision, actor=actor, user=user, note=note, via=via, day=day)
        except IntegrityError as exc:
            raise Conflict("Bạn đã quyết ở bước này trong lần trình này.") from exc
        done = False
        if decision == "approve":
            if step == locked.last_step:
                locked.status, locked.closed_at = R.Status.APPROVED, timezone.now()
                done = True
            else:
                locked.current_step = step + 1
                done = _enter(locked, user)
        elif decision == "refuse":
            locked.status, locked.closed_at = R.Status.REFUSED, timezone.now()
        else:
            locked.status, locked.rejected_step, locked.rejected_at = R.Status.REJECTED, step, timezone.now()
        locked.version += 1
        locked.save()
        action = {"approve": "approved_step", "reject": "rejected", "refuse": "refused"}[decision]
        audit(actor=user, action=f"approval.request.{action}", target=locked,
              changes={"step": step, "key": key, "round": locked.round, "via": via, "note": "provided" if note else "empty", **changes})
        transaction.on_commit(lambda: _after_decide(locked, decision, done, actor))
        return locked


def _after_decide(request, decision, done, actor):
    if decision == "reject":
        _notify([request.requester_id], title=f"{request.code} bị trả về", body=f"{actor.display_name}: bổ sung rồi trình lại, hoặc huỷ yêu cầu.",
                request=request, key=f"approval-rejected:{request.pk}:{request.round}")
    elif decision == "refuse":
        _notify([request.requester_id], title=f"{request.code} không được duyệt", body=f"{actor.display_name} không duyệt chủ trương này.",
                request=request, key=f"approval-refused:{request.pk}")
    elif done:
        body = ("Đã duyệt chủ trương. Bạn tạo được Đề nghị thanh toán." if request.kind == R.Kind.PURCHASE
                else "Đã khoá hoàn tất." if request.kind == R.Kind.PAYMENT else request.title)
        _notify([request.requester_id], title=f"{request.code} {request.status_text.lower()}", body=body, request=request, key=f"approval-done:{request.pk}")
    else:
        _notify(access.step_actor_ids(request), title=f"{request.code} chờ bạn: {request.step_label_at(request.current_step)}", body=request.title,
                request=request, key=f"approval-step:{request.pk}:{request.round}:{request.current_step}")


# ---------- quotes (ADR-0100) ----------
def _quote_step(user, request, expected_version):
    locked = _locked(request, expected_version)
    if locked.status != R.Status.IN_REVIEW or locked.current_key != "buyer":
        raise Conflict("Yêu cầu không ở bước gửi báo giá.")
    if not access.can_decide(user, locked):
        raise PermissionDenied("Chỉ người phụ trách mua của nhóm hàng này được gửi báo giá.")
    return locked


def add_quote(*, user, request, vendor, description, price, upload=None, expected_version=None):
    actor = get_actor_employee(user)
    vendor, description = (vendor or "").strip()[:120], (description or "").strip()[:240]
    errors = {}
    if not vendor:
        errors["vendor"] = "Ghi nhà cung cấp."
    if not price or price <= 0:
        errors["price"] = "Nhập giá."
    if errors:
        raise ValidationError(errors)
    stored = []
    try:
        with transaction.atomic():
            locked = _quote_step(user, request, expected_version)
            if locked.quotes.count() >= MAX_QUOTES:
                raise ValidationError({"quotes": f"Tối đa {MAX_QUOTES} báo giá."})
            file = None
            if upload is not None:
                meta = save_upload(upload, "approvals", max_file_size=MAX_FILE_SIZE, any_type=True)
                stored.append(meta["storage_key"])
                file = RequestFile.objects.create(request=locked, round=locked.round, uploaded_by=actor, **meta)
            item = RequestQuote.objects.create(request=locked, vendor=vendor, description=description, price=price, file=file, created_by=actor)
            locked.version += 1
            locked.save(update_fields=["version", "updated_at"])
            audit(actor=user, action="approval.quote.added", target=locked, changes={"vendor": vendor, "price": price, "file": bool(file)})
            return locked, item
    except Exception:
        for key in stored:
            delete_stored_file(key)
        raise


def remove_quote(*, user, request, quote_uuid, expected_version=None):
    with transaction.atomic():
        locked = _quote_step(user, request, expected_version)
        item = locked.quotes.filter(pk=quote_uuid).select_related("file").first()
        if item is None:
            raise NotFound("Không tìm thấy báo giá.")
        key = item.file.storage_key if item.file_id else None
        if item.file_id:
            item.file.delete()
        item.delete()
        locked.version += 1
        locked.save(update_fields=["version", "updated_at"])
        audit(actor=user, action="approval.quote.removed", target=locked, changes={"vendor": item.vendor, "price": item.price})
        if key:
            transaction.on_commit(lambda: delete_stored_file(key))
        return locked


# ---------- resubmit / cancel ----------
def resubmit(*, user, request, note, uploads, expected_version=None):
    actor = get_actor_employee(user)
    note = (note or "").strip()
    if not note:
        raise ValidationError({"note": "Ghi phần bổ sung."})
    _check_uploads(uploads, required=False)
    stored = []
    try:
        with transaction.atomic():
            locked = _locked(request, expected_version)
            if locked.requester_id != actor.pk:
                raise PermissionDenied("Chỉ người tạo được trình lại.")
            if locked.status != R.Status.REJECTED:
                raise Conflict("Chỉ yêu cầu bị từ chối mới trình lại được.")
            now = timezone.now()
            locked.paused_minutes += working_minutes(locked.rejected_at, now)
            locked.round += 1
            locked.status, locked.current_step = R.Status.IN_REVIEW, locked.rejected_step or 0
            locked.rejected_at = None
            locked.step_started_at = now
            _log(locked, step=locked.current_step, action=RequestDecision.Action.RESUBMIT, actor=actor, user=user, note=note)
            _store_files(locked, uploads, actor, stored)
            locked.version += 1
            locked.save()
            audit(actor=user, action="approval.request.resubmitted", target=locked, changes={"round": locked.round, "step": locked.current_step, "files": len(uploads)})
            transaction.on_commit(lambda: _notify(access.step_actor_ids(locked), title=f"{locked.code} trình lại lần {locked.round}",
                                                  body=note[:200], request=locked, key=f"approval-step:{locked.pk}:{locked.round}:{locked.current_step}"))
            return locked
    except Exception:
        for key in stored:
            delete_stored_file(key)
        raise


def cancel(*, user, request, expected_version=None):
    actor = get_actor_employee(user)
    with transaction.atomic():
        locked = _locked(request, expected_version)
        if locked.requester_id != actor.pk:
            raise PermissionDenied("Chỉ người tạo được huỷ yêu cầu.")
        if locked.status not in {R.Status.IN_REVIEW, R.Status.REJECTED}:
            raise Conflict("Yêu cầu đã kết thúc.")
        _log(locked, step=locked.current_step, action=RequestDecision.Action.CANCEL, actor=actor, user=user)
        locked.status, locked.closed_at = R.Status.CANCELLED, timezone.now()
        locked.version += 1
        locked.save()
        audit(actor=user, action="approval.request.cancelled", target=locked, changes={"step": locked.current_step, "round": locked.round})
        return locked


def delete_request(*, user, request, reason, expected_version=None):
    """User-confirmed 20/11/2026: the Admin (superuser) deletes a request for good: the request, its decisions,
    its file records, the stored evidence files and its ERP notifications. Only an audit line remains."""
    from dashboard_domain.models import Notification
    actor = get_actor_employee(user)
    if not user.is_superuser:
        raise PermissionDenied("Chỉ Admin được xoá yêu cầu.")
    reason = (reason or "").strip()
    if not reason:
        raise ValidationError({"reason": "Ghi lý do xoá."})
    with transaction.atomic():
        locked = _locked(request, expected_version)
        keys = list(locked.files.values_list("storage_key", flat=True))
        audit(actor=user, action="approval.request.deleted", target=locked,
              changes={"code": locked.code, "status": locked.status, "requester": locked.requester.employee_code,
                       "files": len(keys), "reason": reason[:1000], "by": actor.employee_code})
        if locked.payments.exists():
            raise ValidationError({"reason": "Chủ trương này đã có đề nghị thanh toán. Xoá đề nghị thanh toán trước."})
        Notification.objects.filter(target_type="approval", target_uuid=locked.pk).delete()
        locked.chosen_quote = None
        locked.save(update_fields=["chosen_quote"])
        locked.delete()  # decisions, quotes and file records cascade
        # Stored files go only once the database change is committed.
        transaction.on_commit(lambda: [delete_stored_file(key) for key in keys])
    return len(keys)


# ---------- settings ----------
def set_positions(*, user, treasurers, payment_accountant, chief_accountant, assistants, general_accountant=None, purchase_head=None):
    if not access.can_manage_settings(user):
        raise PermissionDenied("Chỉ CEO hoặc Admin được đổi người duyệt.")
    Pos = ApprovalPosition.Position
    treasurers = list(dict.fromkeys(treasurers or []))
    if len(treasurers) > ApprovalPosition.MAX_TREASURERS:
        raise ValidationError({"treasurers": "Tối đa 2 Thủ quỹ."})
    wanted = {Pos.TREASURER: treasurers,
              Pos.PAYMENT_ACCOUNTANT: [payment_accountant] if payment_accountant else [],
              Pos.CHIEF_ACCOUNTANT: [chief_accountant] if chief_accountant else [],
              Pos.CEO_ASSISTANT: list(dict.fromkeys(assistants or [])),
              Pos.GENERAL_ACCOUNTANT: [general_accountant] if general_accountant else [],
              Pos.PURCHASE_HEAD: [purchase_head] if purchase_head else []}
    ids = {pk for values in wanted.values() for pk in values}
    found = {e.pk: e for e in access._usable(Employee.objects.filter(pk__in=ids))}
    missing = [str(pk) for pk in ids if pk not in found]
    if missing:
        raise ValidationError({"employees": "Nhân sự không còn hợp lệ hoặc chưa có tài khoản."})
    from people_domain.job_titles import ACCOUNTANT
    for position in ApprovalPosition.ACCOUNTING:
        for pk in wanted[position]:
            if found[pk].job_title != ACCOUNTANT:
                raise ValidationError({position: f"{Pos(position).label} phải có chức danh \"{ACCOUNTANT}\" trong hồ sơ ERP."})
    with transaction.atomic():
        before = {p: list(ApprovalPosition.objects.filter(position=p).values_list("employee__employee_code", flat=True)) for p in wanted}
        ApprovalPosition.objects.all().delete()
        for position, values in wanted.items():
            for pk in values:
                ApprovalPosition.objects.create(position=position, employee=found[pk])
        after = {p: [found[pk].employee_code for pk in values] for p, values in wanted.items()}
        actor = get_actor_employee(user)
        audit(actor=user, action="approval.positions.changed", target=actor, changes={"before": before, "after": after})


def save_resource_type(*, user, code=None, name=None, is_active=None, instance=None):
    if not access.can_manage_settings(user):
        raise PermissionDenied("Chỉ CEO hoặc Admin được sửa loại tài nguyên.")
    from django.utils.text import slugify

    with transaction.atomic():
        if instance is None:
            name = (name or "").strip()
            if not name:
                raise ValidationError({"name": "Nhập tên loại tài nguyên."})
            code = slugify(code or name)[:40] or None
            if not code or ResourceType.objects.filter(code=code).exists():
                raise ValidationError({"code": "Mã loại tài nguyên đã có hoặc không hợp lệ."})
            instance = ResourceType.objects.create(code=code, name=name[:80], sort=(ResourceType.objects.aggregate(m=Max("sort"))["m"] or 0) + 10)
        else:
            if name is not None:
                instance.name = name.strip()[:80] or instance.name
            if is_active is not None:
                instance.is_active = bool(is_active)
            instance.save()
        audit(actor=user, action="approval.resource_type.saved", target=instance, changes={"code": instance.code, "active": instance.is_active})
        return instance


def save_category(*, user, name=None, buyer_uuid=None, is_active=None, instance=None, clear_buyer=False):
    """ADR-0100: item groups of Duyệt chủ trương and their buyer. CEO and Admin only."""
    if not access.can_manage_settings(user):
        raise PermissionDenied("Chỉ CEO hoặc Admin được sửa nhóm hàng.")
    buyer = None
    if buyer_uuid:
        buyer = access._usable(Employee.objects.filter(pk=buyer_uuid)).first()
        if buyer is None:
            raise ValidationError({"buyer_uuid": "Người phụ trách không hợp lệ hoặc chưa có tài khoản."})
    with transaction.atomic():
        if instance is None:
            name = (name or "").strip()[:80]
            if not name:
                raise ValidationError({"name": "Nhập tên nhóm hàng."})
            if PurchaseCategory.objects.filter(name__iexact=name).exists():
                raise ValidationError({"name": "Nhóm hàng này đã có."})
            instance = PurchaseCategory.objects.create(name=name, buyer=buyer, sort=(PurchaseCategory.objects.aggregate(m=Max("sort"))["m"] or 0) + 10)
        else:
            if name is not None and name.strip():
                if PurchaseCategory.objects.filter(name__iexact=name.strip()).exclude(pk=instance.pk).exists():
                    raise ValidationError({"name": "Nhóm hàng này đã có."})
                instance.name = name.strip()[:80]
            if buyer is not None or clear_buyer:
                instance.buyer = buyer
            if is_active is not None:
                instance.is_active = bool(is_active)
            instance.save()
        audit(actor=user, action="approval.category.saved", target=instance,
              changes={"name": instance.name, "buyer": instance.buyer.employee_code if instance.buyer_id else None, "active": instance.is_active})
        return instance


def delegate_today(*, user, delegate_uuid):
    if not access.can_delegate(user):
        raise PermissionDenied("Chỉ CEO được uỷ quyền.")
    actor = get_actor_employee(user)
    delegate = access._usable(Employee.objects.filter(pk=delegate_uuid)).exclude(pk=actor.pk).first()
    if delegate is None:
        raise ValidationError({"delegate_uuid": "Người nhận không hợp lệ."})
    with transaction.atomic():
        CeoDelegation.objects.filter(day=timezone.localdate(), revoked_at__isnull=True).update(revoked_at=timezone.now())
        item = CeoDelegation.objects.create(day=timezone.localdate(), delegate=delegate, created_by=actor)
        audit(actor=user, action="approval.delegation.created", target=item, changes={"delegate": delegate.employee_code, "day": str(item.day)})
    from dashboard_domain.services import notify
    notify(recipient=delegate, kind="approval", title="CEO uỷ quyền duyệt hôm nay", body=f"Bạn duyệt bước CEO tới 23:59 ngày {item.day:%d/%m}.",
           target_type="approval", deduplication_key=f"approval-delegation:{item.pk}")
    return item


def revoke_delegation(*, user):
    if not access.can_delegate(user):
        raise PermissionDenied("Chỉ CEO được thu hồi uỷ quyền.")
    with transaction.atomic():
        items = list(CeoDelegation.objects.select_for_update().filter(day=timezone.localdate(), revoked_at__isnull=True))
        for item in items:
            item.revoked_at = timezone.now()
            item.save(update_fields=["revoked_at", "updated_at"])
            audit(actor=user, action="approval.delegation.revoked", target=item, changes={"day": str(item.day)})


# ---------- archive zip ----------
def build_zip(*, user, requests):
    files = list(RequestFile.objects.filter(request__in=requests).select_related("request").order_by("request__number", "round", "created_at")[:ZIP_MAX_FILES + 1])
    if not files:
        raise NotFound("Không có tệp bằng chứng trong kỳ này.")
    if len(files) > ZIP_MAX_FILES:
        raise ValidationError({"files": f"Kỳ này có hơn {ZIP_MAX_FILES} tệp. Chọn kỳ nhỏ hơn."})
    media = Path(settings.MEDIA_ROOT).resolve()
    handle = tempfile.TemporaryFile()
    with zipfile.ZipFile(handle, "w", zipfile.ZIP_DEFLATED) as archive:
        used = set()
        for item in files:
            path = (media / item.storage_key).resolve()
            if media not in path.parents or not path.is_file():
                continue
            name = f"{item.request.code}/{item.original_name}"
            while name in used:
                name = f"{item.request.code}/{item.round}-{item.original_name}"
                if name in used:
                    name = f"{item.request.code}/{item.uuid.hex[:6]}-{item.original_name}"
            used.add(name)
            archive.write(path, name)
    handle.seek(0)
    audit(actor=user, action="approval.archive.zip_downloaded", target=get_actor_employee(user), changes={"files": len(files)})
    return handle
