"""Explicitly bound pull order -> isolated test ledger; no business sales writes."""
import uuid
from decimal import Decimal
from django.db import transaction
from django.utils import timezone
from .models import WebcakeTestReceipt, WriteLock
from .webcake_test import normalize, audit


def apply_pilot(c, received, ctx):
    binding = c.get('sales_pilot')
    if not binding:
        return
    sid = uuid.UUID(binding['source_uuid'])
    source = received.get(sid)
    if source is None:
        return  # Missing source is not proof of deletion or acceptance.
    d = source['details']
    if (not source['known_test'] or d.get('page_id') != binding['page_id'] or
            source['display_id'] != binding['display_id']):
        raise ValueError('pilot_source_mismatch')
    if (ctx.get('role') not in {'ceo', 'leader'} or not any(
            e['uuid'] == binding['employee_uuid'] and e['team_uuid'] == c['team_uuid']
            for e in ctx.get('employees', []))):
        raise ValueError('pilot_permission_denied')
    amount = Decimal(binding['amount'])
    if binding['currency'] != 'VND' or not amount.is_finite() or amount <= 0:
        raise ValueError('pilot_invalid_price')
    pc = {**binding, 'team_uuid': c['team_uuid'], 'actor_uuid': c['actor_uuid']}
    payload = {'display_id': source['display_id'], 'inserted_at': source['source_created_at'].isoformat(),
               'location': binding['location'], 'status': str(d.get('status', '')),
               'full_name': d.get('full_name'), 'phone_number': d.get('phone_number')}
    display, status, day, phone_hash, business_hash, fingerprint = normalize(payload, pc, check_window=False)
    complete = d.get('is_draft') is False and type(d.get('status')) is int and d['status'] == 0
    source_key = {'organization_id': c['organization_id'], 'source_uuid': str(sid)}
    with transaction.atomic():
        WriteLock.objects.select_for_update().get(pk=2)
        row = WebcakeTestReceipt.objects.filter(page_id=binding['page_id'], source_id=display).first()
        if row:
            before = {'state': row.state, 'reason': row.reason}
            bound = row.evidence.get('pull_source')
            recovery = binding.get('legacy_recovery', {})
            identity_ok = row.business_hash == business_hash or (
                not row.business_hash and str(row.pk) == recovery.get('receipt_uuid') and
                row.payload_hash == recovery.get('payload_hash') and business_hash == recovery.get('business_hash'))
            conflict = (not identity_ok or (bound and bound != source_key) or
                str(row.employee_uuid) != binding['employee_uuid'] or str(row.team_uuid) != c['team_uuid'] or
                row.date != day or row.amount != amount or row.reason == 'content_conflict')
            if conflict or (row.state == 'accepted' and not complete):
                row.reason, row.next_attempt_at = 'content_conflict', None
                row.save(update_fields=['reason', 'next_attempt_at'])
                audit(row, c['actor_uuid'], 'pull_conflict', before, **source_key)
                return
        else:
            before = {}
            row = WebcakeTestReceipt(page_id=binding['page_id'], source_id=display, payload_hash=fingerprint,
                employee_uuid=binding['employee_uuid'], team_uuid=c['team_uuid'], date=day,
                amount=amount, state='pending', phone_hash=phone_hash)
        duplicate = bool(row.pk and not row._state.adding)
        row.business_hash, row.phone_hash, row.source_status = business_hash, phone_hash, status
        row.evidence = {**row.evidence, 'actor_uuid': c['actor_uuid'], 'pull_source': source_key,
            'completed': complete, 'is_draft': d.get('is_draft'), 'contract_version': 'pull-test-v1',
            'price_source': 'server_test_price', 'currency': binding['currency'],
            'pull_count': row.evidence.get('pull_count', 0) + 1,
            'pulled_at': timezone.now().isoformat()}
        row.rule_version, row.next_attempt_at = 3, None
        if row.state != 'accepted':
            if d.get('is_draft') is True:
                row.state, row.reason = 'excluded', 'draft_form'
            elif not complete:
                row.state, row.reason = 'pending', 'unknown_source_status'
            elif WebcakeTestReceipt.objects.filter(page_id=row.page_id, phone_hash=phone_hash,
                    date=day, state='accepted').exclude(pk=row.pk).exists():
                row.state, row.reason = 'pending', 'suspected_duplicate'
            else:
                row.state, row.reason = 'accepted', 'pull_form_completed'
        row.save()
        audit(row, c['actor_uuid'], 'pull_verified', before, state=row.state, reason=row.reason,
              source_status=status, duplicate=duplicate, amount=str(amount), currency=binding['currency'], **source_key)
