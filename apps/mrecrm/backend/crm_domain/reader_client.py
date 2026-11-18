"""mTLS client for fixed Facebook reader operations; never handles Meta credentials."""
import json
import re
import ssl
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPSHandler, HTTPRedirectHandler, ProxyHandler
from django.conf import settings

MESSAGES = {
    'period_closed':'Chỉ cập nhật tháng hiện tại',
    'not_configured':'Dịch vụ đọc Facebook chưa được cấu hình.',
    'token':'Token nguồn hết hạn hoặc không hợp lệ. Người quản lý cần cập nhật tại dịch vụ đọc.',
    'permission':'Nguồn không có quyền đọc tài khoản này.',
    # ADR-0080: one account's grant was removed while the token itself still reads.
    'account_permission':'Tài khoản nguồn chưa được cấp quyền đọc tài khoản quảng cáo này trên Business Manager.',
    'revision':'Nguồn đã thay đổi. Kiểm tra lại kết nối rồi lấy dữ liệu mới.',
    'rate_limit':'Nguồn đang bận hoặc Meta giới hạn tốc độ. Thử lại sau.',
    'timeout':'Chưa lấy đủ dữ liệu trong thời hạn. Thử kỳ nhỏ hơn.',
    'network':'Không kết nối được dịch vụ đọc Facebook. Bản dữ liệu cũ được giữ.',
    'invalid_data':'Dữ liệu nguồn chưa đầy đủ hoặc không hợp lệ.',
    'queue':'Chưa đưa được tác vụ vào hàng đợi.',
    'unsafe_permissions':'Đã chặn token có quyền ngoài phạm vi chỉ đọc. Cần token riêng chỉ có ads_read và public_profile (nếu có); không dùng token quản lý của Leader.',
    'internal':'Không hoàn tất lấy dữ liệu. Vui lòng thử lại.',
    'run':'Phiên đọc CPQC đã hết hạn; bắt đầu phiên mới.',
}

SOURCE_PATTERN = r'legacy|team-[a-f0-9]{12}'


class MetaError(Exception):
    def __init__(self,code,retry_after=0):
        self.code = code if code in MESSAGES else 'internal'
        try: self.retry_after = max(0, float(retry_after))
        except (ValueError, TypeError): self.retry_after = 0
        if not __import__('math').isfinite(self.retry_after): self.retry_after = 0
        super().__init__(MESSAGES[self.code])

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None

class MetaClient:
    def __init__(self,deadline=None,version=None,source='legacy',expected_revision=None):
        # ADR-0080: `legacy` is the shared source; a Team source is `team-` + 12 hex.
        if not isinstance(source,str) or not re.fullmatch(SOURCE_PATTERN,source) or (version and version != settings.FACEBOOK_API_VERSION):
            raise MetaError('invalid_data')
        self.source = source
        self.deadline = deadline or time.monotonic()+600
        self.revision = expected_revision
        self.request_count = 0
        self.page_count = 0
        self.operation_seconds = {}
        self.source_metrics = {}
        self.prepared = None
        self.fetch_period = None

    def call(self,operation,params=None):
        if self.fetch_period:
            from .current_month import allowed
            if not allowed(*self.fetch_period): raise MetaError('period_closed')
        if operation not in {'status','accounts','account','campaigns','insights','account-insights','cost-group','cost-run','source-info','ads-identity','ads-identities'}:
            raise MetaError('invalid_data')
        if operation in {'insights','account-insights','cost-group'}:
            from .current_month import allowed
            if not allowed(params['from'],params['to']): raise MetaError('period_closed')
        self.request_count += 1
        started = time.monotonic()
        query = dict(params or {})
        if self.revision: query['revision'] = self.revision
        try:
            tls = ssl.create_default_context(cafile=settings.FACEBOOK_READER_CA)
            tls.load_cert_chain(settings.FACEBOOK_READER_CERT,settings.FACEBOOK_READER_KEY)
            remaining = self.deadline-time.monotonic()
            if remaining <= 0: raise MetaError('timeout')
            url = 'https://facebook-reader:8443/v1/'+self.source+'/'+operation+'?'+urlencode(query)
            req = Request(url,method='GET',headers={'Accept':'application/json'})
            with build_opener(ProxyHandler({}), HTTPSHandler(context=tls),NoRedirect()).open(req,timeout=min(502 if operation == 'cost-group' else 302 if operation in {'cost-run','source-info'} else 592 if operation == 'ads-identities' else 192 if operation == 'account-insights' else 130,remaining)) as response:
                raw = response.read(8*1024*1024+1)
                if len(raw)>8*1024*1024: raise MetaError('invalid_data')
                result = json.loads(raw)
        except HTTPError as error:
            try: body = json.loads(error.read(2048))
            except Exception: body = {}
            if not isinstance(body,dict): body = {}
            raise MetaError(body.get('code','network'),body.get('retry_after',0)) from None
        except (OSError,URLError,ValueError,TypeError):
            raise MetaError('network') from None
        if not isinstance(result,dict) or not re.fullmatch(r'[a-f0-9]{64}',str(result.get('revision',''))):
            raise MetaError('invalid_data')
        if self.revision and self.revision != result['revision']: raise MetaError('revision')
        self.revision = result['revision']
        self.operation_seconds[operation] = self.operation_seconds.get(operation, 0) + time.monotonic() - started
        timing=result.get('timing',{})
        if isinstance(timing,dict):
            for key in ('pacing_seconds','http_seconds','retry_seconds','requests','permission_requests','max_interval_seconds'):
                value=timing.get(key)
                if isinstance(value,(int,float)) and not isinstance(value,bool) and __import__('math').isfinite(value) and value>=0:
                    self.source_metrics[key] = max(self.source_metrics.get(key,0),value) if key == 'max_interval_seconds' else self.source_metrics.get(key,0)+value
        return result

    def prepare_account_insights(self, account, start, end, *, cost_only=False):
        query={'account':account,'from':str(start),'to':str(end)}
        if not cost_only:
            query['metric']='website_registration'
        result=self.call('account-insights',query)
        if not isinstance(result.get('account'),dict) or not isinstance(result.get('data'),list):
            raise MetaError('invalid_data')
        self.prepared=(query,result)

    def verify_read_only(self):
        # Policy enforced by reader operation boundary, not by shrinking Meta token grants.
        return self.call('status')

    def get(self,path,params):
        if not re.fullmatch(r'act_\d{1,40}',path) or set(params)!={'fields'} or params['fields'] not in {'id,currency,timezone_name','id,name,currency,timezone_name'}:
            raise MetaError('invalid_data')
        if self.prepared and self.prepared[0]['account']==path:
            return self.prepared[1]['account']
        return self.call('account',{'account':path})['data']

    def pages(self,path,params):
        if path == 'me/adaccounts' and params == {'fields':'id,name,currency,timezone_name'}:
            operation,query = 'accounts',{}
        else:
            match = re.fullmatch(r'(act_\d{1,40})/(campaigns|insights)',path)
            if not match: raise MetaError('invalid_data')
            operation,query = match[2],{'account':match[1]}
            if operation == 'campaigns':
                if params != {'fields':'id,name,status'}: raise MetaError('invalid_data')
            else:
                base_fields='account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency'
                if set(params)!={'fields','level','time_increment','time_range'} or params['fields'] not in {base_fields,base_fields+',actions'} or params['level']!='campaign' or params['time_increment']!=1:
                    raise MetaError('invalid_data')
                if params['fields'].endswith(',actions'): query['metric']='website_registration'
                period=json.loads(params['time_range'])
                query.update({'from':period['since'],'to':period['until']})
        seen=set()
        for _ in range(10000):
            if operation == 'insights' and self.prepared:
                expected,result=self.prepared
                self.prepared=None
                if query != expected: raise MetaError('invalid_data')
            else:
                result=self.call(operation,query)
            if not isinstance(result.get('data'),list): raise MetaError('invalid_data')
            self.page_count += 1
            if operation == 'insights':
                from .current_month import allowed
                if not allowed(query['from'],query['to']): raise MetaError('period_closed')
            yield from result['data']
            cursor=result.get('cursor')
            if cursor is None: return
            if not isinstance(cursor,str) or not cursor or cursor in seen: raise MetaError('invalid_data')
            seen.add(cursor); query['cursor']=cursor
        raise MetaError('timeout')
