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
    try:query=ids(row.payload)
    except MetaError:return 1
    if not query:return 0
    key='ad:'+query['ad'] if query.get('ad') else 'campaign:'+query['campaign']
    if key not in cache:return 2
    return 1 if cache[key].get('error') else 0


def references(ctx, team):
    from .campaign_identity import source_references
    eligible = [e for e in ctx.get('employees',[]) if str(e.get('team_uuid'))==str(team) and e.get('webcake_eligible') is True]
    # CPQC recognizes campaigns by the Ads code in performance_employees (e.g.
    # DUONGEDU for MRE078). Add that code only for already eligible people, and
    # never a code that maps to more than one employee.
    by_uuid = {str(e['uuid']): e for e in eligible}
    owners = {}
    for p in ctx.get('performance_employees', []):
        code = ' '.join(str(p.get('code') or '').upper().split())
        if code: owners.setdefault(code, set()).add(str(p.get('uuid')))
    known = {(str(e['uuid']), ' '.join(e['code'].upper().split())) for e in eligible}
    extra = [{**by_uuid[uuid], 'code': code} for code, uuids in owners.items() if len(uuids) == 1
             for uuid in uuids if uuid in by_uuid and (uuid, code) not in known]
    return source_references(eligible + extra)


def evaluate(row, c, ctx):
    from .campaigns import recognizable
    evidence = {'version':1, 'payload_hash':row.payload_hash, 'radio_code':'', 'radio':None, 'ads':None, 'flags':[]}
    if row.attribution.get('history_run'):evidence['history_run']=row.attribution['history_run']
    refs = references(ctx,c['team_uuid'])
    code, error = ads_code(row.payload)
    evidence['radio_code'] = code or ''
    radio = {e['uuid']:e for e in refs if e['code'].strip().upper()==code}
    if not error and len(radio)==1:
        person=next(iter(radio.values()))
        evidence['radio']={'uuid':person['uuid'],'code':person['code'],'name':person['name']}
    try:
        query = ids(row.payload)
        evidence['ids']=query
        if query:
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
        evidence['error']=error or 'radio_identity_unverified'; return evidence
    if evidence['ads'] and evidence['ads']['uuid']!=evidence['radio']['uuid']:
        evidence['flags']=['ads_mismatch']
    return evidence


# ADR-0085: held Ads reasons a reviewer may settle by choosing the employee directly.
# Temporary Facebook errors (network, timeout, rate limit, token) keep retrying by themselves.
ASSIGNABLE = frozenset({
    'ads_lookup_invalid_data', 'ads_lookup_permission',
    'ads_identity_unverified', 'ads_account_outside_team', 'unknown_ads', 'missing_ads_code',
    'radio_identity_unverified', 'invalid_ads_code', 'conflicting_ads_code', 'unknown_or_ambiguous_ads_code',
})


# ADR-0085 (18/11): the ad cannot be read because its account is not granted to the CRM source.
# The form's Ads code then decides when it names exactly one eligible employee (as the Sheet does).
FORM_CODE_FALLBACK = frozenset({'ads_lookup_invalid_data', 'ads_lookup_permission'})


def evidence_hash(evidence):
    from .webcake_webhook import digest
    return digest({k:v for k,v in evidence.items() if k not in {'flags','checked_at'}})


def policy_for(row, c, ctx, evidence):
    """Return an ephemeral per-order policy only after a verified decision."""
    decision=row.attribution_decision
    chosen=(evidence.get('ads') or evidence.get('radio') or {}).get('uuid')
    if evidence.get('error'):
        # A reviewer's choice made on this same evidence settles an unidentified order first.
        if (evidence['error'] in ASSIGNABLE and decision.get('manual')
                and decision.get('evidence_hash') == evidence_hash(evidence)):
            chosen=decision.get('employee_uuid')
        elif evidence['error'] in FORM_CODE_FALLBACK and (evidence.get('radio') or {}).get('uuid'):
            chosen=evidence['radio']['uuid']
        else: return None
    elif evidence.get('flags'):
        if decision.get('evidence_hash') != evidence_hash(evidence): return None
        chosen=decision.get('employee_uuid')
        if chosen not in {(evidence.get('ads') or {}).get('uuid'),(evidence.get('radio') or {}).get('uuid')}: return None
    people={e['uuid']:e for e in references(ctx,c['team_uuid'])}
    if chosen not in people: return None
    policy=deepcopy(c)
    policy['report_binding'].update(employee_uuid=chosen,employee_code=people[chosen]['code'],attribution_key='employee:'+chosen)
    return policy
