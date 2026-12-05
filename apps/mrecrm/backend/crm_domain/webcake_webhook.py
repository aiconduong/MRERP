"""Authenticated Webcake form deliveries into the normal report ledger.

The provider's page + display_id is the business identity. A delivery is durable
before acknowledgement. No login credential or upstream API call is required.
"""
import hashlib
import json
import re
import uuid
from datetime import timedelta
from decimal import Decimal, InvalidOperation
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from .models import Audit, WriteLock, WebcakeWebhookInbox, WebcakeSourceOrder, WebcakeReportOrder
from .webcake_blacklist import lock, normalize_phone
from .webcake_review import identity, gate, project, later_duplicate, blacklisted, AUTO_EXCLUDED
from .webcake_customer import customer_data, customer_issue
from .currencies import FOREIGN
from .combo_price_v1 import CURRENCIES


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


UNFILLED = re.compile(r'\s*\{\{\s*[\w.]*\s*\}\}\s*')


def from_json_template(payload):
    """Webcake "Trường tùy chỉnh JSON" (user 27/11/2026): a quoted {{x}} arrives as text. Give the values back the
    types the field list sends, so a JSON-mode order reads exactly like the same order sent the old way."""
    for key, value in list(payload.items()):
        if not isinstance(value, str):
            continue
        if value == '' and key in {'fields', 'variations'} or UNFILLED.fullmatch(value):
            payload.pop(key)  # nothing filled in: same as the field list leaving it out
        elif key in {'fields', 'variations'}:
            try:
                parsed = json.loads(value)
            except ValueError:
                continue  # left as text: validate_fields refuses it
            if isinstance(parsed, (dict, list)):
                payload[key] = parsed
        elif key == 'is_draft' and value.strip().lower() in {'true', 'false'}:
            payload[key] = value.strip().lower() == 'true'
        elif key == 'status' and re.fullmatch(r'-?[0-9]{1,6}', value.strip()):
            payload[key] = int(value)
    return payload


def binding_hash(c):
    return digest({k:c.get(k) for k in ('organization_id','actor_uuid','team_uuid','report_binding','product')})


def page_configs(config):
    if config.get('dynamic_webhook_connections') is True:
        from .webcake_dynamic import page_configs as dynamic_pages
        return dynamic_pages(config)
    """Explicit server bindings only; never infer the owner from form fields."""
    root = config['report_webhook']
    base = {k:v for k,v in root.items() if k != 'additional_pages'}
    return [base] + [{**base, **page} for page in root.get('additional_pages', [])]


def for_page(config, page_id):
    matches = [c for c in page_configs(config) if c['report_binding']['page_id'] == str(page_id)]
    return matches[0] if len(matches) == 1 else None


def same_field(key,left,right):
    if key in {'total_price','shipping_fee'} and left is not None and right is not None:
        try:
            return not isinstance(left,bool) and not isinstance(right,bool) and Decimal(str(left))==Decimal(str(right))
        except InvalidOperation:
            return False
    return left==right


def only_ads_differs(old, new):
    """True when two payloads differ only in the form's Ads code (fields.radio.ads)."""
    def without(payload):
        fields = dict((payload or {}).get('fields') or {})
        fields['radio'] = {k: v for k, v in dict(fields.get('radio') or {}).items() if k != 'ads'}
        return fields
    return without(old) == without(new)


def receive(request, config, data=None):
    try:
        return _receive(request,config,data)
    except ValidationError as exc:
        data=data if isinstance(data,dict) else request.data if isinstance(request.data,dict) else {}
        Audit.objects.create(actor_uuid=config['report_webhook']['actor_uuid'],action='webcake_webhook.rejected',kind='webcake_webhook',
            object_uuid=uuid.uuid4(),before={},after={'code':str(exc.detail.get('code','invalid_payload')),
                'field_types':{k:type(data[k]).__name__ for k in ('display_id','inserted_at','status','total_price','shipping_fee','location') if k in data}})
        raise


@transaction.atomic
def _receive(request, config, data=None):
    data = request.data if data is None else data
    if not isinstance(data, dict):
        raise ValidationError({'code': 'invalid_body'})
    fields = {'display_id','inserted_at','location','status','full_name','phone_number','total_price','shipping_fee','currency','is_draft'}
    dynamic = config.get('dynamic_webhook_connections') is True
    if dynamic:
        fields |= {'page_id', 'page_name', 'product', 'combo', 'variations', 'fields', 'source_platform'}
    payload = from_json_template({k:v for k,v in data.items() if k in fields})
    if payload.get('status') == 'pos_canceled' and getattr(request, 'pos_source', False) is not True:
        payload.pop('status')  # ADR-0134: only CRM's own POS reader says an order was canceled on POS
    if any(isinstance(v, (dict,list)) or (isinstance(v,str) and len(v)>1500) for k,v in payload.items() if k not in {'variations','fields'}):
        raise ValidationError({'code': 'invalid_field_type'})
    if 'variations' in payload and len(json.dumps(payload['variations'])) > 8000:
        raise ValidationError({'code': 'invalid_field_type'})
    if 'fields' in payload:
        from .webcake_form_mapping import validate_fields
        try: validate_fields(payload['fields'])
        except ValueError: raise ValidationError({'code':'invalid_extended_fields'}) from None
    display = payload.get('display_id')
    if isinstance(display,bool) or not re.fullmatch(r'[0-9]{1,120}', str(display)):
        raise ValidationError({'code': 'invalid_order_id'})
    display = str(int(display))
    if dynamic:
        from .webcake_dynamic import resolve
        c, held = resolve(config, payload)
        if held is not None: return held
    else:
        location = urlsplit(str(payload.get('location','')))
        matches = [candidate for candidate in page_configs(config)
            if candidate.get('enabled') and location.scheme == 'https'
            and location.netloc == urlsplit(candidate['location']).netloc
            and location.path.rstrip('/') == urlsplit(candidate['location']).path.rstrip('/')]
        if len(matches) != 1:
            raise ValidationError({'code': 'wrong_page'})
        c = matches[0]
    payload['display_id'] = display
    trace = request.headers.get('X-Request-ID','')
    if not re.fullmatch('[a-zA-Z0-9-]{1,64}',trace):
        trace = uuid.uuid4().hex
    now = timezone.now()
    fingerprint = digest(payload)
    ident = identity(c, payload)
    if not ident:
        ident = {'team_uuid':c['team_uuid'], 'employee_uuid':c['report_binding']['employee_uuid']}
    with transaction.atomic():
        if ident.get('duplicate_group'): lock('group:'+ident['duplicate_group'])
        lock('identity:'+digest([c['organization_id'],c['report_binding']['page_id'],display]))
        row = WebcakeWebhookInbox.objects.select_for_update().filter(organization_id=c['organization_id'],page_id=c['report_binding']['page_id'],display_id=display).first()
        duplicate = row is not None
        if row is None:
            row = WebcakeWebhookInbox(organization_id=c['organization_id'],page_id=c['report_binding']['page_id'],display_id=display,
                payload=payload,payload_hash=fingerprint,config_hash=binding_hash(c),next_attempt_at=now,**ident)
            from .ads_platform import platform_of
            row.platform = platform_of(payload.get('location'))  # ADR-0094
            from .webcake_order_attribution import enabled
            if dynamic and enabled(): row.attribution={'version':1}
            if c.get('form_mapping'):
                from .webcake_form_mapping import normalize
                # Persist classification before ACK so another pending receipt
                # can compare explicit product evidence before publication.
                row.normalized = normalize(payload, c['form_mapping'])
        else:
            from .models import WebcakeDeliveryEvidence
            WebcakeDeliveryEvidence.objects.get_or_create(receipt=row,payload_hash=row.payload_hash,defaults={'payload':row.payload})
            row.receive_count += 1
            # Processing status changes are not a second order. A contradictory
            # price, date or customer must never silently overwrite booked money.
            business = fields - {'status','is_draft','location','page_id','page_name'}
            if not c.get('dynamic_page'): business -= {'product', 'combo', 'variations'}
            # A new transport mapping may add absent fields to a pending receipt.
            # Never replace an existing selection, customer, date or amount.
            changes = [k for k in business if not same_field(k,row.payload.get(k),payload.get(k))]
            enrichment = all(
                k in {'fields','product','currency','combo'} and row.payload.get(k) in (None,'',k)
                and payload.get(k) not in (None,'',k) for k in changes)
            # ADR-0111 (user 02/12/2026, "Sửa 2 lỗi đơn POS"): POS is where the order lives. A re-read that fills the
            # package in (first read had only the Ads code) or a sale that changed it (Buy 1 -> Buy 2) is the order,
            # not a conflict: while no money is counted and no reviewer decided, the newest POS version is used and
            # the order is checked again (an automatic exclusion of the older version too). Money already counted
            # still never changes silently. Only CRM's own POS reader sets pos_source; a webhook cannot.
            pos_update = (bool(changes) and getattr(request, 'pos_source', False) is True
                          and row.state != 'accepted' and not row.review_decision)
            # ADR-0130: a counted POS order read again whose only change is the Ads code the POS marketer now gives keeps
            # the person it was counted for (never a conflict, never moved silently); the stored version stays.
            counted_code_only = (getattr(request, 'pos_source', False) is True and row.state == 'accepted'
                                 and changes == ['fields'] and only_ads_differs(row.payload, payload))
            if counted_code_only:
                pass
            elif changes and not enrichment and not pos_update:
                row.reason='content_conflict'; row.next_attempt_at=None
            elif pos_update or row.state not in {'accepted','excluded'} and not row.review_decision:
                if pos_update:
                    Audit.objects.create(actor_uuid=c['actor_uuid'],action='webcake_webhook.pos_updated',kind='webcake',object_uuid=row.pk,
                        before={'payload_hash':row.payload_hash,'state':row.state,'reason':row.reason},
                        after={'payload_hash':fingerprint,'fields':sorted(changes)})
                    row.reason='received'
                elif enrichment and changes:
                    Audit.objects.create(actor_uuid=c['actor_uuid'],action='webcake_webhook.enriched',kind='webcake',object_uuid=row.pk,
                        before={'payload_hash':row.payload_hash},after={'payload_hash':fingerprint,'fields':changes})
                row.payload=payload; row.payload_hash=fingerprint
                for key,value in ident.items(): setattr(row,key,value)
                if row.reason!='content_conflict': row.state='pending'
                row.next_attempt_at=now if row.reason!='content_conflict' else None
        row.last_received_at=now; row.last_trace_id=trace; row.save()
        from .models import WebcakeDeliveryEvidence
        WebcakeDeliveryEvidence.objects.get_or_create(receipt=row,payload_hash=fingerprint,defaults={'payload':payload})
        if dynamic:
            from .webcake_api_configurations import record_delivery
            record_delivery(config, row.page_id, now)
        Audit.objects.create(actor_uuid=c['actor_uuid'],action='webcake_webhook.received',kind='webcake_webhook',object_uuid=row.uuid,
            before={},after={'duplicate':duplicate,'trace_id':trace,'receive_count':row.receive_count,'reason':row.reason,
                'transport_mode':'shared_ads_pilot' if config.get('_shared_ads_pilot') else 'existing_connection'})
    return Response({'received':True,'receipt_id':str(row.pk),'duplicate':duplicate,'state':row.state,'reason':row.reason,'trace_id':trace},status=200 if duplicate else 202)


def process_one(pk, config):
    from .webcake_sync import authorize
    from .webcake_reporting import publish_orders
    receipt = WebcakeWebhookInbox.objects.get(pk=pk)
    if receipt.state in {'accepted','excluded'}: return
    page_id = receipt.page_id
    c = for_page(config, page_id)
    if not c or not c.get('enabled') or not c.get('publish_enabled'):
        return
    if not receipt.attribution and c['report_binding'].get('employee_uuid') is None:
        WebcakeWebhookInbox.objects.filter(pk=pk, state='pending',employee_uuid=None).update(reason='unassigned_employee',next_attempt_at=None)
        return
    # Network permission check outside the database transaction.
    try:
        ctx = authorize(c)
        if not receipt.attribution and not any(e['uuid']==c['report_binding']['employee_uuid'] and e['team_uuid']==c['team_uuid']
                   and (not c.get('require_owner_eligible') or e.get('webcake_eligible') is True) for e in ctx.get('employees',[])):
            raise ValueError('permission_denied')
        permission_error = None
    except Exception as exc:
        permission_error = 'permission_denied' if isinstance(exc,ValueError) or getattr(exc,'code',None) in (401,403) or str(exc)=='permission_denied' else 'erp_unavailable'
        ctx = None
    evidence = None
    ads_error = None
    if receipt.attribution and ctx:
        from .webcake_order_attribution import evaluate
        evidence = evaluate(receipt,c,ctx)
    with transaction.atomic():
        initial = WebcakeWebhookInbox.objects.get(pk=pk)
        current_identity = identity(c, initial.payload)
        group = current_identity.get('duplicate_group') or initial.duplicate_group
        # Serialize customer/day publication across pages; product evidence is
        # checked separately, so different products do not block one another.
        if current_identity.get('normalized_phone') and current_identity.get('source_day'):
            import hashlib
            customer_day = hashlib.sha256((initial.organization_id + '|' + current_identity['normalized_phone'] + '|' + str(current_identity['source_day'])).encode()).hexdigest()
            lock('customer-day:'+customer_day)
        if group: lock('group:'+group)
        row = WebcakeWebhookInbox.objects.select_for_update().get(pk=pk)
        if row.state=='accepted' or row.reason=='content_conflict' or not row.next_attempt_at or row.next_attempt_at>timezone.now():
            return
        row.attempts += 1; row.next_attempt_at=None
        row.processed_at=timezone.now()
        from .webcake_test import config as current_config
        if binding_hash(c)!=row.config_hash or for_page(current_config(), row.page_id)!=c:
            row.reason='configuration_changed';row.save();return
        if permission_error:
            row.reason=permission_error
            if permission_error=='erp_unavailable':
                row.next_attempt_at=retry_at(row.attempts)
            row.save(); return
        if row.attribution:
            if receipt.payload_hash != row.payload_hash:
                row.next_attempt_at=retry_at(row.attempts);row.save();return
            from .webcake_order_attribution import policy_for
            row.attribution=evidence
            resolved=policy_for(row,c,ctx,evidence)
            # ADR-0085: an unidentified order still goes through the drop rules (phone,
            # product, blacklist, repeat) before it waits for a reviewer to choose the employee.
            ads_error=None if resolved else evidence.get('error')
            if resolved:
                c=resolved
                current_identity=identity(c,row.payload)
        if not c.get('verified_form_submitted'):
            row.reason='form_contract_unverified'; row.save(); return
        if str(row.page_id)!=c['report_binding']['page_id'] or row.organization_id!=c['organization_id']:
            row.reason='configuration_changed'; row.save(); return
        d=customer_data(row.payload)
        for key,value in current_identity.items(): setattr(row,key,value)
        if row.payload.get('status') == 'pos_canceled':
            # ADR-0134 (user 04/12/2026): canceled on POS before it was counted: no revenue, nobody checks it.
            auto_exclude(row, c, 'pos_canceled'); return
        normalized = None
        mapping = c.get('form_mapping')
        if not mapping and c.get('dynamic_page') and d.get('currency') in FOREIGN:
            # 25/11 (user: "Sửa cả 4"): a Team without a price file reads choices the generic way.
            # ADR-0108: any non-VND page currency (MYR, THB…), the same rule for every Team.
            from .webcake_team_mapping import default_policy
            mapping = default_policy(c.get('team_uuid'), d.get('currency'))
        if mapping:
            from .webcake_form_mapping import normalize
            previous = row.normalized
            normalized = normalize(d, mapping)
            if mapping.get('default') and normalized.get('reason'):
                # Generic reading was not sure: hold as "Team chưa có cấu hình giá" and retry; never drop.
                normalized['reason'] = 'team_mapping_unavailable'
            override = previous.get('manual_override')
            if (override and override.get('payload_hash') == row.payload_hash
                    and override.get('currency', 'VND') == normalized['currency']
                    and override.get('config_hash','') == normalized.get('config_hash','')
                    and normalized['currency'] in CURRENCIES):
                normalized.update(amount=override['amount'],shipping=override['shipping'],price_source='manual',manual_override=override)
                if normalized.get('reason') in {'team_mapping_unavailable', 'price_needs_confirmation'}:
                    # ADR-0108: the CEO/accountant's confirmed price releases an order the generic reading held.
                    from .webcake_form_mapping import selected_fields
                    chosen = normalized.get('combo') or next((v for p, v in selected_fields(d) if '=' in v), '')
                    label = re.sub(r'\s+', ' ', str(chosen).split('=', 1)[0]).strip()[:200]
                    normalized['product'] = normalized.get('product') or label
                    normalized['reason'] = '' if normalized['product'] else 'missing_product_mapping'
            row.normalized = normalized
            # 02/12/2026: Thái Lan orders of several books (Thai + English titles) named more than 200 characters and
            # every save failed (173 orders stuck at processing_retry). The column keeps 200; normalized keeps all.
            row.product = str(normalized['product'] or '')[:200]
            if not row.product: row.duplicate_group = ''
            elif not row.duplicate_group and normalized.get('price_source') == 'manual' and row.normalized_phone and row.source_day:
                # ADR-0108: the product named by a confirmed price gets the same repeat key identity() would give it.
                import hashlib
                row.duplicate_group = hashlib.sha256(f'{c["organization_id"]}|{row.normalized_phone}|{str(normalized["product"]).strip().casefold()}|{row.source_day}'.encode()).hexdigest()
        if customer_phone_invalid(row.payload):
            auto_exclude(row, c, 'invalid_phone_auto_excluded'); return
        issue = customer_issue(row.payload)
        if issue:
            row.reason=issue;row.save();return
        if d.get('is_draft') is True or 'draft' in str(d.get('status','')).lower():
            row.state='excluded';row.reason='draft_form';row.save();return
        if normalized and normalized.get('reason') == 'book_selection_missing' and not normalized.get('selection_unread'):
            auto_exclude(row, c, 'no_product_auto_excluded'); return
        if ads_error:
            if row.normalized_phone and blacklisted(row):
                auto_exclude(row, c, 'phone_blacklisted'); return
            if row.duplicate_group and later_duplicate(row):
                auto_exclude(row, c, 'duplicate_auto_excluded'); return
            # ADR-0098 (user, 19/11): the employee left the form's Ads code empty, so nobody gets the
            # order, exactly as in the Sheet. An unknown code keeps retrying hourly (ERP may add it).
            if evidence is not None and not evidence.get('radio_code') and not evidence.get('radio'):
                auto_exclude(row, c, 'ads_code_missing_excluded'); return
            hold_unidentified(row, ads_error); return
        held_bare = normalized.get('reason') == 'currency_unverified' if normalized else bool(c.get('dynamic_page'))
        if held_bare and not str(d.get('currency') or '').strip() and bare_repeat(row):
            # User 02/12/2026: the package-less repeat of a submission (no price, no currency) is not a second order.
            auto_exclude(row, c, 'duplicate_auto_excluded'); return
        if normalized and normalized.get('reason') in {'unsupported_currency','currency_unverified','currency_conflict','team_mapping_unavailable'}:
            row.reason=normalized['reason']
            if row.reason == 'team_mapping_unavailable':
                row.next_attempt_at=retry_at(row.attempts)
            else:
                # 25/11: once the currency/price setup exists the order flows in by itself.
                row.next_attempt_at=slow_retry(row.attempts)
            row.save();return
        if not normalized and c.get('dynamic_page') and d.get('currency') != 'VND':
            row.reason='currency_unverified' if not d.get('currency') else 'unsupported_currency'
            row.next_attempt_at=slow_retry(row.attempts)
            row.save();return
        try:
            created=parse_datetime(d.get('inserted_at',''))
            if created is None: raise ValueError()
            if timezone.is_naive(created): created=created.replace(tzinfo=ZoneInfo(c['source_timezone']))
            amount=None
            if d.get('total_price') not in (None,''):
                if normalized:
                    from .webcake_form_mapping import money
                    amount=money(d['total_price'])
                    if amount is None: normalized['warnings'].append('invalid_structured_price')
                else:
                    amount=Decimal(str(d['total_price']))
                    if isinstance(d['total_price'],bool) or not amount.is_finite() or amount<0 or amount>=Decimal('1e16') or amount!=amount.quantize(Decimal('.01')): raise ValueError()
            if created>timezone.now()+timedelta(minutes=5): raise ValueError()
        except (KeyError,TypeError,ValueError,InvalidOperation):
            row.reason='invalid_date_or_price';row.save();return
        old=list(WebcakeSourceOrder.objects.filter(organization_id=c['organization_id'],display_id=row.display_id,details__page_id=str(row.page_id)))
        if len(old)>1:
            row.reason='ambiguous_order_identity';row.save();return
        source=old[0] if old else None
        # Previously accepted orders keep their result when the policy is enabled.
        booked = WebcakeReportOrder.objects.filter(source=source,state='accepted').first() if source else None
        if booked and row.attribution:
            # The source may have arrived by history before this webhook.
            row.state='accepted';row.reason=booked.reason;row.employee_uuid=booked.binding.employee_uuid
            row.review_version+=1;row.save();return
        if row.attribution and not booked:
            # ADR-0085: a repeat is dropped whoever ran the ad; a blacklisted phone is never kept waiting.
            if row.duplicate_group and later_duplicate(row):
                auto_exclude(row, c, 'duplicate_auto_excluded'); return
            if not resolved:
                if blacklisted(row):
                    auto_exclude(row, c, 'phone_blacklisted'); return
                row.reason='ads_mismatch'
                row.review_version+=1;row.save();return
        if not booked and not gate(row):
            row.review_version+=1;row.processed_at=timezone.now();row.save()
            Audit.objects.create(actor_uuid=c['actor_uuid'],action='webcake_webhook.decision',kind='webcake',object_uuid=row.pk,
                before={},after={'state':row.state,'reason':row.reason,'blacklist_version':row.blacklist_version})
            if row.state=='excluded' and row.reason in AUTO_EXCLUDED: review_note(row, c)
            return
        if source and (source.source_created_at!=created or source.amount!=amount):
            row.reason='content_conflict';row.save();return
        if source:
            if any(str(source.details.get(k) or '').strip()!=str(d.get(k) or '').strip() for k in ('full_name','phone_number')):
                row.reason='content_conflict';row.save();return
            # Keep the original source representation: its existing fingerprint
            # and report row remain unchanged when the transport is switched.
            details=dict(source.details)
        else:
            details={k:d.get(k) for k in ('full_name','phone_number','inserted_at','status','shipping_fee','currency')}
            details['page_id']=str(row.page_id)
            if row.payload.get('source_platform'):
                details['source_platform']=str(row.payload['source_platform'])[:20]  # ADR-0109: LadiPage
            source=WebcakeSourceOrder(organization_id=c['organization_id'],source_id=uuid.uuid5(uuid.NAMESPACE_URL,
                f"webcake-order:{c['organization_id']}:{row.page_id}:{row.display_id}"),display_id=row.display_id,
                source_created_at=created,source_updated_at=created,amount=amount,currency=d.get('currency') or '')
        # This is evidence from the verified Form Submitted configuration, not
        # an invented provider order/payment/delivery status.
        if not row.attribution.get('history_run'): details['verified_form_submission']=True
        if normalized:
            details['normalized'] = normalized
            source.currency = normalized['currency']
        details['location']=d.get('location', c['location']) if c.get('dynamic_page') else c['location']
        if c.get('dynamic_page') and d.get('page_name'):
            source.page_name = str(d['page_name'])[:200]
        if d.get('shipping_fee') is not None: details['shipping_fee']=d['shipping_fee']
        if not source.platform:
            from .ads_platform import platform_of
            source.platform = row.platform or platform_of(d.get('location'))  # ADR-0094
        source.details=details;source.last_seen_at=timezone.now();source.save()
        history_run=None
        if row.attribution.get('history_run'):
            from .models import WebcakeHistoryRun
            history_run=WebcakeHistoryRun.objects.filter(pk=row.attribution['history_run'],organization_id=c['organization_id'],team_uuid=c['team_uuid']).first()
        publish_orders(c,ctx,source_ids=[source.source_id],history_run=history_run)
        report=WebcakeReportOrder.objects.filter(source=source).first()
        if report: project(report, ctx, row.product, c['location'])
        row.state=report.state if report else 'pending'
        row.reason=report.reason if report else 'outside_binding_window'
        if report and report.amount is None: row.reason='price_needs_confirmation'
        row.review_version+=1;row.processed_at=timezone.now();row.save()
        Audit.objects.create(actor_uuid=c['actor_uuid'],action='webcake_webhook.processed',kind='webcake_webhook',object_uuid=row.uuid,
            before={},after={'state':row.state,'reason':row.reason,'source_id':str(source.source_id),'trace_id':row.last_trace_id})


def customer_phone_invalid(payload):
    """Missing or malformed customer phone (format, too few or too many digits), or an obvious fake.

    ADR-0098 (19/11): a number whose last nine digits are one repeated digit (999999999) or a plain
    run (123456789) is a test/fake entry; the Sheet never counts it either."""
    from .webcake_blacklist import normalize_phone
    try:
        number = normalize_phone(customer_data(payload)['phone_number'])
    except ValueError:
        return True
    tail = number[-9:]
    return len(set(tail)) == 1 or tail in {'123456789', '987654321'}


def hold_unidentified(row, error):
    # Ads lookups that keep failing (no account access, unknown owner) re-query Meta at
    # most hourly; a reviewer can choose the employee or retry at once from review.
    row.reason=error;row.next_attempt_at=retry_at(row.attempts,cap=3600);row.save()


def review_note(row, c):
    """History entry of an automatic drop, shown with reviewer decisions (ADR-0085)."""
    Audit.objects.create(actor_uuid=c['actor_uuid'],action='webcake.review',kind='webcake',object_uuid=row.pk,
        before={},after={'decision':'auto_exclude','reason_code':row.reason,'auto':True,'version':row.review_version},
        reason=AUTO_EXCLUDED[row.reason])


def bare_repeat(row, minutes=10):
    """User 02/12/2026 ("Loại trùng, giữ 7 đơn"): LadiPage sometimes sends one submission twice, once with the package
    (price and currency) and once with only the Ads code. A receipt with no currency is that bare repeat when the same
    phone sent a receipt with a currency on the same page within minutes; a bare order alone still waits for review.
    Minutes count on the customer's submission time (inserted_at), never on CRM's receipt time (a backfill receives
    orders of different days in the same minute)."""
    def submitted(payload):
        when = parse_datetime(str((payload or {}).get('inserted_at') or ''))
        return when if when is None or timezone.is_aware(when) else when.replace(tzinfo=ZoneInfo('UTC'))
    mine = submitted(row.payload)
    if not row.normalized_phone or mine is None:
        return False
    near = WebcakeWebhookInbox.objects.filter(team_uuid=row.team_uuid, page_id=row.page_id,
                                              normalized_phone=row.normalized_phone).exclude(pk=row.pk)
    for payload in near.values_list('payload', flat=True)[:50]:
        other = submitted(payload) if isinstance(payload, dict) and str(payload.get('currency') or '').strip() else None
        if other is not None and abs((other - mine).total_seconds()) <= minutes * 60:
            return True
    return False


def auto_exclude(row, c, reason):
    """ADR-0085: not recorded and no revenue; the receipt and its evidence stay for audit."""
    row.state,row.reason,row.next_attempt_at='excluded',reason,None
    row.review_version+=1;row.processed_at=timezone.now();row.save()
    Audit.objects.create(actor_uuid=c['actor_uuid'],action='webcake_webhook.decision',kind='webcake',object_uuid=row.pk,
        before={},after={'state':row.state,'reason':row.reason,'auto':True,'blacklist_version':row.blacklist_version})
    review_note(row, c)


def slow_retry(attempts):
    # 25/11: setup the order waits for (price file, currency rate) may arrive days later. Hourly for two days,
    # then daily, so a THB/MYR order never spins forever.
    return timezone.now() + timedelta(hours=1 if attempts < 48 else 24)


def retry_at(attempts, cap=900):
    # Temporary outages remain recoverable; cap both delay and exponent.
    # Permanent business/permission holds do not enter this retry path.
    return timezone.now() + timedelta(seconds=min(30 * 2 ** min(max(attempts - 1, 0), 7), cap))


def process_pending(config):
    if not config.get('report_webhook'):
        return 0
    configured=page_configs(config)
    pages=[c['report_binding']['page_id'] for c in configured if c.get('enabled') and c.get('publish_enabled')]
    policies={}
    for policy in configured:
        key=str(policy['report_binding']['page_id'])
        policies[key]=None if key in policies else policy
    candidates=list(WebcakeWebhookInbox.objects.filter(page_id__in=pages,state='pending',next_attempt_at__lte=timezone.now()).order_by('next_attempt_at','pk')[:200])
    from .webcake_order_attribution import prefetch_ads,cached_priority
    from .models import WebcakeAdsIdentity
    from .webcake_sync import authorize
    allowed=[];contexts={}
    for row in candidates:
        if not row.attribution:continue
        policy=policies.get(str(row.page_id))
        if not policy or not policy.get('enabled') or not policy.get('publish_enabled'):continue
        key=(policy.get('actor_uuid'),policy.get('team_uuid'))
        if key not in contexts:
            try:authorize(policy);contexts[key]=True
            except Exception:contexts[key]=False
        if contexts[key]:allowed.append(row)
    cache={x.key:x.evidence for x in WebcakeAdsIdentity.objects.filter(expires_at__gt=timezone.now())}
    # 28/11/2026: a Team without a Facebook ad account in CRM never asks Facebook (has_facebook_source), so its
    # receipts are ready at once instead of waiting behind lookups that can only fail.
    from .webcake_order_attribution import has_facebook_source
    sources={}
    def readable(row):
        team=str((policies.get(str(row.page_id)) or {}).get('team_uuid') or '')
        if team not in sources: sources[team]=has_facebook_source(team)
        return sources[team]
    def priority(row):
        return cached_priority(row,cache) if row.attribution and readable(row) else 0
    allowed=[row for row in allowed if readable(row)]
    # Drain verified receipts before waiting for another slow metadata batch.
    ready=[row for row in candidates if priority(row)==0]
    if ready:
        candidates=ready
    else:
        prefetch_ads(allowed)
        cache={x.key:x.evidence for x in WebcakeAdsIdentity.objects.filter(expires_at__gt=timezone.now())}
    candidates.sort(key=priority)
    selected=[];uncached=0
    for row in candidates:
        if priority(row)==2:
            if uncached:continue
            uncached+=1
        selected.append(row.pk)
        if len(selected)==20:break
    ids=selected
    for pk in ids:
        try:
            process_one(pk,config)
        except Exception:
            # process_one's transaction rolled back. Isolate this receipt so
            # another employee's delivery can still progress. Never log payload.
            with transaction.atomic():
                row = WebcakeWebhookInbox.objects.select_for_update().get(pk=pk)
                if (row.state == 'pending' and row.next_attempt_at
                        and row.next_attempt_at <= timezone.now()):
                    row.attempts += 1
                    row.reason = 'processing_retry'
                    row.next_attempt_at = retry_at(row.attempts)
                    row.save(update_fields=['attempts', 'reason', 'next_attempt_at'])
    return len(ids)
