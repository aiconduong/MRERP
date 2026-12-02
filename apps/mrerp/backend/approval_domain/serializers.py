from django.utils import timezone
from rest_framework import serializers

from people_domain.access import get_actor_employee

from . import access
from .models import MAX_QUOTES, ApprovalPosition, OfficialRequest, PurchaseCategory, RequestDecision, ResourceType
from .worktime import LIMIT_MINUTES, REMIND_EVERY_MINUTES, add_working_minutes, working_minutes

R = OfficialRequest
DECISION_CHOICES = [("approve", "Đồng ý"), ("reject", "Từ chối / trả về"), ("refuse", "Không duyệt")]


def person(employee):
    if employee is None:
        return None
    return {"uuid": str(employee.pk), "code": employee.employee_code, "name": employee.display_name or employee.employee_code}


class PersonSerializer(serializers.Serializer):
    uuid = serializers.UUIDField()
    code = serializers.CharField()
    name = serializers.CharField()


class ResourceTypeSerializer(serializers.ModelSerializer):
    class Meta:
        model = ResourceType
        fields = ["uuid", "code", "name", "is_active", "sort"]
        read_only_fields = ["uuid", "sort"]


class CategorySerializer(serializers.Serializer):
    uuid = serializers.UUIDField()
    name = serializers.CharField()
    buyer = PersonSerializer(allow_null=True)
    is_active = serializers.BooleanField()


class CategoryWriteSerializer(serializers.Serializer):
    name = serializers.CharField(required=False, max_length=80)
    buyer_uuid = serializers.UUIDField(required=False, allow_null=True)
    is_active = serializers.BooleanField(required=False)


def category(item):
    return {"uuid": str(item.pk), "name": item.name, "buyer": person(item.buyer), "is_active": item.is_active} if item else None


class RequestFileSerializer(serializers.Serializer):
    uuid = serializers.UUIDField()
    name = serializers.CharField()
    size = serializers.IntegerField()
    content_type = serializers.CharField()
    round = serializers.IntegerField()
    download_url = serializers.CharField()
    preview_url = serializers.CharField(allow_null=True)


class DecisionSerializer(serializers.Serializer):
    round = serializers.IntegerField()
    step = serializers.IntegerField()
    step_label = serializers.CharField()
    action = serializers.ChoiceField(choices=RequestDecision.Action.choices)
    via = serializers.ChoiceField(choices=RequestDecision.Via.choices)
    delegation_day = serializers.DateField(allow_null=True)
    actor = PersonSerializer(allow_null=True)
    note = serializers.CharField(allow_blank=True)
    created_at = serializers.DateTimeField()


class LinkedRequestSerializer(serializers.Serializer):
    uuid = serializers.UUIDField()
    code = serializers.CharField()
    title = serializers.CharField()
    amount = serializers.IntegerField(allow_null=True)
    status = serializers.ChoiceField(choices=R.Status.choices)
    status_label = serializers.CharField()


class QuoteSerializer(serializers.Serializer):
    uuid = serializers.UUIDField()
    vendor = serializers.CharField()
    description = serializers.CharField(allow_blank=True)
    price = serializers.IntegerField()
    file = RequestFileSerializer(allow_null=True)
    chosen = serializers.BooleanField()


class OfficialRequestSerializer(serializers.Serializer):
    """Read model. Flags are computed for the caller; the server re-checks them on every action."""
    uuid = serializers.UUIDField()
    code = serializers.CharField()
    title = serializers.CharField()
    kind = serializers.ChoiceField(choices=R.Kind.choices)
    kind_label = serializers.CharField()
    group = serializers.ChoiceField(choices=R.Group.choices, allow_null=True)
    group_label = serializers.CharField(allow_null=True)
    resource_type = ResourceTypeSerializer(allow_null=True)
    quantity = serializers.IntegerField(allow_null=True)
    amount = serializers.IntegerField(allow_null=True)
    due_date = serializers.DateField(allow_null=True)
    level = serializers.ChoiceField(choices=R.Level.choices, allow_null=True)
    content = serializers.CharField(allow_blank=True)
    category_name = serializers.CharField(allow_null=True)
    parent_code = serializers.CharField(allow_null=True)
    step_key = serializers.CharField()
    requester = PersonSerializer()
    team_name = serializers.CharField(allow_null=True)
    status = serializers.ChoiceField(choices=R.Status.choices)
    status_label = serializers.CharField()
    current_step = serializers.IntegerField()
    step_label = serializers.CharField()
    round = serializers.IntegerField()
    rejected_step = serializers.IntegerField(allow_null=True)
    sent_at = serializers.DateTimeField()
    closed_at = serializers.DateTimeField(allow_null=True)
    version = serializers.IntegerField()
    file_count = serializers.IntegerField()


class OfficialRequestDetailSerializer(OfficialRequestSerializer):
    files = RequestFileSerializer(many=True)
    decisions = DecisionSerializer(many=True)
    actors = PersonSerializer(many=True)
    can_decide = serializers.BooleanField()
    can_resubmit = serializers.BooleanField()
    can_cancel = serializers.BooleanField()
    can_delete = serializers.BooleanField()
    can_return = serializers.BooleanField()
    can_refuse = serializers.BooleanField()
    can_add_quote = serializers.BooleanField()
    can_pay = serializers.BooleanField()
    step_labels = serializers.ListField(child=serializers.CharField())
    category = CategorySerializer(allow_null=True)
    parent = LinkedRequestSerializer(allow_null=True)
    payments = LinkedRequestSerializer(many=True)
    quotes = QuoteSerializer(many=True)
    max_quotes = serializers.IntegerField()
    voucher_no = serializers.CharField(allow_blank=True)
    my_decision = DecisionSerializer(allow_null=True)
    blocked_by_other_step = serializers.BooleanField()
    sla_used_minutes = serializers.IntegerField()
    sla_limit_minutes = serializers.IntegerField()
    next_reminder_at = serializers.DateTimeField(allow_null=True)


def _decision(item, request=None):
    request = request or item.request
    return {"round": item.round, "step": item.step, "step_label": request.step_label_at(item.step), "action": item.action, "via": item.via,
            "delegation_day": item.delegation_day, "actor": person(item.actor), "note": item.note, "created_at": item.created_at}


def _file(item):
    return {"uuid": str(item.pk), "name": item.original_name, "size": item.size, "content_type": item.content_type, "round": item.round,
            "download_url": f"/api/v1/approvals/files/{item.pk}/download/",
            "preview_url": f"/api/v1/approvals/files/{item.pk}/preview/" if item.is_image else None}


def linked(item):
    return {"uuid": str(item.pk), "code": item.code, "title": item.title, "amount": item.amount, "status": item.status, "status_label": item.status_text}


def summary(item, file_count=None):
    return {
        "uuid": str(item.pk), "code": item.code, "title": item.title, "kind": item.kind, "kind_label": item.get_kind_display(),
        "group": item.group, "group_label": item.get_group_display() if item.group else None,
        "resource_type": ResourceTypeSerializer(item.resource_type).data if item.resource_type_id else None,
        "quantity": item.quantity, "amount": item.amount, "due_date": item.due_date, "level": item.level, "content": item.content,
        "category_name": item.category.name if item.category_id else None, "parent_code": item.parent.code if item.parent_id else None,
        "step_key": item.current_key,
        "requester": person(item.requester), "team_name": item.requester_team.name if item.requester_team_id else None,
        "status": item.status, "status_label": item.status_text, "current_step": item.current_step,
        "step_label": item.step_label_at(item.current_step), "round": item.round, "rejected_step": item.rejected_step,
        "sent_at": item.sent_at, "closed_at": item.closed_at, "version": item.version,
        "file_count": file_count if file_count is not None else item.files.count(),
    }


def sla_used(item, now=None):
    now = now or timezone.now()
    end = item.closed_at or (item.rejected_at if item.status == R.Status.REJECTED else now)
    return max(0, working_minutes(item.sent_at, end) - item.paused_minutes)


def detail(item, user):
    actor = get_actor_employee(user)
    data = summary(item)
    decisions = list(item.decisions.select_related("actor"))
    open_ = item.status == R.Status.IN_REVIEW
    actor_ids = access.step_actor_ids(item) if open_ else []
    mine = access.decided_by(item, actor.pk) if open_ else None
    blocked = bool(open_ and actor.pk not in actor_ids and actor.pk != item.requester_id and actor.pk in access.role_holders(item, item.current_step)
                   and any(d.actor_id == actor.pk and d.action == RequestDecision.Action.APPROVE and d.step != item.current_step for d in decisions))
    next_at = None
    if open_:
        done = working_minutes(item.step_started_at, timezone.now())
        next_at = add_working_minutes(item.step_started_at, (done // REMIND_EVERY_MINUTES + 1) * REMIND_EVERY_MINUTES)
    from people_domain.models import Employee
    from .services import _skip_reason
    # Later steps of an open request that will be skipped (e.g. a CEO's own request skips the CEO step), with the reason.
    skips = [_skip_reason(item, step) if open_ and step > item.current_step else None for step in range(len(item.step_labels))]
    can = bool(open_ and access.can_decide(user, item))
    quotes = list(item.quotes.select_related("file"))
    payments = list(item.payments.all()) if item.kind == R.Kind.PURCHASE else []
    data.update({
        "files": [_file(f) for f in item.files.all()],
        "decisions": [_decision(d, item) for d in decisions],
        "actors": [person(e) for e in Employee.objects.filter(pk__in=actor_ids).order_by("employee_code")],
        "can_decide": can,
        "can_resubmit": item.status == R.Status.REJECTED and item.requester_id == actor.pk,
        "can_cancel": item.status in {R.Status.IN_REVIEW, R.Status.REJECTED} and item.requester_id == actor.pk,
        "can_delete": bool(user.is_superuser),
        "can_return": bool(can and item.returnable_at(item.current_step)),
        "can_refuse": bool(can and item.kind == R.Kind.PURCHASE and item.current_key == "ceo"),
        "can_add_quote": bool(can and item.current_key == "buyer" and len(quotes) < MAX_QUOTES),
        "can_pay": bool(item.kind == R.Kind.PURCHASE and item.status == R.Status.APPROVED and item.requester_id == actor.pk
                        and not any(x.status not in (R.Status.CANCELLED, R.Status.REFUSED) for x in payments)),
        "step_labels": item.step_labels,
        # Who would decide each later step of an open request; the current step is in "actors".
        "step_skips": skips,
        "step_actors": [[person(e) for e in Employee.objects.filter(pk__in=access.step_actor_ids(item, step)).order_by("employee_code")]
                        if open_ and step > item.current_step and not skips[step] else [] for step in range(len(item.step_labels))],
        "step_started_at": item.step_started_at if open_ else None,
        "category": category(item.category) if item.category_id else None,
        "parent": linked(item.parent) if item.parent_id else None,
        "payments": [linked(x) for x in payments],
        "quotes": [{"uuid": str(q.pk), "vendor": q.vendor, "description": q.description, "price": q.price,
                    "file": _file(q.file) if q.file_id else None, "chosen": q.pk == item.chosen_quote_id} for q in quotes],
        "max_quotes": MAX_QUOTES,
        "voucher_no": item.voucher_no,
        "my_decision": _decision(mine, item) if mine else None,
        "blocked_by_other_step": blocked,
        "sla_used_minutes": sla_used(item), "sla_limit_minutes": LIMIT_MINUTES, "next_reminder_at": next_at,
    })
    return data


class QuoteCreateSerializer(serializers.Serializer):
    vendor = serializers.CharField(max_length=120)
    description = serializers.CharField(required=False, allow_blank=True, max_length=240)
    price = serializers.IntegerField(min_value=1, max_value=10_000_000_000_000)
    expected_version = serializers.IntegerField(required=False)
    file = serializers.FileField(required=False, write_only=True)


class BlankUUIDField(serializers.UUIDField):
    """Multipart forms send an empty box as "": read it as not chosen (prod 27/11: purchase with no item group)."""
    def to_internal_value(self, data):
        return None if data == '' else super().to_internal_value(data)


class RequestCreateSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=R.Kind.choices)
    category = BlankUUIDField(required=False, allow_null=True)
    parent = BlankUUIDField(required=False, allow_null=True)
    group = serializers.ChoiceField(choices=R.Group.choices, required=False, allow_null=True, allow_blank=True)
    resource_type = serializers.CharField(required=False, allow_blank=True, max_length=40)
    quantity = serializers.IntegerField(required=False, allow_null=True, min_value=1, max_value=100000)
    amount = serializers.IntegerField(required=False, allow_null=True, min_value=1, max_value=10_000_000_000_000)
    due_date = serializers.DateField(required=False, allow_null=True)
    level = serializers.ChoiceField(choices=R.Level.choices, required=False, allow_null=True, allow_blank=True)
    content = serializers.CharField(required=False, allow_blank=True, max_length=4000)
    files = serializers.ListField(child=serializers.FileField(), required=False, write_only=True)
    stand_in = BlankUUIDField(required=False, allow_null=True,
                              help_text='Một người xử lý thay cho mọi bước chưa có ai (do người tạo chọn; ADR-0110)')
    handlers = serializers.CharField(required=False, allow_blank=True, max_length=4000,
                                     help_text='Đề nghị thanh toán (ADR-0120): JSON {vị trí: [nhân sự]} cho purchase_head, payment_acc, '
                                               'general_acc, chief, assistant, cashier (và leader khi Team chưa có Leader)')


class MissingStepSerializer(serializers.Serializer):
    key = serializers.CharField()
    label = serializers.CharField()
    text = serializers.CharField()


class DecideSerializer(serializers.Serializer):
    decision = serializers.CharField(max_length=10, help_text="approve, reject (trả về) hoặc refuse (không duyệt chủ trương)")  # validated in services.decide
    quote = serializers.UUIDField(required=False, allow_null=True, help_text="Bước Leader xác nhận báo giá")
    voucher_no = serializers.CharField(required=False, allow_blank=True, max_length=60, help_text="Bước Thủ quỹ chi tiền")
    confirm_lock = serializers.BooleanField(required=False, default=False, help_text="Bước Kế toán trưởng khoá hoàn tất")
    note = serializers.CharField(required=False, allow_blank=True, max_length=2000)
    expected_version = serializers.IntegerField(required=False)


class ResubmitSerializer(serializers.Serializer):
    note = serializers.CharField(max_length=2000)
    expected_version = serializers.IntegerField(required=False)
    files = serializers.ListField(child=serializers.FileField(), required=False, write_only=True)


class VersionSerializer(serializers.Serializer):
    expected_version = serializers.IntegerField(required=False)


class DeleteSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=1000, allow_blank=True)
    expected_version = serializers.IntegerField(required=False)


class RouteStepSerializer(serializers.Serializer):
    step = serializers.IntegerField()
    key = serializers.CharField()
    label = serializers.CharField()
    people = PersonSerializer(many=True)
    skipped = serializers.BooleanField()


class PaymentRowSerializer(serializers.Serializer):
    row = serializers.CharField()
    label = serializers.CharField()
    skipped = serializers.BooleanField()
    most = serializers.IntegerField()
    people = PersonSerializer(many=True)


class FormOptionsSerializer(serializers.Serializer):
    resource_types = ResourceTypeSerializer(many=True)
    route = RouteStepSerializer(many=True)
    missing = serializers.ListField(child=serializers.CharField())
    routes = serializers.DictField(child=RouteStepSerializer(many=True))
    missing_by_kind = serializers.DictField(child=serializers.ListField(child=serializers.CharField()))
    missing_steps_by_kind = serializers.DictField(child=MissingStepSerializer(many=True))
    stand_in_people = PersonSerializer(many=True)
    payment_rows = PaymentRowSerializer(many=True)
    categories = CategorySerializer(many=True)
    payable = LinkedRequestSerializer(many=True)
    pending_lock = serializers.IntegerField()
    team_name = serializers.CharField(allow_null=True)
    stock_connected = serializers.BooleanField()
    can_view_archive = serializers.BooleanField()
    can_manage_settings = serializers.BooleanField()
    can_delegate = serializers.BooleanField()
    todo_count = serializers.IntegerField()
    sees_others = serializers.BooleanField()


class PositionsSerializer(serializers.Serializer):
    treasurers = serializers.ListField(child=serializers.UUIDField(), required=False, max_length=2)
    payment_accountant = serializers.UUIDField(allow_null=True)
    chief_accountant = serializers.UUIDField(allow_null=True)
    assistants = serializers.ListField(child=serializers.UUIDField(), required=False)
    general_accountant = serializers.UUIDField(allow_null=True, required=False)
    purchase_head = serializers.UUIDField(allow_null=True, required=False)


class PositionsViewSerializer(serializers.Serializer):
    treasurers = PersonSerializer(many=True)
    payment_accountant = PersonSerializer(allow_null=True)
    chief_accountant = PersonSerializer(allow_null=True)
    assistants = PersonSerializer(many=True)
    general_accountant = PersonSerializer(allow_null=True)
    purchase_head = PersonSerializer(allow_null=True)
    ceo = PersonSerializer(many=True)
    candidates = PersonSerializer(many=True)
    accountant_candidates = PersonSerializer(many=True)
    delegation = serializers.DictField(allow_null=True)


class DelegationSerializer(serializers.Serializer):
    delegate_uuid = serializers.UUIDField()


class ArchiveSerializer(serializers.Serializer):
    summary = serializers.DictField()
    calendar = serializers.ListField(child=serializers.DictField())
    results = OfficialRequestSerializer(many=True)
    truncated = serializers.BooleanField()


def positions_view(user):
    from people_domain.models import Employee

    holders = {p: [] for p in ApprovalPosition.Position.values}
    for item in ApprovalPosition.objects.select_related("employee"):
        holders[item.position].append(person(item.employee))
    delegation = access.delegation_today()
    candidates = access._usable(Employee.objects.all()).order_by("employee_code")
    from people_domain.job_titles import ACCOUNTANT
    return {
        "treasurers": holders["treasurer"], "payment_accountant": (holders["payment_accountant"] or [None])[0],
        "chief_accountant": (holders["chief_accountant"] or [None])[0], "assistants": holders["ceo_assistant"],
        "general_accountant": (holders["general_accountant"] or [None])[0], "purchase_head": (holders["purchase_head"] or [None])[0],
        "ceo": [person(e) for e in Employee.objects.filter(pk__in=access.ceo_ids())],
        "candidates": [person(e) for e in candidates],
        "accountant_candidates": [person(e) for e in candidates.filter(job_title=ACCOUNTANT)],
        "delegation": {"day": delegation.day, "delegate": person(delegation.delegate)} if delegation else None,
    }
