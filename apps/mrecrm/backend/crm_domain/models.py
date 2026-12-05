import uuid
from django.db import models


class SalesExchangeRate(models.Model):
    team_uuid = models.UUIDField()
    # User 20/11/2026: a split Team's FB and GG units each keep their own PhP/VND box ('' = the whole Team).
    unit = models.CharField(max_length=4, blank=True, default='', db_default='')
    month = models.CharField(max_length=7)
    rate = models.DecimalField(max_digits=12, decimal_places=4, default=398)
    # User 20/11/2026: the GG unit's USD/VND box converts Google costs (accounts bill in USD); PhP/VND stays for sales.
    usd_rate = models.DecimalField(max_digits=12, decimal_places=4, null=True, blank=True)
    # ADR-0108 (26/11): every other currency's box, {'MYR': '5800.0000', ...}; PHP stays in `rate`, USD in `usd_rate`.
    rates = models.JSONField(default=dict, blank=True, db_default={})
    version = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['team_uuid', 'unit', 'month'], name='sales_fx_team_unit_month')]


class SalesMonthTarget(models.Model):
    """Header notice only (target and ADS %); never used in any report calculation."""
    team_uuid = models.UUIDField()
    month = models.CharField(max_length=7)
    target = models.DecimalField(max_digits=16, decimal_places=0, default=0)
    ads_percent = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    version = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['team_uuid', 'month'], name='sales_target_team_month')]


class ReportPublication(models.Model):
    key = models.CharField(max_length=180, unique=True)
    month = models.CharField(max_length=7, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)


class CampaignConnection(models.Model):
    source_id = models.CharField(max_length=40, default="legacy")
    source_revision = models.CharField(max_length=64, blank=True)
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(unique=True)
    revision = models.PositiveIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)
    # ADR-0124: ad account ids of Token 1's last complete listing (null: not listed since the upgrade).
    listed = models.JSONField(null=True, blank=True)


class CampaignToken(models.Model):
    """ADR-0124 (user 02/12/2026): a Team with its own token (Token 1 = the connection's source) may add more
    tokens, one per Business Manager. Each is its own reader source file; CRM keeps only its revision."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    connection = models.ForeignKey(CampaignConnection, on_delete=models.PROTECT, related_name='tokens')
    source_id = models.CharField(max_length=40, unique=True)
    source_revision = models.CharField(max_length=64, blank=True)
    listed = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    created_by = models.UUIDField(null=True)

    class Meta:
        ordering = ['created_at', 'uuid']


class CampaignAccount(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    connection = models.ForeignKey(CampaignConnection, on_delete=models.PROTECT)
    account_id = models.CharField(max_length=80)
    name = models.CharField(max_length=255)
    currency = models.CharField(max_length=8)
    timezone = models.CharField(max_length=80)
    available = models.BooleanField(default=True)
    # ADR-0124: the token that reads this account; null = Token 1 (the connection's own source).
    token = models.ForeignKey(CampaignToken, on_delete=models.PROTECT, null=True, blank=True, related_name='accounts')

    class Meta:
        constraints = [models.UniqueConstraint(fields=['connection', 'account_id'], name='campaign_connection_account')]


class CampaignReset(models.Model):
    lead_query = models.JSONField(default=dict)
    insights_only = models.BooleanField(default=False)
    retry_at = models.DateTimeField(null=True)
    source_revision = models.CharField(max_length=64, blank=True)
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.ForeignKey(CampaignAccount, on_delete=models.PROTECT)
    revision = models.PositiveIntegerField()
    actor_uuid = models.UUIDField()
    date_from = models.DateField()
    date_to = models.DateField()
    created_at = models.DateTimeField(auto_now_add=True)
    fetched_at = models.DateTimeField(null=True)
    finished_at = models.DateTimeField(null=True)
    status = models.CharField(max_length=16, default='queued')
    error_code = models.CharField(max_length=40, blank=True)
    payload = models.JSONField(default=dict)
    resolved = models.JSONField(default=list)
    currency = models.CharField(max_length=8)
    timezone = models.CharField(max_length=80)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['account'], condition=models.Q(status__in=['queued', 'running', 'ready']), name='campaign_one_active_reset')]


class CampaignCollection(models.Model):
    selective = models.BooleanField(default=False)
    telemetry = models.JSONField(default=dict)
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    connection = models.ForeignKey(CampaignConnection, on_delete=models.PROTECT)
    actor_uuid = models.UUIDField()
    revision = models.PositiveIntegerField()
    source_revision = models.CharField(max_length=64)
    date_from = models.DateField()
    date_to = models.DateField()
    status = models.CharField(max_length=16, default='collecting')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    retry_at = models.DateTimeField(null=True)
    lease_until = models.DateTimeField(null=True)
    lease_id = models.UUIDField(null=True)
    error_code = models.CharField(max_length=40, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['connection'], condition=models.Q(status__in=['collecting', 'ready', 'blocked']), name='campaign_one_collection')]


class CampaignCollectionItem(models.Model):
    date_from = models.DateField(null=True)
    priority = models.PositiveSmallIntegerField(default=0)
    evidence = models.JSONField(default=dict)
    collection = models.ForeignKey(CampaignCollection, on_delete=models.CASCADE, related_name='items')
    account = models.ForeignKey(CampaignAccount, on_delete=models.PROTECT)
    date_to = models.DateField()
    job = models.ForeignKey(CampaignReset, on_delete=models.PROTECT, null=True)
    attempts = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['collection', 'account'], name='campaign_collection_account')]


class CampaignSchedule(models.Model):
    deferred_collection = models.ForeignKey(CampaignCollection, on_delete=models.PROTECT, null=True, related_name='+')
    priority_from = models.DateField(null=True)
    priority_to = models.DateField(null=True)
    mode = models.CharField(max_length=16, default="daily", choices=[("daily", "Daily"), ("interval", "Every 30 minutes"), ("selective", "Five daily slots")])
    last_success_at = models.DateTimeField(null=True)
    last_fetched_at = models.DateTimeField(null=True)
    error_code = models.CharField(max_length=40, blank=True)
    collection_kind = models.CharField(max_length=16, default="recent")
    connection = models.OneToOneField(CampaignConnection, on_delete=models.PROTECT, primary_key=True)
    enabled = models.BooleanField(default=False)
    run_at = models.TimeField(default='02:00')
    actor_uuid = models.UUIDField()
    next_run_at = models.DateTimeField(null=True)
    last_run_at = models.DateTimeField(null=True)
    collection = models.ForeignKey(CampaignCollection, on_delete=models.PROTECT, null=True)
    state = models.CharField(max_length=24, default='disabled')
    version = models.PositiveIntegerField(default=1)


class CampaignRecognition(models.Model):
    account_id = models.CharField(max_length=80)
    campaign_id = models.CharField(max_length=80)
    # Only ERP references and observed campaign names, never credentials.
    history = models.JSONField(default=list)
    observations = models.JSONField(default=list)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['account_id', 'campaign_id'], name='campaign_recognition_key')]


class CampaignCoverage(models.Model):
    account = models.ForeignKey(CampaignAccount, on_delete=models.PROTECT)
    date = models.DateField()
    reset = models.ForeignKey(CampaignReset, on_delete=models.PROTECT)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['account', 'date'], name='campaign_day_coverage')]


class EmployeeCampaignCoverage(models.Model):
    """A complete account/day read, published for only one employee."""
    account = models.ForeignKey(CampaignAccount, on_delete=models.PROTECT)
    date = models.DateField()
    employee_uuid = models.UUIDField()
    reset = models.ForeignKey(CampaignReset, on_delete=models.PROTECT)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['account', 'date', 'employee_uuid'], name='employee_campaign_coverage')]


class CampaignDay(models.Model):
    website_leads = models.DecimalField(max_digits=24, decimal_places=6, null=True)
    reset = models.ForeignKey(CampaignReset, on_delete=models.CASCADE)
    campaign_id = models.CharField(max_length=80)
    name = models.TextField()
    source_status = models.CharField(max_length=40)
    date = models.DateField(db_index=True)
    spend = models.DecimalField(max_digits=24, decimal_places=6)
    employee_uuid = models.UUIDField(null=True, db_index=True)
    team_uuid = models.UUIDField(null=True, db_index=True)
    employee_name = models.CharField(max_length=160, blank=True)
    employee_code = models.CharField(max_length=100, blank=True)
    basis = models.CharField(max_length=32)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['reset', 'campaign_id', 'date'], name='campaign_snapshot_day')]
        # Đợt C: reports probe one snapshot's rows for one day (coverage EXISTS, scoped rows).
        indexes = [models.Index(fields=['reset', 'date'], name='campaign_day_reset_date')]


class Record(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=100, unique=True)
    team_uuid = models.UUIDField(db_index=True)
    team_name = models.CharField(max_length=120)
    employee_uuid = models.UUIDField(null=True, blank=True, db_index=True)
    employee_name = models.CharField(max_length=160, blank=True)
    date = models.DateField(db_index=True)
    version = models.PositiveIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class Order(Record):
    source = models.CharField(max_length=80)
    customer_name = models.CharField(max_length=160, blank=True)
    customer_phone = models.CharField(max_length=40, blank=True)
    customer_address = models.CharField(max_length=500, blank=True)
    processing = models.CharField(max_length=40)
    delivery = models.CharField(max_length=40, db_index=True)
    payment = models.CharField(max_length=40)
    waybill = models.CharField(max_length=100, blank=True, db_index=True)
    carrier = models.CharField(max_length=100, blank=True)
    cod_due = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    value = models.DecimalField(max_digits=18, decimal_places=2, null=True)


class OrderLine(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="lines")
    code = models.CharField(max_length=100)
    product = models.CharField(max_length=200)
    quantity = models.DecimalField(max_digits=12, decimal_places=2, null=True)
    unit_price = models.DecimalField(max_digits=18, decimal_places=2, null=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["order", "code"], name="crm_unique_order_line")]


class PerformanceSummary(Record):
    employee_code = models.CharField(max_length=100)
    personal_sales = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    clearance_target = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    clearance_sales = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    clearance_profit = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    clearance_cost = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    confirmed_at = models.DateTimeField(null=True)
    confirmed_by = models.UUIDField(null=True)
    confirmed_name = models.CharField(max_length=160, blank=True)
    source_batch = models.ForeignKey("ImportBatch", on_delete=models.PROTECT, null=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["team_uuid", "employee_uuid", "date"], name="crm_unique_performance_month")]


class AdCost(Record):
    platform = models.CharField(max_length=80)
    account = models.CharField(max_length=120)
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    note = models.CharField(max_length=500, blank=True)


class Settlement(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=100, unique=True)
    period = models.CharField(max_length=100)
    carrier = models.CharField(max_length=100)
    waybill = models.CharField(max_length=100, db_index=True)
    date = models.DateField(null=True, db_index=True)
    collected = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    shipping_fee = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    storage_fee = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    return_fee = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    other_fee = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    received = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    order = models.ForeignKey(Order, on_delete=models.PROTECT, null=True, related_name="settlements")
    confirmed_at = models.DateTimeField(null=True)
    confirmed_by = models.UUIDField(null=True)
    version = models.PositiveIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)


class ImportBatch(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kind = models.CharField(max_length=20)
    actor_uuid = models.UUIDField()
    filename = models.CharField(max_length=255)
    storage_key = models.CharField(max_length=100)
    sha256 = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    purged_at = models.DateTimeField(null=True)
    rows = models.JSONField(default=list)
    errors = models.JSONField(default=list)
    baseline = models.JSONField(default=dict)
    team_uuids = models.JSONField(default=list)
    committed_at = models.DateTimeField(null=True)
    version = models.PositiveIntegerField(default=1)
    result = models.JSONField(default=dict)


class CompanyOrderSource(models.Model):
    pricing = models.JSONField(default=dict)
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    fingerprint = models.CharField(max_length=64, unique=True)
    duplicate_key = models.CharField(max_length=64, db_index=True)
    batch = models.ForeignKey(ImportBatch, on_delete=models.PROTECT)
    row_number = models.PositiveIntegerField()
    team_uuid = models.UUIDField(db_index=True)
    employee_uuid = models.UUIDField(db_index=True)
    date = models.DateField(db_index=True)
    row = models.JSONField(default=dict)
    state = models.CharField(max_length=20, default='pending', db_index=True)
    order = models.OneToOneField(Order, on_delete=models.PROTECT, null=True, related_name='company_source')
    version = models.PositiveIntegerField(default=1)
    resolved_by = models.UUIDField(null=True)
    resolved_at = models.DateTimeField(null=True)
    reason = models.CharField(max_length=1000, blank=True)


class Audit(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    actor_uuid = models.UUIDField()
    action = models.CharField(max_length=60)
    kind = models.CharField(max_length=20)
    object_uuid = models.UUIDField(db_index=True)
    before = models.JSONField(default=dict)
    after = models.JSONField(default=dict)
    reason = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class SheetDay(models.Model):
    """One atomic published aggregate per business Team/day. No customer records."""
    team_uuid = models.UUIDField()
    date = models.DateField()
    batch = models.ForeignKey(ImportBatch, on_delete=models.PROTECT)
    people = models.JSONField(default=list)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["team_uuid", "date"], name="unique_sheet_team_day")]


class SheetCostSnapshot(models.Model):
    """Read-only imported CHI PHÍ detail; never replaces confirmed SheetDay totals."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(db_index=True)
    source = models.TextField()
    sha256 = models.CharField(max_length=64)
    observed_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)
    rows = models.JSONField(default=list)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["team_uuid", "sha256"], name="unique_sheet_cost_source")]


class WriteLock(models.Model):
    id = models.PositiveIntegerField(primary_key=True, default=1)


class FacebookAccount(models.Model):
    id = models.CharField(primary_key=True, max_length=80)
    name = models.CharField(max_length=255)
    currency = models.CharField(max_length=8)
    timezone = models.CharField(max_length=80)
    available = models.BooleanField(default=True)
    checked_at = models.DateTimeField(auto_now=True)


class FacebookFetch(models.Model):
    source_revision = models.CharField(max_length=64, blank=True)
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.ForeignKey(FacebookAccount, on_delete=models.PROTECT)
    account_name = models.CharField(max_length=255)
    currency = models.CharField(max_length=8)
    timezone = models.CharField(max_length=80)
    date_from = models.DateField()
    date_to = models.DateField()
    actor_uuid = models.UUIDField()
    status = models.CharField(max_length=20, default="queued")
    created_at = models.DateTimeField(auto_now_add=True)
    finished_at = models.DateTimeField(null=True)
    error_code = models.CharField(max_length=40, blank=True)
    total = models.DecimalField(max_digits=24, decimal_places=6, null=True)
    row_count = models.PositiveIntegerField(default=0)
    api_version = models.CharField(max_length=10, default="v26.0")

    class Meta:
        constraints = [models.UniqueConstraint(fields=["account"], condition=models.Q(status__in=["queued", "running"]), name="crm_facebook_one_active")]


class FacebookRow(models.Model):
    fetch = models.ForeignKey(FacebookFetch, on_delete=models.CASCADE, related_name="rows")
    campaign_id = models.CharField(max_length=80)
    campaign_name = models.TextField()
    date = models.DateField()
    spend = models.DecimalField(max_digits=24, decimal_places=6)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["fetch", "campaign_id", "date"], name="crm_facebook_snapshot_row")]


class CpqcPolicy(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(db_index=True)
    actor_uuid = models.UUIDField()
    date_from = models.DateField()
    date_to = models.DateField()
    rules = models.JSONField()
    evidence = models.TextField()
    inventory_complete = models.BooleanField(default=False)
    baseline = models.CharField(max_length=64)
    preview = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)
    committed_at = models.DateTimeField(null=True)


class WebcakeTestReceipt(models.Model):
    """Isolated test ledger. Never counted as a business Order or SheetDay."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    page_id = models.CharField(max_length=64)
    source_id = models.CharField(max_length=120)
    payload_hash = models.CharField(max_length=64)
    phone_hash = models.CharField(max_length=64)
    employee_uuid = models.UUIDField()
    team_uuid = models.UUIDField()
    date = models.DateField()
    state = models.CharField(max_length=20)
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    received_at = models.DateTimeField(auto_now_add=True)
    source_status = models.CharField(max_length=120, blank=True)
    business_hash = models.CharField(max_length=64, blank=True)
    evidence = models.JSONField(default=dict)
    reason = models.CharField(max_length=60, default='legacy_evidence_missing')
    rule_version = models.PositiveIntegerField(default=0)
    receive_count = models.PositiveIntegerField(default=1)
    last_received_at = models.DateTimeField(null=True)
    attempts = models.PositiveIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True, db_index=True)
    last_trace_id = models.CharField(max_length=64, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['page_id', 'source_id'], name='unique_webcake_test_source')]


class WebcakeHistoryRun(models.Model):
    """Explicit, resumable history reconciliation; rows are private staging."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(db_index=True)
    actor_uuid = models.UUIDField()
    organization_id = models.CharField(max_length=100)
    date_from = models.DateField()
    until = models.DateTimeField()
    state = models.CharField(max_length=24, default='queued', db_index=True)
    error_code = models.CharField(max_length=80, blank=True)
    credential_revision = models.CharField(max_length=64)
    next_page = models.PositiveIntegerField(default=1)
    expected = models.PositiveIntegerField(null=True)
    rows = models.JSONField(default=list)
    results = models.JSONField(default=list)
    import_cursor = models.PositiveIntegerField(default=0)
    # ADR-0105 (23/11): numbers chosen in "Webcake chưa gửi"; empty for a full-period history run.
    display_ids = models.JSONField(default=list, db_default=[], blank=True)
    # ADR-0107 (26/11): page-by-page read. page_counts None = read every page with submissions;
    # a dict = only pages whose Webcake submission count changed since the last automatic read.
    page_ids = models.JSONField(default=list, db_default=[], blank=True)
    page_cursor = models.PositiveIntegerField(default=0, db_default=0)
    page_counts = models.JSONField(null=True, blank=True)
    page_seen = models.JSONField(default=dict, db_default={}, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class PosConnection(models.Model):
    """ADR-0111 (28/11): a Team reads its LadiPage orders from Pancake POS. The account key lives in a private file
    (POS_KEYS_DIR), never in the database. Orders created from the day the key is saved count (user 28/11)."""
    team_uuid = models.UUIDField(primary_key=True)
    key_hint = models.CharField(max_length=8, blank=True)
    key_revision = models.CharField(max_length=64, blank=True)
    key_saved_at = models.DateTimeField(null=True, blank=True)
    shops_revision = models.CharField(max_length=64, blank=True)  # key_revision whose shops the worker listed
    shops_seen = models.JSONField(default=list, blank=True)  # shop ids the key reads
    only_ladipage = models.BooleanField(default=True)
    field_map = models.JSONField(default=dict, blank=True)  # {'ads': note field, 'product': …, 'link': …}
    confirmed_at = models.DateTimeField(null=True, blank=True)  # counting starts on this day (set when a shop is used)
    preview = models.JSONField(default=list, blank=True)  # one row per LadiPage page seen in POS, customer masked
    note_fields = models.JSONField(default=list, blank=True)  # note field NAMES seen (never values)
    last_error = models.CharField(max_length=80, blank=True)
    updated_by = models.UUIDField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)


class PosShop(models.Model):
    """One Pancake POS shop; it belongs to one Team at most (ADR-0111)."""
    shop_id = models.CharField(max_length=40, primary_key=True)
    team_uuid = models.UUIDField(null=True, blank=True, db_index=True)
    name = models.CharField(max_length=200, blank=True)
    currency = models.CharField(max_length=8, blank=True)
    enabled = models.BooleanField(default=False)
    cursor_until = models.DateTimeField(null=True, blank=True)
    last_started_at = models.DateTimeField(null=True, blank=True)
    last_ok_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=80, blank=True)
    orders_seen = models.PositiveIntegerField(default=0)
    key = models.ForeignKey('PosKey', null=True, blank=True, on_delete=models.SET_NULL, related_name='shops')  # the key that reads it
    updated_at = models.DateTimeField(auto_now=True)


class PosKey(models.Model):
    """User 01/12/2026: a Team may paste several Pancake POS account keys ("Thái 1", "Thái 2"); none overwrites
    another. The key itself is a private file named after `uuid` (POS_KEYS_DIR), never in the database. The first
    key of a Team keeps uuid = team_uuid, so the key saved before 01/12 (file <team>.json) needs no move."""
    uuid = models.UUIDField(primary_key=True)
    team_uuid = models.UUIDField(db_index=True)
    key_hint = models.CharField(max_length=8, blank=True)
    key_revision = models.CharField(max_length=64, blank=True)
    key_saved_at = models.DateTimeField(null=True, blank=True)
    shops_revision = models.CharField(max_length=64, blank=True)  # key_revision whose shops the worker listed
    shops_seen = models.JSONField(default=list, blank=True)
    counts_from = models.DateTimeField(null=True, blank=True)  # orders created from here on count (30 days back)
    last_error = models.CharField(max_length=80, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class WebcakeWorkspaceSweep(models.Model):
    """ADR-0107 (26/11): a Team's real Webcake workspace and the switch for reading orders of every page.
    The read key lives in a private file (WEBCAKE_SWEEP_KEYS_DIR), never in the database."""
    team_uuid = models.UUIDField(primary_key=True)
    webcake_org_id = models.CharField(max_length=100)
    enabled = models.BooleanField(default=False)
    key_hint = models.CharField(max_length=8, blank=True)
    key_revision = models.CharField(max_length=64, blank=True)
    key_saved_at = models.DateTimeField(null=True, blank=True)
    page_counts = models.JSONField(default=dict, blank=True)
    last_until = models.DateTimeField(null=True, blank=True)
    last_ok_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=80, blank=True)
    pages_seen = models.PositiveIntegerField(default=0)
    orders_added_on = models.DateField(null=True, blank=True)
    orders_added = models.PositiveIntegerField(default=0)
    updated_by = models.UUIDField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)


class WebcakeSalesReconciliation(models.Model):
    """Read-only source manifests and scoped completeness evidence, never money."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(db_index=True)
    actor_uuid = models.UUIDField()
    organization_id = models.CharField(max_length=100)
    date_from = models.DateField()
    until = models.DateTimeField()
    credential_revision = models.CharField(max_length=64)
    scope = models.JSONField(default=list)
    state = models.CharField(max_length=24, default='queued', db_index=True)
    error_code = models.CharField(max_length=80, blank=True)
    next_page = models.PositiveIntegerField(default=1)
    expected = models.PositiveIntegerField(null=True)
    rows = models.JSONField(default=list)
    verification = models.JSONField(default=list)
    evidence = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class WebcakeSyncState(models.Model):
    organization_id = models.CharField(max_length=100, primary_key=True)
    credential_revision = models.CharField(max_length=64, blank=True)
    state = models.CharField(max_length=30, default='pending')
    error_code = models.CharField(max_length=40, blank=True)
    last_success_at = models.DateTimeField(null=True)
    next_run_at = models.DateTimeField(null=True)
    failures = models.PositiveIntegerField(default=0)
    source_count = models.PositiveIntegerField(default=0)


class WebcakeSourceOrder(models.Model):
    organization_id = models.CharField(max_length=100)
    source_id = models.UUIDField()
    display_id = models.CharField(max_length=120, blank=True)
    page_name = models.CharField(max_length=500, blank=True)
    source_created_at = models.DateTimeField()
    source_updated_at = models.DateTimeField()
    amount = models.DecimalField(max_digits=24, decimal_places=6, null=True)
    currency = models.CharField(max_length=8, blank=True)
    known_test = models.BooleanField(default=False)
    details = models.JSONField(default=dict)
    # ADR-0094: 'facebook' / 'google' / '' read once from the Ladipage link; units filter on it.
    platform = models.CharField(max_length=10, blank=True, default='', db_default='', db_index=True)
    last_seen_at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=['organization_id', 'source_id'], name='webcake_source_order_unique')]


class WebcakeReportBinding(models.Model):
    attribution_key = models.CharField(max_length=64, blank=True, default='', db_default='')
    reporting_enabled = models.BooleanField(default=True)
    organization_id = models.CharField(max_length=100)
    page_id = models.UUIDField()
    employee_uuid = models.UUIDField()
    team_uuid = models.UUIDField()
    employee_code = models.CharField(max_length=100)
    date_from = models.DateField()
    new_orders_from = models.DateTimeField()
    price_mode = models.CharField(max_length=30)
    amount = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    currency = models.CharField(max_length=8)
    class Meta:
        constraints = [models.UniqueConstraint(fields=['organization_id','page_id','attribution_key'], name='webcake_report_binding_attribution_unique')]


class WebcakeReportOrder(models.Model):
    order = models.OneToOneField('Order', null=True, on_delete=models.PROTECT, related_name='webcake_report')
    source = models.OneToOneField(WebcakeSourceOrder, on_delete=models.PROTECT)
    binding = models.ForeignKey(WebcakeReportBinding, on_delete=models.PROTECT)
    date = models.DateField()
    state = models.CharField(max_length=24)
    reason = models.CharField(max_length=60)
    amount = models.DecimalField(max_digits=18, decimal_places=2, null=True)
    currency = models.CharField(max_length=8)
    business_hash = models.CharField(max_length=64)
    revision = models.PositiveIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)


class WebcakeWebhookInbox(models.Model):
    """Durable page-scoped delivery; retries never increment report totals."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    review_version = models.PositiveIntegerField(default=1)
    attribution = models.JSONField(default=dict, db_default={})
    attribution_decision = models.JSONField(default=dict, db_default={})
    review_decision = models.CharField(max_length=16, blank=True)
    duplicate_group = models.CharField(max_length=64, blank=True, db_index=True)
    normalized_phone = models.CharField(max_length=30, blank=True)
    product = models.CharField(max_length=200, blank=True)
    source_day = models.DateField(null=True)
    platform = models.CharField(max_length=10, blank=True, default='', db_default='', db_index=True)  # ADR-0094
    team_uuid = models.UUIDField(null=True, db_index=True)
    employee_uuid = models.UUIDField(null=True)
    blacklist_version = models.PositiveIntegerField(null=True)
    organization_id = models.CharField(max_length=100)
    page_id = models.UUIDField()
    display_id = models.CharField(max_length=120)
    payload = models.JSONField(default=dict)
    normalized = models.JSONField(default=dict)
    payload_hash = models.CharField(max_length=64)
    config_hash = models.CharField(max_length=64)
    state = models.CharField(max_length=24, default='pending')
    reason = models.CharField(max_length=60, default='received')
    receive_count = models.PositiveIntegerField(default=1)
    attempts = models.PositiveIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True, db_index=True)
    received_at = models.DateTimeField(auto_now_add=True)
    last_received_at = models.DateTimeField()
    processed_at = models.DateTimeField(null=True)
    last_trace_id = models.CharField(max_length=64, blank=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=['organization_id','page_id','display_id'], name='webcake_inbox_page_order_unique')]


class WebcakeDeliveryRejection(models.Model):
    """ADR-0105: one Webcake delivery the CRM refused (too large, bad key, invalid). Summary only, no customer data."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reason = models.CharField(max_length=24)  # too_large | bad_key | invalid_request
    http_status = models.PositiveSmallIntegerField()
    code = models.CharField(max_length=60, blank=True)
    size = models.PositiveIntegerField(default=0)
    page_id = models.UUIDField(null=True, blank=True)
    display_id = models.CharField(max_length=120, blank=True)
    placed_at = models.CharField(max_length=40, blank=True)  # Webcake inserted_at as sent
    organization_id = models.CharField(max_length=100, blank=True)
    team_uuid = models.UUIDField(null=True, blank=True, db_index=True)
    trace_id = models.CharField(max_length=64, blank=True)
    source = models.CharField(max_length=10)  # buffer | backend
    attempts = models.PositiveIntegerField(default=1)
    first_seen_at = models.DateTimeField(db_index=True)
    last_seen_at = models.DateTimeField()
    # 23/11: who sent it. Ads code from the form, page URL without query, ad/campaign IDs, the last 4 hex of the
    # SHA-256 of the key that was used (never the key), a matching CRM API configuration, and the field names sent.
    ads_code = models.CharField(max_length=40, blank=True, default='')
    location = models.CharField(max_length=500, blank=True, default='')
    ad_id = models.CharField(max_length=40, blank=True, default='')
    campaign_id = models.CharField(max_length=40, blank=True, default='')
    key_hint = models.CharField(max_length=12, blank=True, default='')
    key_config = models.CharField(max_length=120, blank=True, default='')
    fields = models.JSONField(default=list, blank=True)

    class Meta:
        indexes = [models.Index(fields=['page_id', 'display_id', 'reason'], name='webcake_rejection_order')]


class WebcakeWorkspace(models.Model):
    """ADR-0105 (23/11): display name of a Webcake workspace (Webcake only sends its numeric ID). Set by the CEO."""
    organization_id = models.CharField(max_length=100, primary_key=True)
    name = models.CharField(max_length=120)
    updated_by = models.UUIDField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)


class WebcakeDeliveryEvidence(models.Model):
    receipt = models.ForeignKey(WebcakeWebhookInbox, on_delete=models.PROTECT, related_name='deliveries')
    payload_hash = models.CharField(max_length=64)
    payload = models.JSONField(default=dict)
    received_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        constraints = [models.UniqueConstraint(fields=['receipt','payload_hash'],name='webcake_delivery_evidence_unique')]


class WebcakeAdsIdentity(models.Model):
    key = models.CharField(max_length=100, primary_key=True)
    evidence = models.JSONField(default=dict)
    expires_at = models.DateTimeField()


class WebcakeReviewBatch(models.Model):
    uuid = models.UUIDField(primary_key=True)
    actor_uuid = models.UUIDField()
    request_hash = models.CharField(max_length=64)
    result = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)


class WebcakeLock(models.Model):
    """Namespaced order/group locks; unrelated deliveries never share a lock."""
    key = models.CharField(max_length=180, primary_key=True)
class WebcakeEmployeeConnection(models.Model):
    """An employee-owned transport, independent of its secret and pages."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    key_digest = models.CharField(max_length=64, unique=True)
    enabled = models.BooleanField(default=True)
    organization_id = models.CharField(max_length=100)
    employee_uuid = models.UUIDField(null=True)
    team_uuid = models.UUIDField()
    policy = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)


class WebcakeConnectedPage(models.Model):
    page_id = models.UUIDField(primary_key=True)
    connection = models.ForeignKey(WebcakeEmployeeConnection, on_delete=models.PROTECT)
    config = models.JSONField(default=dict)
    name = models.CharField(max_length=200, blank=True)
    location = models.URLField(max_length=1500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_received_at = models.DateTimeField(auto_now=True)


class WebcakeApiConfiguration(models.Model):
    """Credential independent of employee ownership and historical report bindings."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    anchor = models.ForeignKey(WebcakeEmployeeConnection, on_delete=models.PROTECT)
    scope = models.CharField(max_length=12, choices=[('personal', 'Personal'), ('team', 'Team')])
    name = models.CharField(max_length=120)
    key_digest = models.CharField(max_length=64, unique=True)
    version = models.PositiveIntegerField(default=1)
    request_id = models.UUIDField(unique=True)
    created_by = models.UUIDField()
    date_from = models.DateField()
    deleted_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)


class WebcakePageApiEvidence(models.Model):
    page = models.ForeignKey(WebcakeConnectedPage, on_delete=models.PROTECT)
    configuration_id = models.CharField(max_length=80)
    first_received_at = models.DateTimeField()
    last_received_at = models.DateTimeField()
    receipt_count = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['page', 'configuration_id'], name='webcake_page_api_evidence_unique')]


class WebcakeUnresolvedDelivery(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    connection = models.ForeignKey(WebcakeEmployeeConnection, on_delete=models.PROTECT)
    fingerprint = models.CharField(max_length=64)
    payload = models.JSONField(default=dict)
    reason = models.CharField(max_length=80)
    receive_count = models.PositiveIntegerField(default=1)
    received_at = models.DateTimeField(auto_now_add=True)
    last_received_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['connection', 'fingerprint'], name='webcake_unresolved_delivery_unique')]


class ProductReference(models.Model):
    """Reporting identity only; does not own pricing or order acceptance."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(db_index=True)
    name = models.CharField(max_length=200)
    name_key = models.CharField(max_length=200)
    aliases = models.JSONField(default=list)
    version = models.PositiveIntegerField(default=1)
    evidence = models.JSONField(default=dict)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['team_uuid', 'name_key'], name='product_reference_team_key')]


# ADR-0091: Google Ads, read through each Team's MCC by the isolated google-ads-reader. ADR-0096 (phase 2):
# scheduled reads feed the GG unit of CPQC reports only (not Team totals or rankings). Facebook tables stay untouched.
class GoogleAdsConnection(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(unique=True)
    source_id = models.CharField(max_length=24, unique=True)
    source_revision = models.CharField(max_length=64, blank=True)
    mcc_id = models.CharField(max_length=10, blank=True)
    identity = models.CharField(max_length=160, blank=True)
    version = models.PositiveIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)
    # ADR-0096 (user 19/11/2026): the GG unit's own rate, VND per unit of the accounts' currency. Every Team
    # starts at 400; the Leader changes it or not. Unrelated to the FB unit and to any other Team.
    rate = models.DecimalField(max_digits=18, decimal_places=6, default=400)


class GoogleAdsMcc(models.Model):
    """ADR-0096 (user 20/11/2026, direction A): a Team reads several MCCs with its one key. An MCC belongs to at
    most one Team (unique), so no cost is counted twice; a removed MCC keeps its row (and its read history)."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    connection = models.ForeignKey(GoogleAdsConnection, on_delete=models.PROTECT, related_name='mccs')
    mcc_id = models.CharField(max_length=10, unique=True)
    name = models.CharField(max_length=80, blank=True)
    state = models.CharField(max_length=16, default='ok')  # ok | permission | not_read_only | error
    checked_at = models.DateTimeField(null=True, blank=True)
    added_at = models.DateTimeField(auto_now_add=True)
    removed_at = models.DateTimeField(null=True, blank=True)


class AdsCodeAlias(models.Model):
    """ADR-0096 (user 20/11/2026): the Ads code a campaign name starts with (TULT, DONGNT…) -> an ERP employee of the
    Team. User 26/11/2026 ("Đồng ý, làm đi"): each Team has its own code table, so two Teams may both use GIANG
    for two different people; inside one Team a code belongs to one person. Used by GG and FB."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField()
    code = models.CharField(max_length=20)
    employee_uuid = models.UUIDField()
    created_by = models.UUIDField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['team_uuid', 'code'], name='crm_ads_code_one_per_team')]


class AdsCodeFix(models.Model):
    """ADR-0118 (user 28/11/2026): a typo'd Ads code (THANHTT) counts as the right code (THANHNN) in its Team: GG/FB
    costs and form orders, past and future. Matched on the code only, never on a name. One level: `right` is never
    itself a corrected code."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField()
    wrong = models.CharField(max_length=20)
    right = models.CharField(max_length=20)
    created_by = models.UUIDField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['team_uuid', 'wrong'], name='crm_ads_code_fix_one_per_team')]


class GoogleAdsAccount(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    connection = models.ForeignKey(GoogleAdsConnection, on_delete=models.PROTECT, related_name='accounts')
    # The MCC this account is read through; an account seen under two MCCs stays one row (no double cost).
    mcc = models.ForeignKey(GoogleAdsMcc, null=True, blank=True, on_delete=models.SET_NULL, related_name='accounts')
    customer_id = models.CharField(max_length=10)
    name = models.CharField(max_length=255, blank=True)
    currency = models.CharField(max_length=8, blank=True)
    timezone = models.CharField(max_length=80, blank=True)
    manager = models.BooleanField(default=False)
    status = models.CharField(max_length=32, blank=True)
    available = models.BooleanField(default=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['connection', 'customer_id'], name='google_account_per_connection')]


class GoogleAdsCampaignDay(models.Model):
    """Preview snapshot: the last read of one account and day replaces the earlier one."""
    account = models.ForeignKey(GoogleAdsAccount, on_delete=models.PROTECT, related_name='days')
    campaign_id = models.CharField(max_length=20)
    name = models.CharField(max_length=255, blank=True)
    status = models.CharField(max_length=32, blank=True)
    date = models.DateField()
    cost_micros = models.BigIntegerField()
    currency = models.CharField(max_length=8, blank=True)
    source_revision = models.CharField(max_length=64)
    fetched_at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=['account', 'campaign_id', 'date'], name='google_campaign_day')]


class GoogleAdsSync(models.Model):
    """ADR-0096: one read of one Google account over a date range (scheduled slot or manual preview).
    A successful read replaces that account's days in the range; a failed one changes no cost row, so
    missing data never becomes zero. Reports treat a day as observed only when an `ok` read covered it."""
    account = models.ForeignKey(GoogleAdsAccount, on_delete=models.PROTECT, related_name='syncs')
    kind = models.CharField(max_length=10)  # schedule | preview
    slot = models.DateTimeField(null=True, blank=True)
    date_from = models.DateField()
    date_to = models.DateField()
    state = models.CharField(max_length=10)  # ok | error
    error_code = models.CharField(max_length=32, blank=True)
    operations = models.PositiveIntegerField(default=0)
    rows = models.PositiveIntegerField(default=0)
    started_at = models.DateTimeField()
    finished_at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=['account', 'slot'], condition=models.Q(kind='schedule'), name='google_sync_once_per_slot')]
        indexes = [models.Index(fields=['account', 'state', 'date_to'], name='google_sync_cover')]


class ManualAdCost(models.Model):
    """ADR-0112 (user 28/11/2026): an ad cost typed on the Quảng cáo table (agency, TikTok…). Counted in the person's
    CPQC like a synced row. A foreign amount keeps the month rate used when it was saved. Soft delete keeps history."""
    NOTES = ('AGENCY', 'TIKTOK', 'GOOGLE', 'KHÁC')
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(db_index=True)
    employee_uuid = models.UUIDField()
    date = models.DateField()
    product = models.CharField(max_length=200)
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    currency = models.CharField(max_length=8, default='VND')
    rate = models.DecimalField(max_digits=18, decimal_places=6, default=1)
    amount_vnd = models.DecimalField(max_digits=20, decimal_places=2)
    account_label = models.CharField(max_length=120, blank=True)
    note = models.CharField(max_length=12, default='AGENCY')
    created_by = models.UUIDField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_by = models.UUIDField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        indexes = [models.Index(fields=['team_uuid', 'date'], name='crm_manual_cost_team_day')]
        constraints = [models.CheckConstraint(condition=models.Q(amount__gt=0), name='crm_manual_cost_positive')]


class WebcakeSheetSource(models.Model):
    """ADR-0119 (user 01/12/2026): the Team's company order Sheet (one tab per month), read only, to add orders that
    Webcake made but never sent to the CRM (page without webhook, refused delivery). Webcake stays the main source."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(db_index=True)
    spreadsheet_id = models.CharField(max_length=100)
    gid = models.CharField(max_length=12, default='0')
    title = models.CharField(max_length=200, blank=True)
    enabled = models.BooleanField(default=True)
    created_by = models.UUIDField()
    created_at = models.DateTimeField(auto_now_add=True)
    last_read_at = models.DateTimeField(null=True, blank=True)
    last_ok_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=40, blank=True)
    rows_seen = models.PositiveIntegerField(default=0)
    added_on = models.DateField(null=True, blank=True)
    added_today = models.PositiveIntegerField(default=0)
    # User 02/12/2026: several Sheets per Team, each "Đơn hàng" (adds orders, ADR-0119) or "Chi phí" (kept for
    # comparison with the Facebook/Google API cost; never added to CPQC). ADR-0125 (03/12): "Danh sách đen" = the
    # Team's phone blacklist tab (column A), mirrored into TeamPhoneBlock.
    kind = models.CharField(max_length=16, default='orders',
                            choices=[('orders', 'Đơn hàng'), ('costs', 'Chi phí'), ('blacklist', 'Danh sách đen')])

    class Meta:
        constraints = [models.UniqueConstraint(fields=['team_uuid', 'spreadsheet_id', 'gid'], name='webcake_sheet_source_unique')]


class TeamPhoneBlock(models.Model):
    """ADR-0125 (user 03/12/2026): one blocked phone of one Team, mirrored from the Team's "Danh sách đen" Sheet.
    Only the match key is kept (webcake_blacklist.phone_key), never the number as typed. Applies to that Team only."""
    team_uuid = models.UUIDField(db_index=True)
    key = models.CharField(max_length=20)
    source = models.ForeignKey(WebcakeSheetSource, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')
    first_seen_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['team_uuid', 'key'], name='team_phone_block_unique')]


class ReportTab(models.Model):
    """ADR-0122 (user 02/12/2026): a report tab a Leader/CEO added by hand for a Team, beside the tabs made from ERP Ads
    staff: an Ads code (counted orders and cost of that code) or an ERP person of the Team of any job title."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(db_index=True)
    kind = models.CharField(max_length=10)  # code | employee
    value = models.CharField(max_length=64)
    created_by = models.UUIDField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['team_uuid', 'kind', 'value'], name='crm_report_tab_unique')]


class StaffPage(models.Model):
    """ADR-0139 (user 04/12/2026): a landing page (Webcake or LadiPage) a staff member or their Leader added by hand on
    "Page theo nhân sự". Its holder takes the Team's orders from that page that carry no Ads code at all, only those
    created after `held_since`. One holder per page per Team."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(db_index=True)
    employee_uuid = models.UUIDField()
    kind = models.CharField(max_length=10)  # webcake | ladipage
    page_key = models.CharField(max_length=600)  # host/path: lower-case host, no scheme, www, query or last slash
    held_since = models.DateTimeField()
    created_by = models.UUIDField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['team_uuid', 'page_key'], name='crm_staff_page_unique')]


class StaffPageHidden(models.Model):
    """ADR-0139: a page removed from one person's list on "Page theo nhân sự" ("Xóa"). Orders and sales stay; the page
    is not listed under that person again until it is added back."""
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    team_uuid = models.UUIDField(db_index=True)
    employee_uuid = models.UUIDField()
    page_key = models.CharField(max_length=600)
    created_by = models.UUIDField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['team_uuid', 'employee_uuid', 'page_key'], name='crm_staff_page_hidden_unique')]
