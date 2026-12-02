"""Explicit Ads field contract; no inference from page/customer names."""
from django.db import transaction
from django.utils import timezone
from .models import WebcakeConnectedPage, WebcakeWebhookInbox, WebcakeReportBinding, Audit
from .webcake_blacklist import lock


def ads_code(payload):
    fields = payload.get('fields')
    if not isinstance(fields, dict):
        return '', None
    radio = fields.get('radio')
    containers = [fields] + ([radio] if isinstance(radio, dict) else [])
    codes = set()
    for container in containers:
        # 25/11: Trend forms call the Ads code field "marketer".
        for key in ('radio_input_3', 'ads', 'marketer'):
            value = container.get(key)
            if value in (None, ''):
                continue
            if not isinstance(value, str) or len(value) > 100:
                return '', 'invalid_ads_code'
            if value.strip():
                codes.add(value.strip().upper())
    if len(codes) > 1:
        return '', 'conflicting_ads_code'
    return next(iter(codes), ''), None


@transaction.atomic
def attach_unassigned(page_id, owner, ctx, code):
    """Attach only an unbooked page; replay existing inbox without forging delivery."""
    from .webcake_teams import require_team
    from .webcake_dynamic import effective_config
    from .webcake_webhook import binding_hash
    require_team(ctx, owner.team_uuid, True)
    if not any(e['uuid'] == str(owner.employee_uuid) and e['team_uuid'] == str(owner.team_uuid)
               and e.get('webcake_eligible') is True for e in ctx.get('employees', [])):
        return 'ads_owner_unavailable'
    lock('webcake-owner:' + owner.organization_id + ':' + str(owner.employee_uuid))
    lock('webcake-page:' + str(page_id))
    page = WebcakeConnectedPage.objects.select_for_update().select_related('connection').get(pk=page_id)
    if (page.connection.organization_id != owner.organization_id
            or page.connection.team_uuid != owner.team_uuid):
        return 'page_owner_conflict'
    if page.connection.employee_uuid:
        return None if page.connection_id == owner.pk else 'page_owner_conflict'
    if WebcakeReportBinding.objects.filter(organization_id=owner.organization_id, page_id=page_id).exists():
        return 'page_owner_conflict'
    receipts = WebcakeWebhookInbox.objects.filter(organization_id=owner.organization_id, page_id=page_id)
    if receipts.exclude(state='pending', employee_uuid=None).exists():
        return 'page_owner_conflict'
    for payload in receipts.values_list('payload', flat=True):
        previous, error = ads_code(payload)
        if error or (previous and previous != code):
            return 'page_ads_code_conflict'
    page.connection = owner
    page.config['report_binding'].update(employee_uuid=str(owner.employee_uuid), employee_code=code)
    page.config.update(require_owner_eligible=True, auto_ads_code=code)
    page.config.pop('team_receiver', None)
    page.save(update_fields=['connection', 'config'])
    policy = effective_config(page)
    resumed = receipts.filter(state='pending', employee_uuid=None, reason__in=['', 'unassigned_employee']).update(
        employee_uuid=owner.employee_uuid, config_hash=binding_hash(policy), next_attempt_at=timezone.now())
    Audit.objects.create(actor_uuid=ctx['employee_uuid'], action='webcake.page_auto_allocated', kind='webcake',
        object_uuid=page.pk, before={'employee_uuid':None},
        after={'employee_uuid':str(owner.employee_uuid), 'ads_code':code, 'resumed':resumed})
    return None


def recover_unassigned(team, *, apply=False):
    from collections import Counter
    from .webcake_shared_ads import team_owner
    from .webcake_sync import authorize
    result = Counter()
    pages = WebcakeConnectedPage.objects.filter(connection__team_uuid=team, connection__employee_uuid=None)
    for page in pages.select_related('connection').order_by('page_id'):
        rows = list(WebcakeWebhookInbox.objects.filter(page_id=page.pk, state='pending',
                    employee_uuid=None, reason='unassigned_employee').values_list('payload', flat=True))
        if not rows:
            continue
        codes, errors = set(), set()
        for payload in rows:
            code, error = ads_code(payload)
            if code: codes.add(code)
            if error: errors.add(error)
        if errors or len(codes) != 1:
            result['conflict_or_missing'] += len(rows)
            continue
        code = next(iter(codes))
        if not apply:
            result['candidate_receipts'] += len(rows)
            result['candidate_pages'] += 1
            continue
        # Permission is refreshed before each page, not trusted from a prior run.
        ctx = authorize(page.connection.policy)
        with transaction.atomic():
            owner, reason = team_owner(page.connection, code, {
                'new_employee_report_from':page.config['report_binding']['date_from']})
            if not reason:
                reason = attach_unassigned(page.pk, owner, ctx, code)
            result[reason or 'resumed'] += len(rows)
    return dict(result)


CUSTOMER_KEYS = ('name', 'phone', 'address', 'note', 'email', 'mail', 'comment', 'message', 'discount', 'country',
                 'province', 'district', 'commune', 'city', 'ward', 'zip', 'bill', 'shipping')


def codes_in_any_field(payload, codes):
    """25/11 (user: "Sửa cả 4"): a new Team may name the Ads code field anything ("marketer", "mkt"...).
    Return the known codes of the Team that some form field holds EXACTLY (case/spacing ignored).
    Free text such as "Buy 1 PCS = 599 PHP" never equals a code, so it is never read as one."""
    fields = payload.get('fields')
    if not isinstance(fields, dict) or not codes:
        return set()
    wanted = {' '.join(str(c).upper().split()) for c in codes if str(c).strip()}
    found = set()
    containers = [fields] + [v for v in fields.values() if isinstance(v, dict)]
    for container in containers:
        for key, value in container.items():
            # Never read what the customer typed about themselves (name, phone, address, note...).
            if any(word in str(key).lower() for word in CUSTOMER_KEYS):
                continue
            if isinstance(value, str) and len(value) <= 100:
                text = ' '.join(value.upper().split())
                if text in wanted:
                    found.add(text)
    return found
