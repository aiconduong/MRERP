"""Per-receipt Ads evidence. Never changes a page owner or an accepted order."""
import os
import re
from copy import deepcopy
from datetime import timedelta
from urllib.parse import parse_qs, urlsplit
from django.utils import timezone
from .models import WebcakeAdsIdentity, CampaignAccount, CampaignRecognition
from .reader_client import MetaClient, MetaError
from .webcake_attribution import ads_code


def enabled():
    return os.getenv('WEBCAKE_ADS_ATTRIBUTION_ENABLED', '0') == '1'


def ids(payload):
    """Only documented URL slots; never interpret a campaign name as an ID."""
    try:
        query = parse_qs(urlsplit(str(payload.get('location') or '')).query, keep_blank_values=True, max_num_fields=100)
    except ValueError:
        raise MetaError('invalid_data') from None
    result = {}
    for kind, keys in [('ad', ('ad_id','utm_content')), ('campaign', ('campaign_id','utm_id','utm_campaign'))]:
        values = set()
        for key in keys:
            for value in query.get(key, []):
                if not value: continue
                if re.fullmatch(r'\d{1,40}', value): values.add(value)
                # Legacy text UTM campaigns/content are names, not IDs.
                elif key in {'ad_id','campaign_id','utm_id'} or '{{' in value:
                    raise MetaError('invalid_data')
        if len(values) > 1: raise MetaError('invalid_data')
        if values: result[kind] = values.pop()
    return result


def lookup(query):
    key = 'ad:'+query['ad'] if query.get('ad') else 'campaign:'+query['campaign']
    cached = WebcakeAdsIdentity.objects.filter(pk=key,expires_at__gt=timezone.now()).first()
    if cached:
        data = cached.evidence
        if data.get('error'): raise MetaError(data['error'])
    else:
        try:
            data = MetaClient().call('ads-identity',query).get('data')
        except MetaError as exc:
            WebcakeAdsIdentity.objects.update_or_create(key=key,defaults={'evidence':{'error':exc.code},'expires_at':timezone.now()+timedelta(minutes=5)})
            raise
        if not isinstance(data,dict) or any(not isinstance(data.get(k),str) for k in ('ad_id','campaign_id','account_id','campaign_name')):
            raise MetaError('invalid_data')
        if not re.fullmatch(r'act_\d{1,40}',data['account_id']): raise MetaError('invalid_data')
        if query.get('ad',data['ad_id']) != data['ad_id'] or query.get('campaign',data['campaign_id']) != data['campaign_id']: raise MetaError('invalid_data')
        WebcakeAdsIdentity.objects.update_or_create(key=key,defaults={'evidence':data,'expires_at':timezone.now()+timedelta(hours=1)})
    if query.get('ad',data['ad_id']) != data['ad_id'] or query.get('campaign',data['campaign_id']) != data['campaign_id']:
        raise MetaError('invalid_data')
    return data


def cached_ads(query, team, refs):
    """The ad's person from a reading already cached (never a new Facebook call); None when unknown."""
    from .campaigns import recognizable
    key = 'ad:'+query['ad'] if query.get('ad') else 'campaign:'+query['campaign']
    cached = WebcakeAdsIdentity.objects.filter(pk=key, expires_at__gt=timezone.now()).first()
    data = cached.evidence if cached else None
    if not isinstance(data, dict) or data.get('error') or not isinstance(data.get('campaign_name'), str):
        return None
    if not CampaignAccount.objects.filter(account_id=data.get('account_id'), connection__team_uuid=team, available=True).exists():
        return None
    matches = {e['uuid']: e for e in refs if recognizable(data['campaign_name'], [e])}
    person = next(iter(matches.values())) if len(matches) == 1 else None
    return {**data, 'uuid': person['uuid'], 'code': person['code'], 'name': person['name']} if person else None


def company_code(ctx, code):
    """True when the code names someone anywhere in the company (any Team's ERP code or Ads code table)."""
    code = ' '.join(str(code or '').upper().split())
    people = list(ctx.get('employees', [])) + list(ctx.get('former_employees', [])) + list(ctx.get('performance_employees', []))
    if any(' '.join(str(e.get('code') or '').upper().split()) == code for e in people):
        return True
    from django.db import connection
    with connection.cursor() as cursor:  # raw read: the pinned webhook-worker image predates the model
        cursor.execute('SELECT 1 FROM crm_domain_adscodealias WHERE UPPER(code) = %s LIMIT 1', [code])
        return cursor.fetchone() is not None


# ADR-0122: holds of an order whose form code names nobody of the Team; the order is counted under the code instead.
CODE_HOLDS = frozenset({'radio_identity_unverified', 'ads_identity_unverified', 'ads_account_outside_team',
                        'ads_lookup_invalid_data', 'ads_lookup_permission'})


def has_facebook_source(team):
    """28/11/2026: a Team with no Facebook ad account in CRM cannot read its ads (Trend: every lookup was refused and
    1,300 orders waited). Its form Ads code decides at once (ADR-0098); Facebook is never asked for it."""
    return bool(team) and CampaignAccount.objects.filter(connection__team_uuid=team, available=True).exists()


def prefetch_ads(receipts):
    """One bounded metadata read for repeated Ad IDs; no attribution decisions."""
    wanted=[]
    for row in receipts:
        try:query=ids(row.payload)
        except MetaError:continue
        if query.get('ad') and query['ad'] not in wanted:wanted.append(query['ad'])
    cached=set(WebcakeAdsIdentity.objects.filter(key__in=['ad:'+x for x in wanted],expires_at__gt=timezone.now()).values_list('key',flat=True))
    wanted=[x for x in wanted if 'ad:'+x not in cached][:20]
    if not wanted:return
    try:
        result=MetaClient().call('ads-identities',{'ads':','.join(wanted)})
        data=result.get('data');errors=result.get('errors',[])
        if not isinstance(data,list) or not isinstance(errors,list):raise MetaError('invalid_data')
        found={}
        for item in data:
            if (not isinstance(item,dict) or any(not isinstance(item.get(k),str) for k in ('ad_id','campaign_id','account_id','campaign_name'))
                    or item['ad_id'] not in wanted or item['ad_id'] in found
                    or not re.fullmatch(r'\d{1,40}',item['campaign_id']) or not re.fullmatch(r'act_\d{1,40}',item['account_id'])):
                raise MetaError('invalid_data')
            found[item['ad_id']]={k:item[k] for k in ('ad_id','campaign_id','account_id','campaign_name')}
        for item in errors:
            if (not isinstance(item,dict) or item.get('ad_id') not in wanted or item['ad_id'] in found
                    or item.get('code') not in {'permission','invalid_data','rate_limit','network','timeout','token'}):raise MetaError('invalid_data')
            found[item['ad_id']]={'error':item['code']}
        if set(found)!=set(wanted):raise MetaError('invalid_data')
    except MetaError as exc:
        # An old reader or malformed batch may still work through the existing
        # single-ID path. Quota/transport failures must not trigger 20 more calls.
        if exc.code not in {'rate_limit','network','timeout','token','permission'}:return
        found={ad:{'error':exc.code} for ad in wanted}
    for ad,evidence in found.items():
        ttl=timedelta(minutes=5) if evidence.get('error') else timedelta(hours=1)
        WebcakeAdsIdentity.objects.update_or_create(key='ad:'+ad,defaults={'evidence':evidence,'expires_at':timezone.now()+ttl})


def cached_priority(row, cache):
    # ADR-0122: an order with a form Ads code never waits for Facebook (the code decides), so it is ready at once.
    code, error = ads_code(row.payload)
    if code and not error:return 0
    try:query=ids(row.payload)
    except MetaError:return 1
    if not query:return 0
    key='ad:'+query['ad'] if query.get('ad') else 'campaign:'+query['campaign']
    if key not in cache:return 2
    return 1 if cache[key].get('error') else 0


def references(ctx, team):
    from .campaign_identity import source_references
    # ADR-0114 (user 28/11): an ERP profile is enough, with or without an ERP login (DONGNT/MRE089 had none); HR may
    # open the login later. People who left are included with their leave day: evaluate() keeps only their orders up
    # to that day (ADR-0102 rule for costs). Never another Team's profile.
    eligible = [e for e in ctx.get('employees',[]) if str(e.get('team_uuid'))==str(team)]
    current = {str(e['uuid']) for e in eligible}
    eligible += [e for e in ctx.get('former_employees',[]) if str(e.get('team_uuid'))==str(team) and str(e.get('uuid')) not in current]
    # CPQC recognizes campaigns by the Ads code in performance_employees (e.g.
    # DUONGEDU for MRE078). Add that code only for already eligible people, and
    # never a code that maps to more than one employee.
    by_uuid = {str(e['uuid']): e for e in eligible}
    owners = {}
    for p in ctx.get('performance_employees', []):
        code = ' '.join(str(p.get('code') or '').upper().split())
        if code: owners.setdefault(code, set()).add(str(p.get('uuid')))
    # 25/11 (user: "Có, nhận luôn"): the Team's CRM Google Ads code list (ADR-0096) also names the person,
    # e.g. Trend forms say TULT. Same rule: only eligible people of this Team, never a shared code.
    # Raw read: the pinned webhook-worker image (19/11) predates the AdsCodeAlias model; the table exists.
    from uuid import UUID
    from django.db import connection
    with connection.cursor() as cursor:
        # 32-hex form matches both PostgreSQL uuid and SQLite char(32) storage.
        cursor.execute('SELECT code, employee_uuid FROM crm_domain_adscodealias WHERE team_uuid = %s', [UUID(str(team)).hex])
        aliases = cursor.fetchall()
    for code, uuid in aliases:
        code = ' '.join(str(code or '').upper().split())
        if code: owners.setdefault(code, set()).add(str(UUID(str(uuid))))
    known = {(str(e['uuid']), ' '.join(e['code'].upper().split())) for e in eligible}
    extra = [{**by_uuid[uuid], 'code': code} for code, uuids in owners.items() if len(uuids) == 1
             for uuid in uuids if uuid in by_uuid and (uuid, code) not in known]
    return source_references(eligible + extra)


def order_day(payload, source_timezone='UTC'):
    """The order's day in Vietnam time (ERP leave days are Vietnam days), as 'YYYY-MM-DD'."""
    from zoneinfo import ZoneInfo
    from django.utils.dateparse import parse_datetime
    try:
        moment = parse_datetime(str(payload.get('inserted_at') or ''))
    except ValueError:
        return None
    if not moment:
        return None
    if timezone.is_naive(moment):
        moment = moment.replace(tzinfo=ZoneInfo(source_timezone or 'UTC'))  # same rule as publishing the order
    return moment.astimezone(ZoneInfo('Asia/Ho_Chi_Minh')).date().isoformat()


def evaluate(row, c, ctx):
    from .campaigns import recognizable
    evidence = {'version':1, 'payload_hash':row.payload_hash, 'radio_code':'', 'radio':None, 'ads':None, 'flags':[]}
    if row.attribution.get('history_run'):evidence['history_run']=row.attribution['history_run']
    refs = references(ctx,c['team_uuid'])
    code, error = ads_code(row.payload)
    if code and not error:
        from .ads_code_fix import canonical_code
        code = canonical_code(c['team_uuid'], code)  # ADR-0118: a typo'd form code reads as the right code
    if not code and not error:
        # 25/11: the Ads code may sit in a field name CRM has never seen; accept only an exact Team code.
        from .webcake_attribution import codes_in_any_field
        found = codes_in_any_field(row.payload, [e['code'] for e in refs])
        if len(found) == 1:
            code = next(iter(found)); evidence['code_field'] = 'other'
        elif len(found) > 1:
            # Two codes: a code WAS chosen, so hold for review (never drop as "missing").
            code, error = '/'.join(sorted(found)), 'conflicting_ads_code'
    evidence['radio_code'] = code or ''
    radio = {e['uuid']:e for e in refs if e['code'].strip().upper()==code}
    if not code and not error:
        # ADR-0139 (user 04/12/2026: "Mã Ads trước, page sau"): an order with no Ads code at all goes to the person who
        # holds its page by hand on "Page theo nhân sự", for orders created after the page was added.
        from .staff_pages import page_holder
        holder = page_holder(c['team_uuid'], row.payload, c.get('source_timezone'))
        match = [e for e in refs if str(e['uuid']) == holder] if holder else []
        if match:
            radio = {match[0]['uuid']: match[0]}
            evidence['page_holder'] = holder
    if not error and len(radio)==1:
        person=next(iter(radio.values()))
        evidence['radio']={'uuid':person['uuid'],'code':person['code'],'name':person['name']}
    try:
        query = ids(row.payload)
        evidence['ids']=query
        if query and evidence['radio']:
            # ADR-0098/ADR-0122: the form code already names the person; Facebook never decides or holds the order.
            # A reading already in the cache still flags an ad of someone else (ads_mismatch).
            cached = cached_ads(query, c['team_uuid'], refs)
            if cached: evidence['ads'] = cached
        elif query and not (code and not error) and has_facebook_source(c['team_uuid']):
            # ADR-0122: an order with a form code is decided by the code (a person, else the code itself); only a
            # code-less order still asks Facebook, to suggest a person to the reviewer.
            raw = lookup(query)
            if not CampaignAccount.objects.filter(account_id=raw['account_id'],connection__team_uuid=c['team_uuid'],available=True).exists():
                evidence['error']='ads_account_outside_team'; return evidence
            # A campaign that has changed personnel is not safe to resolve from its current name.
            history=CampaignRecognition.objects.filter(account_id=raw['account_id'],campaign_id=raw['campaign_id']).first()
            owners={(h.get('employee_uuid'),h.get('team_uuid')) for h in (history.history if history else []) if h.get('employee_uuid')}
            # Deduplicate aliases of the same UUID before matching a name.
            matches={e['uuid']:e for e in refs if recognizable(raw['campaign_name'],[e])}
            person=next(iter(matches.values())) if len(matches)==1 else None
            if not person or owners and owners != {(person['uuid'],person['team_uuid'])}:
                evidence['error']='ads_identity_unverified'; return evidence
            evidence['ads']={**raw,'uuid':person['uuid'],'code':person['code'],'name':person['name']}
    except MetaError as exc:
        evidence['error']='ads_lookup_'+exc.code; return evidence
    if not evidence['radio']:
        evidence['error']=error or ('missing_ads_code' if not code else 'radio_identity_unverified'); return evidence
    left_on=next(iter(radio.values())).get('left_on') if radio else None
    day=order_day(row.payload,c.get('source_timezone'))
    if left_on and day and day > left_on:
        # ADR-0114: the code's owner had left before this order; a reviewer decides (never their sales after leaving).
        evidence['error']='employee_left_before_order'; return evidence
    if evidence['ads'] and evidence['ads']['uuid']!=evidence['radio']['uuid']:
        evidence['flags']=['ads_mismatch']
    return evidence


# ADR-0085: held Ads reasons a reviewer may settle by choosing the employee directly.
# Temporary Facebook errors (network, timeout, rate limit, token) keep retrying by themselves.
ASSIGNABLE = frozenset({
    'ads_lookup_invalid_data', 'ads_lookup_permission',
    'ads_identity_unverified', 'ads_account_outside_team', 'unknown_ads', 'missing_ads_code',
    'radio_identity_unverified', 'employee_left_before_order', 'invalid_ads_code', 'conflicting_ads_code', 'unknown_or_ambiguous_ads_code',
})


def evidence_hash(evidence):
    from .webcake_webhook import digest
    return digest({k:v for k,v in evidence.items() if k not in {'flags','checked_at'}})


def policy_for(row, c, ctx, evidence):
    """Return an ephemeral per-order policy only after a verified decision."""
    decision=row.attribution_decision
    # ADR-0098 (user, 19/11): the Ads code the employee put on the form decides, like the Sheet, whatever
    # the ad says and even when Facebook cannot be read. A reviewer's choice on this same evidence still wins.
    chosen=(evidence.get('radio') or {}).get('uuid')
    if evidence.get('error')=='employee_left_before_order':chosen=None  # ADR-0114: only a reviewer's choice
    if decision.get('evidence_hash') == evidence_hash(evidence) and decision.get('employee_uuid'):
        chosen=decision['employee_uuid']
    if not chosen:
        # ADR-0122 (user 02/12/2026): a code that belongs to nobody of the Team still counts for the Team, under the
        # code ("Nhân sự mới · CODE"); mapping the code to a person later moves it in the reports.
        from .ads_code_fix import CODE_KEY, code_person, usable_code
        code = evidence.get('radio_code') or ''
        # Only a code nobody of the Team holds: a code two people share stays for a reviewer (never guessed).
        # A code of someone in another Team stays for a reviewer too (a shared POS shop, a moved person).
        owners = [e for e in references(ctx, c['team_uuid']) if e['code'].strip().upper() == code]
        if evidence.get('error') in CODE_HOLDS and not evidence.get('radio') and usable_code(code) and not owners                 and not company_code(ctx, code):
            policy=deepcopy(c)
            policy['report_binding'].update(employee_uuid=code_person(c['team_uuid'], code), employee_code=code,
                                            attribution_key=CODE_KEY+code)
            return policy
        return None
    people={e['uuid']:e for e in references(ctx,c['team_uuid'])}
    if chosen not in people: return None
    policy=deepcopy(c)
    policy['report_binding'].update(employee_uuid=chosen,employee_code=people[chosen]['code'],attribution_key='employee:'+chosen)
    return policy
