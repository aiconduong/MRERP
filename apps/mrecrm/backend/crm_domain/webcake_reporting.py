"""Published Webcake order totals, shared by Statistics and Ads ranking."""
import hashlib
import json
import uuid
from datetime import date
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo
from django.db.models import Sum, Count, Q, Case, When, F, Value, DecimalField
from .sales_amount import rate_config, sales_amount, webcake_shipping, vnd
from .models import WebcakeReportBinding, WebcakeReportOrder, WebcakeSourceOrder, Audit
from .report_publication import record_publication
from .sheet_metrics import summarize_report

ZONE = ZoneInfo('Asia/Ho_Chi_Minh')


def source_price(source, cfg):
    normalized = source.details.get('normalized')
    if normalized and normalized.get('version') == 'webcake-books-php-v1':
        from .webcake_form_mapping import money
        from .currencies import FOREIGN  # ADR-0108: any non-VND currency the books rule read
        return money(normalized.get('amount')) if normalized.get('currency') in FOREIGN else None
    if normalized and normalized.get('version') == 'webcake-selected-v1':
        from .webcake_form_mapping import money
        return money(normalized.get('amount')) if normalized.get('currency') == 'VND' else None
    # Currency fallback is explicitly verified for this bound page, never global.
    currency = source.currency or cfg.get('verified_page_currency', '')
    if currency != 'VND' or source.amount is None:
        return None
    try:
        raw = source.details.get('shipping_fee')
        if raw is None or isinstance(raw, bool):
            return None
        shipping = Decimal(str(raw))
        if not shipping.is_finite() or shipping < 0:
            return None
        if shipping and not cfg.get('total_includes_shipping_verified', False):
            return None  # Do not infer whether an unknown total includes shipping.
        price = source.amount - shipping
        if not price.is_finite() or price < 0 or price >= Decimal('1e16') or price != price.quantize(Decimal('.01')):
            return None
        return price
    except (InvalidOperation, ValueError, TypeError):
        return None


def period_bindings(team, period):
    """Include accepted backfill without moving the live receiver's cutover."""
    accepted=WebcakeReportOrder.objects.filter(date__in=period,state='accepted').values('binding_id')
    return WebcakeReportBinding.objects.filter(team_uuid=team,reporting_enabled=True).filter(
        Q(date_from__lte=period[-1]) | Q(pk__in=accepted))


def history_permits(run, source, c):
    if run is None:
        return False
    from .models import WebcakeHistoryRun
    from .webcake_sync import source_date
    # A payload flag alone must never bypass the cutover. Check persisted staging.
    states=['importing','done'] if c.get('report_binding',{}).get('attribution_key') else ['importing']
    fresh=WebcakeHistoryRun.objects.filter(pk=run.pk,state__in=states,organization_id=c['organization_id'],
                                         team_uuid=c['team_uuid']).first()
    if not fresh or fresh.expected is None or len(fresh.rows)!=fresh.expected:
        return False
    if (source.known_test or source.details.get('history_run_uuid')!=str(fresh.pk)
            or source.details.get('transport')!='webcake_api_history'):
        return False
    day=source.source_created_at.astimezone(ZONE).date()
    if day<fresh.date_from or source.source_created_at>fresh.until:
        return False
    return any(r['source_id']==str(source.source_id) and r['page_id']==c['report_binding']['page_id']
        and r['display_id']==source.display_id and source_date(r['created'])==source.source_created_at
        for r in fresh.rows)


def publish_orders(c, ctx, *, source_ids=None, history_run=None):
    cfg = c.get('report_binding')
    if not cfg:
        return
    uid, team = cfg['employee_uuid'], c['team_uuid']
    # ADR-0114: someone who left keeps the orders the form code gave them (evaluate() checks the leave day); a page
    # owner (no attribution_key) must still be a current member.
    people = ctx.get('employees',[]) + (ctx.get('former_employees',[]) if cfg.get('attribution_key') else [])
    from .ads_code_fix import code_person, person_code
    code = person_code(cfg.get('attribution_key'))
    # ADR-0122: the stand-in person of an unmapped Ads code of this Team (never a free-form UUID).
    stand_in = bool(code) and uid == code_person(team, code)
    if ctx.get('role') not in {'ceo','leader'} or not (stand_in or any(e['uuid']==uid and e['team_uuid']==team for e in people)):
        raise ValueError('report_mapping_not_authorized')
    mode = cfg['price_mode']
    if mode not in {'fixed_test','source'} or cfg['currency'] != 'VND':
        raise ValueError('report_price_not_confirmed')
    amount = Decimal(cfg['amount']) if mode == 'fixed_test' else None
    if amount is not None and (not amount.is_finite() or amount <= 0 or amount >= Decimal('1e16') or amount != amount.quantize(Decimal('.01'))):
        raise ValueError('invalid_report_price')
    from .webcake_sync import source_date
    values = dict(employee_uuid=uuid.UUID(uid), team_uuid=uuid.UUID(team),employee_code=cfg['employee_code'],
        date_from=date.fromisoformat(cfg['date_from']),new_orders_from=source_date(cfg['new_orders_from']),
        price_mode=mode,amount=amount,currency=cfg['currency'],reporting_enabled=cfg.get('reporting_enabled', True))
    binding, created = WebcakeReportBinding.objects.get_or_create(organization_id=c['organization_id'],
        page_id=uuid.UUID(cfg['page_id']),attribution_key=cfg.get('attribution_key',''),defaults=values)
    price_changed = False
    if not created and any(getattr(binding,k)!=v for k,v in values.items()):
        immutable = set(values) - {'price_mode', 'amount'}
        if (any(getattr(binding,k)!=values[k] for k in immutable)
                or binding.price_mode != 'fixed_test' or mode != 'source'
                or not cfg.get('replace_fixed_test_price')):
            raise ValueError('existing_report_binding_changed')
        before = {'price_mode': binding.price_mode, 'amount': str(binding.amount)}
        binding.price_mode, binding.amount = mode, None
        binding.save(update_fields=['price_mode','amount'])
        Audit.objects.create(actor_uuid=c['actor_uuid'], action='webcake_reporting.price_policy',
            kind='webcake_reporting', object_uuid=binding.page_id, before=before,
            after={'price_mode':'source','verified_page_currency':cfg.get('verified_page_currency','')})
        price_changed = True
    approved = set(cfg.get('include_source_ids', []))
    sources = WebcakeSourceOrder.objects.filter(organization_id=c['organization_id'])
    if source_ids is not None:
        sources=sources.filter(source_id__in=source_ids)
    for source in sources:
        d = source.details
        if d.get('page_id') != cfg['page_id']:
            continue
        historical=history_permits(history_run, source, c)
        if str(source.source_id) not in approved and (source.known_test or (source.source_created_at < binding.new_orders_from and not historical)):
            continue
        day = source.source_created_at.astimezone(ZONE).date()
        if day < binding.date_from and not historical:
            continue
        fingerprint = hashlib.sha256(json.dumps({k:d.get(k) for k in
            ['page_id','full_name','phone_number','inserted_at']},sort_keys=True).encode()).hexdigest()
        row = WebcakeReportOrder.objects.filter(source=source).first()
        price = amount if mode == 'fixed_test' else source_price(source, cfg)
        if price is not None and (not price.is_finite() or price < 0 or price >= Decimal('1e16') or price != price.quantize(Decimal('.01'))):
            price = None
        if row and price_changed and row.business_hash == fingerprint and row.binding_id == binding.pk and row.date == day:
            before_price = str(row.amount)
            row.amount = price; row.revision += 1
            row.save(update_fields=['amount','revision','updated_at'])
            Audit.objects.create(actor_uuid=c['actor_uuid'],action='webcake_reporting.source_price_correction',
                kind='webcake_reporting',object_uuid=source.source_id,
                before={'amount':before_price},after={'amount':str(price),'reason':'user_confirmed_source_price'})
            if row.state == 'accepted':
                record_publication('webcake',f'{source.source_id}:{row.revision}',day,day)
        before = {'state':row.state,'amount':str(row.amount),'reason':row.reason} if row else {}
        if row and (row.business_hash != fingerprint or row.binding_id != binding.pk or row.date != day or row.amount != price):
            if row.reason != 'content_conflict':
                row.reason='content_conflict'; row.save(update_fields=['reason','updated_at'])
                Audit.objects.create(actor_uuid=c['actor_uuid'],action='webcake_reporting.conflict',kind='webcake_reporting',
                    object_uuid=source.source_id,before=before,after={'reason':row.reason})
            continue
        if row and row.state == 'accepted':
            continue  # Processing/cancellation status does not subtract a submitted order.
        if d.get('is_draft') is True:
            state,reason='excluded','draft_form'
        elif (d.get('verified_form_submission') is True
              or (d.get('is_draft') is False and type(d.get('status')) is int and d['status']==0)
              or verified_history_submission(history_run,source,c)):
            state,reason='accepted','form_submitted'
        else:
            state,reason='pending','unknown_source_status'
        if row and row.state == state and row.reason == reason:
            continue
        if row is None:
            from .currencies import FOREIGN
            native_currency = source.currency if d.get('normalized', {}).get('version') == 'webcake-books-php-v1' and source.currency in FOREIGN else 'VND'
            row=WebcakeReportOrder(source=source,binding=binding,date=day,business_hash=fingerprint,amount=price,currency=native_currency)
        else:
            row.revision+=1
        row.state,row.reason=state,reason
        row.save()
        Audit.objects.create(actor_uuid=c['actor_uuid'],action='webcake_reporting.publish',kind='webcake_reporting',
            object_uuid=source.source_id,before=before,after={'state':state,'amount':str(price),'currency':row.currency,'revision':row.revision})
        if state == 'accepted':
            record_publication('webcake',f'{source.source_id}:{row.revision}',day,day)


def verified_history_submission(run, source, config):
    from .webcake_history_status import history_status_issue
    return history_status_issue(source.details) is None and history_permits(run,source,config)


def apply_report_sales(base, params, ctx, period, team):
    from .report_freshness import webcake_version
    version=webcake_version(ctx,team,period,params.get('employee'))
    bindings=period_bindings(team,period)
    employee = ctx['employee_uuid'] if (ctx['role']=='ads' and not ctx.get('team_read_access')) else params.get('employee')
    # ADR-0122: an order counted under an Ads code counts for whoever holds the code now (else the code's own row).
    from .ads_code_fix import sources_of, target_of
    if employee:
        bindings=bindings.filter(employee_uuid__in=sources_of(team,[employee]))
    bindings=list(bindings)
    if not bindings:
        return base
    from .sheet_metrics import person_refs
    people=person_refs(base['groups']['employee_uuid'])
    daily=base['groups']['employee_date']
    # ADR-0128: orders under a code no ERP profile holds count in the Team's "Chưa nhận diện" row (no person uuid).
    from .ads_code_fix import UNASSIGNED
    row_id=lambda r: UNASSIGNED if r.get('employee_uuid') is None and str(r.get('key','')).endswith('/'+UNASSIGNED) else r.get('employee_uuid')
    visible={row_id(p) for p in people}
    owner_of={b.pk:target_of(team,b.employee_uuid) for b in bindings}
    bindings=[b for b in bindings if owner_of[b.pk] in visible]
    if not bindings:
        return base
    from .request_memo import remember
    from .ads_units import selected_unit
    unit = selected_unit(ctx, team, params.get('unit'))  # user 20/11/2026: each unit's own PhP/VND box
    if unit:  # the product report reads the same orders as this table (product_report.sales_rows)
        from .ads_units import title_people
        base['sales_unit'] = {'unit': unit, 'google_staff': sorted(title_people(ctx, team, 'GG'))}
    rates = {month: dict(remember(('sales-rate', str(team), unit, month), lambda month=month: rate_config(team, month, unit)))
             for month in {str(d)[:7] for d in period}}
    fx = rates[str(period[0])[:7]]
    by_person={}
    for b in bindings:
        by_person.setdefault(owner_of[b.pk],[]).append(b)
    lookup = {}
    missing_fx = set()  # ADR-0108: an order currency with no rate box yet is reported, never guessed
    orders = WebcakeReportOrder.objects.filter(binding__in=bindings, date__in=period, state='accepted')
    if unit:  # user 01/12/2026 (ADR-0094): each table counts the orders of its own platform, inside this Team
        from .ads_units import report_order_unit
        orders = orders.filter(report_order_unit(ctx, team, unit))
    # Only the keys webcake_shipping reads: normalized.version, normalized.shipping, shipping_fee.
    # Decoding the whole `normalized` object per order cost ~0.2 s on EDU (23/11/2026). A missing
    # or non-object `normalized` yields version None, which takes the same shipping_fee branch.
    for row in orders.values('binding_id', 'date', 'amount', 'currency',
                             'source__details__normalized__version', 'source__details__normalized__shipping',
                             'source__details__shipping_fee').iterator(chunk_size=500):
        key = (owner_of[row['binding_id']], str(row['date']))
        cell = lookup.setdefault(key, {'orders': 0, 'priced': 0, 'sales': None})
        cell['orders'] += 1
        shipping = webcake_shipping({'normalized': {'version': row['source__details__normalized__version'],
                                                    'shipping': row['source__details__normalized__shipping']},
                                     'shipping_fee': row['source__details__shipping_fee']})
        native, complete = sales_amount(row['amount'], shipping)
        converted = vnd(native, row['currency'], rates[str(row['date'])[:7]])  # ADR-0108: any currency's box
        if converted is not None:
            cell['sales'] = (cell['sales'] or Decimal(0)) + converted
            cell['priced'] += int(complete)
        elif native is not None:
            missing_fx.add(row['currency'])
    overlaps = []
    for row in daily:
        owners=by_person.get(row_id(row),[])
        cell=lookup.get((row_id(row),row['date']))
        if not cell and not any(row['date']>=str(b.date_from) for b in owners):
            continue
        # A cutover date alone is not proof that a historical aggregate excludes
        # these orders. Preserve it until its overlap has been reconciled.
        if row.get('sales_origin') != 'webcake' and (row.get('value') is not None or row.get('count') is not None):
            if cell:
                row['sales_overlap_pending'] = True
                row['sales_scope_partial'] = True
                row['ratio_applicable'] = False
                overlaps.append({'employee_uuid':row['employee_uuid'], 'date':row['date'],
                                 'webhook_orders':cell['orders']})
            continue
        row['sales_origin'] = 'webcake'
        row['value']=str(cell['sales']) if cell and cell['sales'] is not None else None
        row['count']=cell['orders'] if cell else None
        row['sales_partial']=not cell or cell['priced']!=cell['orders']
        row['sales_scope_partial']=True
        from .report_ratios import daily_ratio_available
        row['ratio_scope'] = 'configured_sources'
        row['ratio_applicable'] = daily_ratio_available(row)
    from .sales_reconciliation import apply_evidence
    from .report_ratios import daily_ratio_available
    apply_evidence(daily, team, period)
    for row in daily:
        if row.get('sales_origin') != 'webcake':
            row['sales_reconciled'] = False
        if row.get('sales_reconciled') and row.get('sales_confirmed_zero'):
            row['sales_partial'] = False
        row['ratio_applicable'] = daily_ratio_available(row)
    result={**base,**summarize_report(daily,people,period,{team:True},base['source'])}
    result['webcake_sales']={'employees':[b.employee_code for b in bindings],
        'test_price':any(b.price_mode=='fixed_test' for b in bindings),'partial_scope':True}
    result['webcake_sales']['version']=version
    result['webcake_sales']['overlap_pending']=overlaps
    result['webcake_sales']['sales_fx']=dict(fx)
    result['sales_fx']=dict(fx)
    result['definitions']=('CPQC từ Facebook · Đơn/doanh số Webcake từ ngày chuyển nguồn của nhân sự; các dòng còn lại giữ nguồn hiện có. Chỉ gồm trang đã kết nối. '
        f"Doanh số VND gồm tiền hàng + ship · Tỷ giá 1 PHP = {fx['rate']} VND ({fx['checked_on']}).")
    if missing_fx:
        result['issues'] = sorted(set(result.get('issues') or []) | {
            f'Chưa có tỷ giá {c} → VND cho tháng này; doanh số bằng {c} chưa được tính. CEO/Kế toán nhập ở ô tỷ giá.' for c in missing_fx})
    return result
