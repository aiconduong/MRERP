"""ADR-0093 / ADR-0100: official requests (Yêu cầu chính thức) and their approval chains.

Each kind follows one flow (FLOWS). Trình ký, Khác and the old money kinds keep Leader → Thủ quỹ → CEO → Kế toán trưởng;
Duyệt chủ trương and Đề nghị thanh toán have their own steps. Every rule is enforced in services/access, never by the screen.
"""
import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q

from people_domain.models import Employee, Team, TimeStampedModel


class ApprovalPosition(TimeStampedModel):
    """A named approval position held by one Employee (an ERP login). Not the CRM 'Kế toán' role."""

    class Position(models.TextChoices):
        TREASURER = "treasurer", "Thủ quỹ"
        PAYMENT_ACCOUNTANT = "payment_accountant", "Kế toán thanh toán"
        CHIEF_ACCOUNTANT = "chief_accountant", "Kế toán trưởng"
        CEO_ASSISTANT = "ceo_assistant", "Trợ lý"
        GENERAL_ACCOUNTANT = "general_accountant", "Kế toán tổng hợp"
        PURCHASE_HEAD = "purchase_head", "Trưởng bộ phận mua"

    # User-confirmed 19/11/2026: up to two treasurers; one payment accountant; one chief accountant; any number of assistants.
    SINGLE = (Position.PAYMENT_ACCOUNTANT, Position.CHIEF_ACCOUNTANT, Position.GENERAL_ACCOUNTANT, Position.PURCHASE_HEAD)
    MAX_TREASURERS = 2
    # Both accounting positions require the ERP job title "Kế toán".
    ACCOUNTING = (Position.PAYMENT_ACCOUNTANT, Position.CHIEF_ACCOUNTANT, Position.GENERAL_ACCOUNTANT)

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    position = models.CharField(max_length=24, choices=Position.choices)
    employee = models.ForeignKey(Employee, on_delete=models.CASCADE, related_name="approval_positions")

    class Meta:
        ordering = ["position", "created_at"]
        constraints = [
            models.UniqueConstraint(fields=["position", "employee"], name="approval_position_unique_holder"),
            models.UniqueConstraint(fields=["position"], condition=Q(position__in=["payment_accountant", "chief_accountant", "general_accountant", "purchase_head"]), name="approval_position_single_holder_v2"),
        ]


class ResourceType(TimeStampedModel):
    """ERP-side catalogue of resource kinds (Gmail, Via…). Phase 2 maps codes to ASSETCONTROL (OD-32)."""

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.SlugField(max_length=40, unique=True)
    name = models.CharField(max_length=80)
    is_active = models.BooleanField(default=True)
    sort = models.PositiveSmallIntegerField(default=100)

    class Meta:
        ordering = ["sort", "name"]


class PurchaseCategory(TimeStampedModel):
    """ADR-0100: an item group for Duyệt chủ trương (vật tư, đồ ăn uống…) and the buyer who quotes it."""

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=80, unique=True)
    buyer = models.ForeignKey(Employee, on_delete=models.PROTECT, null=True, blank=True, related_name="purchase_categories")
    is_active = models.BooleanField(default=True)
    sort = models.PositiveSmallIntegerField(default=100)

    class Meta:
        ordering = ["sort", "name"]


class CeoDelegation(TimeStampedModel):
    """The CEO lets one person approve the CEO step for one calendar day only."""

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    day = models.DateField()
    delegate = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="ceo_delegations")
    created_by = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="+")
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-day", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["day"], condition=Q(revoked_at__isnull=True), name="approval_one_active_delegation_per_day"),
        ]


# ADR-0100: steps of each flow as (key, label). The index of a step is OfficialRequest.current_step.
FLOWS = {
    "legacy": (("leader", "Leader xác nhận"), ("treasurer", "Thủ quỹ kiểm tra"), ("ceo", "CEO đồng ý"), ("chief", "Kế toán trưởng duyệt cuối")),
    "purchase": (("leader", "Leader nhận xét"), ("buyer", "Bộ phận mua gửi báo giá"), ("leader_quote", "Leader xác nhận báo giá"),
                 ("purchase_head", "Trưởng bộ phận mua xác nhận"), ("ceo", "CEO duyệt chủ trương"), ("receive", "Kế toán nhận, chuẩn bị nguồn tiền")),
    # User-confirmed 21/11/2026 (ADR-0104): Trưởng bộ phận mua right after the Leader, and Trợ lý as a step of its own before the CEO.
    "payment": (("leader", "Leader bộ phận"), ("purchase_head", "Trưởng bộ phận mua xác nhận"), ("payment_acc", "Kế toán thanh toán kiểm chứng từ"),
                ("general_acc", "Kế toán tổng hợp kiểm tra"), ("chief", "Kế toán trưởng duyệt"), ("assistant", "Trợ lý kiểm tra"),
                ("ceo", "CEO duyệt thanh toán"), ("cashier", "Thủ quỹ chi tiền"), ("lock", "Kế toán trưởng khoá hoàn tất")),
}
# Steps whose holder may send the request back to the creator. User-confirmed 20/11/2026: in the new flows only
# the Leader and the payment accountant of Đề nghị thanh toán; the old flow keeps "Từ chối" at every step.
RETURNABLE = {"legacy": {"leader", "treasurer", "ceo", "chief"}, "purchase": set(), "payment": {"leader", "payment_acc"}}
MAX_QUOTES = 3


class OfficialRequest(TimeStampedModel):
    class Kind(models.TextChoices):
        PURCHASE = "purchase", "Duyệt chủ trương"
        PAYMENT = "payment", "Đề nghị thanh toán"
        PAYMENT_REQUEST = "payment_request", "Đề nghị chi tiền"
        PAYMENT_APPROVAL = "payment_approval", "Phê duyệt thanh toán"
        SIGNATURE = "signature", "Trình ký"
        OTHER = "other", "Khác"

    # ADR-0100: the two old money kinds are history only; new money requests are Duyệt chủ trương / Đề nghị thanh toán.
    CREATABLE = ("purchase", "payment", "signature", "other")

    class Group(models.TextChoices):
        NEED = "need", "Nhu yếu phẩm"
        DEVICE = "device", "Thiết bị"
        RESOURCE = "resource", "Tài nguyên"

    class Level(models.TextChoices):
        HIGH = "high", "Quan trọng"
        MEDIUM = "medium", "Gần gấp"
        LOW = "low", "Bình thường"

    class Status(models.TextChoices):
        IN_REVIEW = "in_review", "Đang duyệt"
        REJECTED = "rejected", "Bị từ chối · chờ bổ sung"
        APPROVED = "approved", "Đã duyệt"
        CANCELLED = "cancelled", "Đã huỷ"
        REFUSED = "refused", "Không duyệt"

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    number = models.PositiveIntegerField(unique=True)
    kind = models.CharField(max_length=24, choices=Kind.choices)
    group = models.CharField(max_length=16, choices=Group.choices, null=True, blank=True)
    resource_type = models.ForeignKey(ResourceType, on_delete=models.PROTECT, null=True, blank=True, related_name="requests")
    quantity = models.PositiveIntegerField(null=True, blank=True)
    amount = models.PositiveBigIntegerField(null=True, blank=True)
    due_date = models.DateField(null=True, blank=True)
    level = models.CharField(max_length=8, choices=Level.choices, null=True, blank=True)
    content = models.TextField(max_length=4000, blank=True)
    category = models.ForeignKey(PurchaseCategory, on_delete=models.PROTECT, null=True, blank=True, related_name="requests")
    parent = models.ForeignKey("self", on_delete=models.PROTECT, null=True, blank=True, related_name="payments")
    chosen_quote = models.ForeignKey("RequestQuote", on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    voucher_no = models.CharField(max_length=60, blank=True)
    requester = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="official_requests")
    requester_team = models.ForeignKey(Team, on_delete=models.PROTECT, null=True, blank=True, related_name="official_requests")
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.IN_REVIEW)
    current_step = models.PositiveSmallIntegerField(default=0)
    furthest_step = models.PositiveSmallIntegerField(default=0)
    round = models.PositiveSmallIntegerField(default=1)
    rejected_step = models.PositiveSmallIntegerField(null=True, blank=True)
    sent_at = models.DateTimeField()
    step_started_at = models.DateTimeField()
    rejected_at = models.DateTimeField(null=True, blank=True)
    paused_minutes = models.PositiveIntegerField(default=0)
    closed_at = models.DateTimeField(null=True, blank=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["-sent_at", "-number"]
        permissions = [("manage_approval_settings", "Can manage approval positions and resource types")]
        indexes = [models.Index(fields=["status", "current_step"]), models.Index(fields=["sent_at"])]
        constraints = [
            models.CheckConstraint(condition=Q(current_step__lte=8) & Q(furthest_step__lte=8), name="official_request_step_range_v3"),
            # Old money kinds carry a group and an amount; Trình ký/Khác neither; Duyệt chủ trương an item group
            # (its amount comes from the confirmed quote); Đề nghị thanh toán an amount, with or without a chủ trương
            # (user 28/11/2026: "xóa cái lỗi này đi và để người dùng tự do hơn").
            models.CheckConstraint(
                condition=(Q(kind__in=["payment_request", "payment_approval"], group__isnull=False, amount__gt=0)
                           | Q(kind__in=["signature", "other"], group__isnull=True, amount__isnull=True)
                           | Q(kind="purchase", group__isnull=True, parent__isnull=True)  # 27/11: no item group yet = picked buyer
                           | Q(kind="payment", group__isnull=True, amount__gt=0)),
                name="official_request_money_fields_v4"),
            # Paid-already requests have no due date or level; the others must have both.
            models.CheckConstraint(
                condition=(Q(kind="payment_approval", due_date__isnull=True, level__isnull=True)
                           | (~Q(kind="payment_approval") & Q(due_date__isnull=False, level__isnull=False))),
                name="official_request_due_level"),
            models.CheckConstraint(
                condition=(Q(group="resource", resource_type__isnull=False, quantity__gt=0)
                           | (~Q(group="resource") | Q(group__isnull=True)) & Q(resource_type__isnull=True, quantity__isnull=True)),
                name="official_request_resource_fields"),
        ]

    @property
    def code(self):
        return f"YC-{self.number:04d}"

    @property
    def flow(self):
        return self.kind if self.kind in ("purchase", "payment") else "legacy"

    @property
    def step_keys(self):
        return [key for key, _ in FLOWS[self.flow]]

    @property
    def step_labels(self):
        return [label for _, label in FLOWS[self.flow]]

    @property
    def last_step(self):
        return len(FLOWS[self.flow]) - 1

    def key_at(self, step):
        return FLOWS[self.flow][min(step, self.last_step)][0]

    def step_label_at(self, step):
        return FLOWS[self.flow][min(step, self.last_step)][1]

    @property
    def current_key(self):
        return self.key_at(self.current_step)

    def returnable_at(self, step):
        return self.key_at(step) in RETURNABLE[self.flow]

    @property
    def status_text(self):
        if self.status == self.Status.APPROVED and self.kind == self.Kind.PAYMENT:
            return "Đã khoá hoàn tất"
        if self.status == self.Status.APPROVED and self.kind == self.Kind.PURCHASE:
            return "Đã duyệt chủ trương"
        if self.status == self.Status.REJECTED and self.flow != "legacy":
            return "Trả về · chờ bổ sung"
        return self.get_status_display()

    @property
    def title(self):
        if self.kind in (self.Kind.PURCHASE, self.Kind.PAYMENT):
            first = (self.content or "").strip().splitlines()[0] if (self.content or "").strip() else ""
            if self.kind == self.Kind.PAYMENT and not first and self.parent_id:
                first = f"Thanh toán {self.parent.code}"
            return (first or self.get_kind_display())[:160]
        if self.group == self.Group.RESOURCE and self.resource_type_id:
            return f"{self.resource_type.name} × {self.quantity}"
        first = (self.content or "").strip().splitlines()[0] if (self.content or "").strip() else ""
        if self.group:
            return f"{self.get_group_display()}{' · ' + first if first else ''}"[:160]
        return first[:160] or self.get_kind_display()


class RequestFile(TimeStampedModel):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    request = models.ForeignKey(OfficialRequest, on_delete=models.CASCADE, related_name="files")
    round = models.PositiveSmallIntegerField(default=1)
    original_name = models.CharField(max_length=240)
    storage_key = models.CharField(max_length=300, unique=True)
    content_type = models.CharField(max_length=160)
    size = models.PositiveBigIntegerField()
    uploaded_by = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["round", "created_at"]

    @property
    def is_image(self):
        return self.content_type in {"image/jpeg", "image/png", "image/webp", "image/gif"}


class RequestQuote(TimeStampedModel):
    """ADR-0100: a quote the buyer uploads at the "Bộ phận mua gửi báo giá" step; the Leader confirms one."""

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    request = models.ForeignKey(OfficialRequest, on_delete=models.CASCADE, related_name="quotes")
    vendor = models.CharField(max_length=120)
    description = models.CharField(max_length=240, blank=True)
    price = models.PositiveBigIntegerField()
    file = models.OneToOneField(RequestFile, on_delete=models.SET_NULL, null=True, blank=True, related_name="quote")
    created_by = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["created_at"]
        constraints = [models.CheckConstraint(condition=Q(price__gt=0), name="request_quote_price_positive")]


class RequestDecision(models.Model):
    class Action(models.TextChoices):
        APPROVE = "approve", "Đồng ý"
        REJECT = "reject", "Từ chối"
        SKIP = "skip", "Bỏ qua"
        RESUBMIT = "resubmit", "Bổ sung và trình lại"
        CANCEL = "cancel", "Huỷ yêu cầu"
        REFUSE = "refuse", "Không duyệt"

    class Via(models.TextChoices):
        DIRECT = "direct", "Trực tiếp"
        ASSISTANT = "assistant", "Kế toán thanh toán duyệt thay Thủ quỹ"
        CEO_ASSISTANT = "ceo_assistant", "Trợ lý duyệt thay CEO"
        DELEGATION = "delegation", "Theo uỷ quyền của CEO"

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    request = models.ForeignKey(OfficialRequest, on_delete=models.CASCADE, related_name="decisions")
    round = models.PositiveSmallIntegerField()
    step = models.PositiveSmallIntegerField()
    action = models.CharField(max_length=12, choices=Action.choices)
    via = models.CharField(max_length=16, choices=Via.choices, default=Via.DIRECT)
    delegation_day = models.DateField(null=True, blank=True)
    actor = models.ForeignKey(Employee, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    actor_user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    note = models.TextField(max_length=2000, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at"]
        constraints = [
            # One decision per person, per step, per round (ADR-0093 19/11).
            models.UniqueConstraint(fields=["request", "round", "step", "actor"], condition=Q(action__in=["approve", "reject", "refuse"]),
                                    name="approval_one_decision_per_person_round_step_v2"),
        ]


# Module-level choice sets for drf-spectacular ENUM_NAME_OVERRIDES.
OFFICIAL_REQUEST_KIND_CHOICES = OfficialRequest.Kind.choices
OFFICIAL_REQUEST_STATUS_CHOICES = OfficialRequest.Status.choices


class RequestStandIn(models.Model):
    """User 27/11/2026: a step nobody can decide for this creator (no holder, or the creator is the only holder of a
    step that is never skipped) is handled by a person the creator picks when sending: anyone working, never the
    creator. It applies to that step of that request only; the rest of the route follows Cài đặt."""

    request = models.ForeignKey(OfficialRequest, on_delete=models.CASCADE, related_name="stand_ins")
    key = models.CharField(max_length=24)
    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="approval_stand_ins")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        # User 01/12/2026: several Trợ lý / Thủ quỹ may be picked for one step of a Đề nghị thanh toán.
        constraints = [models.UniqueConstraint(fields=["request", "key", "employee"], name="approval_stand_in_one_per_person_step")]
