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
from .models import ApprovalPosition, CeoDelegation, OfficialRequest, RequestDecision, RequestFile, ResourceType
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
    for step in range(R.LAST_STEP + 1):
        ids += access.role_holders(request, step)
    return [pk for pk in ids if pk != request.requester_id]


# ---------- routing ----------
def _log(request, *, step, action, actor=None, user=None, note="", via=RequestDecision.Via.DIRECT, day=None):
    return RequestDecision.objects.create(request=request, round=request.round, step=step, action=action, actor=actor,
                                          actor_user=user, note=note, via=via, delegation_day=day)


def _skip_reason(request, step):
    holders = access.role_holders(request, step)
    # User-confirmed 19/11/2026: anyone may create; a CEO's or Admin's own request skips the Leader and CEO steps.
    if step in (0, 2) and access.is_ceo_or_admin(request.requester):
        return "Yêu cầu của CEO hoặc Admin."
    if step == 0:
        if request.requester_id in holders:
            return "Người tạo là Leader của Team."
        if not request.requester_team_id:
            return "Người tạo không thuộc Team nào."
        return None
    if not access.step_actor_ids(request, step) and request.requester_id in holders:
        return "Người tạo giữ vị trí của bước này."
    return None


def _enter(request, user):
    """Move to the first step that someone (other than the creator) can decide; skip steps the creator holds."""
    while request.current_step <= R.LAST_STEP:
        reason = _skip_reason(request, request.current_step)
        if reason:
            _log(request, step=request.current_step, action=RequestDecision.Action.SKIP, actor=request.requester, user=user, note=reason)
            if request.current_step == R.LAST_STEP:
                break
            request.current_step += 1
            continue
        request.furthest_step = max(request.furthest_step, request.current_step)
        request.step_started_at = timezone.now()
        return False
    request.status = R.Status.APPROVED
    request.closed_at = timezone.now()
    request.furthest_step = R.LAST_STEP
    return True


def missing_positions(request):
    """Steps nobody could decide for this creator (shown before sending, enforced on create)."""
    problems = []
    if _skip_reason(request, 0) is None and not access.step_actor_ids(request, 0):
        problems.append("Team của bạn chưa có Leader.")
    labels = {1: "Thủ quỹ hoặc Kế toán thanh toán", 2: "CEO hoặc Trợ lý", 3: "Kế toán trưởng"}
    for step, label in labels.items():
        if not access.step_actor_ids(request, step) and _skip_reason(request, step) is None:
            problems.append(f"Chưa có {label}. Liên hệ CEO hoặc Admin để gán.")
    return problems


# ---------- files ----------
def _store_files(request, uploads, actor, stored):
    """Writes files and rows; `stored` collects keys so the caller can delete them if the transaction fails."""
    for upload in uploads:
        meta = save_upload(upload, "approvals", max_file_size=MAX_FILE_SIZE)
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
    money = kind in {R.Kind.PAYMENT_REQUEST, R.Kind.PAYMENT_APPROVAL}
    errors = {}
    if money:
        if group not in R.Group.values:
            errors["group"] = "Chọn nhóm."
        if not data.get("amount"):
            errors["amount"] = "Nhập số tiền."
    if group == R.Group.RESOURCE and money:
        if not data.get("resource_type"):
            errors["resource_type"] = "Chọn loại tài nguyên."
        if not data.get("quantity"):
            errors["quantity"] = "Nhập số lượng."
    if kind != R.Kind.PAYMENT_APPROVAL:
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


def create_request(*, user, data, uploads):
    actor = get_actor_employee(user)
    _validate_fields(data)
    _check_uploads(uploads, required=True)
    kind = data["kind"]
    money = kind in {R.Kind.PAYMENT_REQUEST, R.Kind.PAYMENT_APPROVAL}
    group = data.get("group") if money else None
    resource = None
    if group == R.Group.RESOURCE:
        resource = ResourceType.objects.filter(code=data["resource_type"], is_active=True).first()
        if resource is None:
            raise ValidationError({"resource_type": "Loại tài nguyên không còn dùng được."})
    stored = []
    for attempt in range(3):
        try:
            with transaction.atomic():
                actor = Employee.objects.select_for_update().get(pk=actor.pk)
                now = timezone.now()
                number = (R.objects.aggregate(top=Max("number"))["top"] or 0) + 1
                request = R(number=number, kind=kind, group=group, resource_type=resource,
                            quantity=data.get("quantity") if resource else None, amount=data.get("amount") if money else None,
                            due_date=None if kind == R.Kind.PAYMENT_APPROVAL else data.get("due_date"),
                            level=None if kind == R.Kind.PAYMENT_APPROVAL else data.get("level"),
                            content=(data.get("content") or "").strip(), requester=actor, requester_team=actor.team,
                            sent_at=now, step_started_at=now)
                problems = missing_positions(request)
                if problems:
                    raise ValidationError({"route": problems})
                request.save()
                _store_files(request, uploads, actor, stored)
                done = _enter(request, user)
                request.save()
                audit(actor=user, action="approval.request.created", target=request,
                      changes={"code": request.code, "kind": kind, "group": group, "amount": request.amount, "files": len(uploads)})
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
        _notify(access.step_actor_ids(request), title=f"{request.code} chờ bạn: {R.STEP_LABELS[request.current_step]}", body=request.title,
                request=request, key=f"approval-step:{request.pk}:{request.round}:{request.current_step}")


# ---------- decide ----------
def _locked(request, expected_version):
    locked = R.objects.select_for_update().get(pk=request.pk)
    if expected_version is not None and locked.version != expected_version:
        raise Conflict()
    return locked


def decide(*, user, request, decision, note="", expected_version=None):
    actor = get_actor_employee(user)
    note = (note or "").strip()
    if decision not in {"approve", "reject"}:
        raise ValidationError({"decision": "Chọn Đồng ý hoặc Từ chối."})
    if decision == "reject" and not note:
        raise ValidationError({"note": "Ghi lý do để người tạo biết cần bổ sung gì."})
    with transaction.atomic():
        locked = _locked(request, expected_version)
        if locked.status != R.Status.IN_REVIEW:
            raise Conflict("Yêu cầu không còn ở bước chờ duyệt.")
        if access.decided_by(locked, actor.pk):
            raise Conflict("Bạn đã quyết ở bước này trong lần trình này.")
        if not access.can_decide(user, locked):
            raise PermissionDenied("Bạn không phải người duyệt của bước này.")
        step = locked.current_step
        via, day = access.via_for(locked, actor.pk, step)
        try:
            with transaction.atomic():
                _log(locked, step=step, action=decision, actor=actor, user=user, note=note, via=via, day=day)
        except IntegrityError as exc:
            raise Conflict("Bạn đã quyết ở bước này trong lần trình này.") from exc
        done = False
        if decision == "approve":
            if step == R.LAST_STEP:
                locked.status, locked.closed_at = R.Status.APPROVED, timezone.now()
                done = True
            else:
                locked.current_step = step + 1
                done = _enter(locked, user)
        else:
            locked.status, locked.rejected_step, locked.rejected_at = R.Status.REJECTED, step, timezone.now()
        locked.version += 1
        locked.save()
        audit(actor=user, action=f"approval.request.{'approved_step' if decision == 'approve' else 'rejected'}", target=locked,
              changes={"step": step, "round": locked.round, "via": via, "note": "provided" if note else "empty"})
        transaction.on_commit(lambda: _after_decide(locked, decision, done, actor))
        return locked


def _after_decide(request, decision, done, actor):
    if decision == "reject":
        _notify([request.requester_id], title=f"{request.code} bị từ chối", body=f"{actor.display_name}: bổ sung rồi trình lại, hoặc huỷ yêu cầu.",
                request=request, key=f"approval-rejected:{request.pk}:{request.round}")
    elif done:
        _notify([request.requester_id], title=f"{request.code} đã duyệt xong", body=request.title, request=request, key=f"approval-done:{request.pk}")
    else:
        _notify(access.step_actor_ids(request), title=f"{request.code} chờ bạn: {R.STEP_LABELS[request.current_step]}", body=request.title,
                request=request, key=f"approval-step:{request.pk}:{request.round}:{request.current_step}")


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


# ---------- settings ----------
def set_positions(*, user, treasurers, payment_accountant, chief_accountant, assistants):
    if not access.can_manage_settings(user):
        raise PermissionDenied("Chỉ CEO hoặc Admin được đổi người duyệt.")
    Pos = ApprovalPosition.Position
    treasurers = list(dict.fromkeys(treasurers or []))
    if len(treasurers) > ApprovalPosition.MAX_TREASURERS:
        raise ValidationError({"treasurers": "Tối đa 2 Thủ quỹ."})
    wanted = {Pos.TREASURER: treasurers,
              Pos.PAYMENT_ACCOUNTANT: [payment_accountant] if payment_accountant else [],
              Pos.CHIEF_ACCOUNTANT: [chief_accountant] if chief_accountant else [],
              Pos.CEO_ASSISTANT: list(dict.fromkeys(assistants or []))}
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
