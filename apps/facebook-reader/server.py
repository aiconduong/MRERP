"""Fixed read operations only. This process is the only Meta credential holder."""
import hashlib
import hmac
import json
import re
import ssl
import threading
import time
from datetime import date
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit
from meta import MetaClient, MetaError, SOURCE_PATTERN, token_value, check_period

FIELDS = {
    'accounts': 'id,name,currency,timezone_name',
    'account': 'id,name,currency,timezone_name',
    'campaigns': 'id,name,status',
    'insights': 'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency',
}
SLOTS = threading.BoundedSemaphore(4)
# When Meta rejects the expanded Ad->Campaign read (code 100) but the flat read of
# the same Ad succeeds, the expansion itself is unsupported: skip it for a while
# instead of spending one paced request per batch to rediscover it.
EXPANSION_RETRY_SECONDS = 6 * 3600
ADS_EXPANSION = {'unsupported_until': 0.0}


def website_leads(row, action_type='offsite_conversion.fb_pixel_lead'):
    actions = row.get('actions', [])
    if not isinstance(actions, list): raise MetaError('invalid_data')
    found = None
    for action in actions:
        if not isinstance(action, dict) or not isinstance(action.get('action_type'), str):
            raise MetaError('invalid_data')
        if action['action_type'] != action_type: continue
        try:
            value = Decimal(action['value'])
            if not value.is_finite() or not 0 <= value < Decimal('1e18') or value.as_tuple().exponent < -6 or found is not None:
                raise ValueError()
        except (KeyError, TypeError, ValueError, InvalidOperation):
            raise MetaError('invalid_data') from None
        found = value
    return format(found if found is not None else Decimal(0), 'f')


def revision(token):
    key = Path('/run/tls/server.key').read_bytes()
    return hmac.new(key, token.encode(), hashlib.sha256).hexdigest()


def operation(target):
    if len(target) > 8192 or '%' in target.split('?', 1)[0]:
        raise MetaError('invalid_data')
    url = urlsplit(target)
    if url.scheme or url.netloc or url.fragment:
        raise MetaError('invalid_data')
    pairs = parse_qsl(url.query, keep_blank_values=True, strict_parsing=True)
    query = dict(pairs)
    if len(query) != len(pairs):
        raise MetaError('invalid_data')
    match = re.fullmatch(r'/v1/(?:' + SOURCE_PATTERN + r')/(status|accounts|account|campaigns|insights|account-insights|cost-group|cost-run|source-info|ads-identity|ads-identities)', url.path)
    if not match:
        raise MetaError('invalid_data')
    kind = match[1]
    if kind in {'cost-run', 'source-info'}:
        if set(query) != {'revision'} or not re.fullmatch(r'[a-f0-9]{64}', query['revision']):
            raise MetaError('invalid_data')
        return kind, query, '', {}
    if kind == 'cost-group':
        accounts = query.get('accounts', '').split(',')
        if (set(query) - {'run'} != {'accounts', 'from', 'to', 'revision'} or not 1 <= len(accounts) <= 3
                or 'run' in query and not re.fullmatch(r'[a-f0-9]{32}', query['run'])
                or len(set(accounts)) != len(accounts)
                or any(not re.fullmatch(r'act_\d{1,40}', value) for value in accounts)
                or not re.fullmatch(r'[a-f0-9]{64}', query.get('revision', ''))):
            raise MetaError('invalid_data')
        from urllib.parse import urlencode
        _, _, _, params = operation('/v1/legacy/insights?' + urlencode({
            'account': accounts[0], 'from': query['from'], 'to': query['to']}))
        return kind, query, '', params
    if kind == 'ads-identities':
        ads=query.get('ads','').split(',')
        if (set(query)-{'ads','revision'} or not 1<=len(ads)<=20 or len(set(ads))!=len(ads)
                or any(not re.fullmatch(r'\d{1,40}',value) for value in ads)
                or 'revision' in query and not re.fullmatch(r'[a-f0-9]{64}',query['revision'])):
            raise MetaError('invalid_data')
        return kind,query,'',{}
    if kind == 'ads-identity':
        if set(query) - {'ad','campaign','revision'} or not (query.get('ad') or query.get('campaign')):
            raise MetaError('invalid_data')
        if any(not re.fullmatch(r'\d{1,40}', query[k]) for k in ('ad','campaign') if k in query):
            raise MetaError('invalid_data')
        if 'revision' in query and not re.fullmatch(r'[a-f0-9]{64}',query['revision']):
            raise MetaError('invalid_data')
        return kind, query, '', {}
    combined = kind == 'account-insights'
    if combined: kind = 'insights'
    permitted = {'revision'} | ({'cursor'} if kind in {'accounts','campaigns','insights'} else set())
    if kind in {'account','campaigns','insights'}: permitted.add('account')
    if kind == 'insights': permitted |= {'from','to','metric'}
    if combined and 'cursor' in query: raise MetaError('invalid_data')
    if set(query) - permitted:
        raise MetaError('invalid_data')
    if 'metric' in query and query['metric'] not in {'website_lead', 'website_registration'}: raise MetaError('invalid_data')
    if query.get('revision') and not re.fullmatch(r'[a-f0-9]{64}', query['revision']):
        raise MetaError('invalid_data')
    if 'cursor' in query and not re.fullmatch(r'[A-Za-z0-9_=+/.~-]{1,4096}', query['cursor']):
        raise MetaError('invalid_data')
    if kind in {'account','campaigns','insights'} and not re.fullmatch(r'act_\d{1,40}', query.get('account','')):
        raise MetaError('invalid_data')
    params = {'fields': FIELDS[kind]} if kind != 'status' else {}
    # Fixed, bounded page size: fewer round trips without widening fields or permissions.
    if kind in {'accounts','campaigns','insights'}: params['limit'] = 500
    if 'cursor' in query: params['after'] = query['cursor']
    if kind == 'insights':
        try:
            start, end = date.fromisoformat(query['from']), date.fromisoformat(query['to'])
            if not 0 <= (end-start).days <= 30: raise ValueError()
        except (ValueError, KeyError):
            raise MetaError('invalid_data') from None
        params.update(level='campaign', time_increment=1, time_range=json.dumps({'since':str(start),'until':str(end)}))
        if query.get('metric') in {'website_lead', 'website_registration'}:
            params.update(fields=FIELDS[kind]+',actions', action_report_time='impression', use_unified_attribution_setting='true')
    path = 'me/adaccounts' if kind == 'accounts' else query.get('account', '')
    if kind in {'campaigns','insights'}: path += '/' + kind
    return ('account-insights' if combined else kind), query, path, params


def source_of(target):
    # ADR-0080 phase 2: the source is the fixed path segment; operation() validated it.
    return urlsplit(target).path.split('/')[2]


def dispatch(target):
    kind, query, path, params = operation(target)
    check_period(params)
    source = source_of(target)
    def stored():
        return token_value(source)
    token = stored()
    if not token: raise MetaError('not_configured')
    current = revision(token)
    if query.get('revision') and not hmac.compare_digest(query['revision'], current):
        raise MetaError('revision')
    # Permission + data may each wait 60s under Meta usage headers. Keep the
    # request bounded, but do not force a retry before that legal wait can end.
    combined = kind == 'account-insights'
    if combined: kind = 'insights'
    # A batch amortizes the same paced requests over up to 20 identities. Give
    # it time to share the existing budget with CPQC without raising the rate.
    client = MetaClient(token=token, deadline=time.monotonic()+(500 if kind=='cost-group' else 300 if kind in {'cost-run','source-info'} else 590 if kind=='ads-identities' else 190 if combined else 128))
    client.period_params=params
    run = None
    if kind == 'cost-group' and 'run' in query:
        from cost_run import lookup
        # ADR-0078: ads_read was verified when this run began; CRM verifies again before publication.
        run = lookup(query['run'], current)
        client._read_verified = True
    else:
        client.verify_read_only()
    if kind == 'cost-run':
        from cost_run import begin
        return begin(client, token, current)
    if kind == 'source-info':
        from source_info import describe
        return describe(client, token, current, revision, stored)
    if kind == 'cost-group':
        from cost_group import read_cost_group
        return read_cost_group(client, query, params, token, current, revision, stored, run=run)
    if kind == 'ads-identities':
        requested=query['ads'].split(',')
        data=[];errors=[];campaigns={}
        expanded=time.monotonic()>=ADS_EXPANSION['unsupported_until']
        for index,ad_id in enumerate(requested):
            probed=False
            try:
                # Marketing IDs in this source reject Graph's multi-ID root.
                # Expand the linked campaign on each fixed Ad GET when supported.
                # Fall back to the verified flat path once per batch if unsupported.
                if expanded:
                    try:ad=client.get(ad_id,{'fields':'id,account_id,campaign_id,campaign{id,account_id,name}'})
                    except MetaError as exc:
                        if exc.code!='invalid_data':raise
                        expanded=False;probed=True
                if not expanded:
                    ad=client.get(ad_id,{'fields':'id,account_id,campaign_id'})
                    if probed:
                        # Same Ad, flat read accepted: the expansion, not the ID, was rejected.
                        ADS_EXPANSION['unsupported_until']=time.monotonic()+EXPANSION_RETRY_SECONDS
                        print(json.dumps({'event':'ads_expansion_unsupported','retry_seconds':EXPANSION_RETRY_SECONDS}),flush=True)
                if (not isinstance(ad,dict) or ad.get('id')!=ad_id
                        or not isinstance(ad.get('account_id'),str) or not re.fullmatch(r'\d{1,40}',ad['account_id'])
                        or not isinstance(ad.get('campaign_id'),str) or not re.fullmatch(r'\d{1,40}',ad['campaign_id'])):
                    raise MetaError('invalid_data')
                campaign_id=ad['campaign_id']
                if expanded:campaign=ad.get('campaign')
                else:
                    if campaign_id not in campaigns:campaigns[campaign_id]=client.get(campaign_id,{'fields':'id,account_id,name'})
                    campaign=campaigns[campaign_id]
                if (not isinstance(campaign,dict) or campaign.get('account_id')!=ad['account_id']
                        or campaign.get('id')!=campaign_id or not isinstance(campaign.get('name'),str)
                        or token in campaign['name']):raise MetaError('invalid_data')
                data.append({'ad_id':ad_id,'campaign_id':campaign_id,'account_id':'act_'+ad['account_id'],'campaign_name':campaign['name']})
            except MetaError as exc:
                code=exc.code if exc.code in {'permission','invalid_data','rate_limit','network','timeout','token'} else 'invalid_data'
                if code in {'permission','invalid_data'}:
                    errors.append({'ad_id':ad_id,'code':code})
                else:
                    errors.extend({'ad_id':remaining,'code':code} for remaining in requested[index:])
                    break
        if revision(stored())!=current:raise MetaError('revision')
        return {'revision':current,'data':data,'errors':errors,'timing':client.metrics}
    if kind == 'ads-identity':
        ad = client.get(query['ad'], {'fields':'id,account_id,campaign_id'}) if query.get('ad') else None
        campaign_id = ad.get('campaign_id') if isinstance(ad,dict) else query.get('campaign')
        if not isinstance(campaign_id,str) or not re.fullmatch(r'\d{1,40}',campaign_id): raise MetaError('invalid_data')
        if ad and (ad.get('id') != query['ad'] or query.get('campaign',campaign_id) != campaign_id): raise MetaError('invalid_data')
        campaign = client.get(campaign_id, {'fields':'id,account_id,name'})
        if not isinstance(campaign,dict) or campaign.get('id') != campaign_id or not isinstance(campaign.get('name'),str): raise MetaError('invalid_data')
        account_id=campaign.get('account_id')
        if not isinstance(account_id,str) or not re.fullmatch(r'\d{1,40}',account_id) or ad and ad.get('account_id') != account_id: raise MetaError('invalid_data')
        if token in campaign['name'] or revision(stored()) != current: raise MetaError('revision')
        return {'revision':current,'data':{'ad_id':query.get('ad',''),'campaign_id':campaign_id,'account_id':'act_'+account_id,'campaign_name':campaign['name']},'timing':client.metrics}
    if kind == 'status':
        if revision(stored()) != current: raise MetaError('revision')
        return {'configured':True,'source_id':source,'revision':current,'timing':client.metrics if isinstance(client.metrics,dict) else {}}
    account = client.get(query['account'], {'fields':FIELDS['account']}) if combined else None
    if kind == 'insights':
        if account is None: account = client.get(query['account'], {'fields':FIELDS['account']})
        client.account_timezone=account['timezone_name']
        check_period(params,client.account_timezone)
    raw = client.get(path, params)
    fields = FIELDS[kind].split(',')
    def clean(row):
        if not isinstance(row, dict) or any(k not in row or not isinstance(row[k], str) for k in fields):
            raise MetaError('invalid_data')
        # No secret reflection, even in a malformed upstream error/success body.
        if any(token in row[k] for k in fields): raise MetaError('invalid_data')
        cleaned = {k:row[k] for k in fields}
        if kind == 'insights' and query.get('metric') in {'website_lead', 'website_registration'}:
            action_type = 'offsite_conversion.fb_pixel_complete_registration' if query['metric'] == 'website_registration' else 'offsite_conversion.fb_pixel_lead'
            cleaned['website_leads'] = website_leads(row, action_type)
        return cleaned
    if kind == 'account': result = {'data':clean(raw)}
    else:
        if not isinstance(raw.get('data'),list): raise MetaError('invalid_data')
        paging = raw.get('paging') or {}
        if not isinstance(paging,dict): raise MetaError('invalid_data')
        cursor = None
        if paging.get('next'):
            cursor = (paging.get('cursors') or {}).get('after')
            if not isinstance(cursor,str) or not re.fullmatch(r'[A-Za-z0-9_=+/.~-]{1,4096}',cursor) or token in cursor:
                raise MetaError('invalid_data')
        result = {'data':[clean(row) for row in raw['data']], 'cursor':cursor}
    if revision(stored()) != current: raise MetaError('revision')
    if combined:
        if not isinstance(account,dict) or any(not isinstance(account.get(k),str) or token in account[k] for k in FIELDS['account'].split(',')):
            raise MetaError('invalid_data')
        result['account']={k:account[k] for k in FIELDS['account'].split(',')}
    return result | {'revision':current, 'timing':client.metrics if isinstance(client.metrics,dict) else {}}


class TLSHTTPServer(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        # Never emit request bodies, headers or exception locals to container logs.
        print('reader_request_failed', flush=True)

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(5)
        return connection, address


class Handler(BaseHTTPRequestHandler):
    server_version = 'FacebookReader'
    timeout = 5
    def log_message(self, *args): pass
    def log_error(self, *args): pass
    def send_error(self, code, message=None, explain=None): self.reply(code, {'code':'invalid_data'})
    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.send_header('Connection','close')
        self.end_headers()
        self.wfile.write(body)
        self.close_connection = True
    def do_GET(self):
        if any(key.lower() in {'content-length','transfer-encoding','x-http-method-override','x-method-override','x-http-method'} for key in self.headers):
            return self.reply(400,{'code':'invalid_data'})
        if not SLOTS.acquire(blocking=False): return self.reply(429,{'code':'rate_limit'})
        try:
            self.reply(200,dispatch(self.path))
        except MetaError as error:
            self.reply(409 if error.code == 'revision' else 502,{'code':error.code, 'retry_after':error.retry_after})
        except Exception:
            self.reply(502,{'code':'internal'})
        finally: SLOTS.release()
    def denied(self): self.reply(405,{'code':'read_only'})
    do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = do_HEAD = do_TRACE = do_CONNECT = denied


if __name__ == '__main__':
    from configurator import start_configuration
    start_configuration(Handler, TLSHTTPServer, revision, MetaClient)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain('/run/tls/server.crt','/run/tls/server.key')
    tls.load_verify_locations('/run/tls/ca.crt')
    tls.verify_mode = ssl.CERT_REQUIRED
    server = TLSHTTPServer(('0.0.0.0',8443),Handler)
    server.socket = tls.wrap_socket(server.socket,server_side=True,do_handshake_on_connect=False)
    server.serve_forever()
