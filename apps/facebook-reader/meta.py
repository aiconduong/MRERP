"""Read-only Meta client. Never include remote bodies/URLs in exceptions."""
import json
import math
import re
import time
import threading
from datetime import datetime, timezone, date
from zoneinfo import ZoneInfo
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler
import os
from types import SimpleNamespace
settings = SimpleNamespace(FACEBOOK_TOKEN_FILE='/run/meta/facebook-token', FACEBOOK_API_VERSION=os.getenv('FACEBOOK_API_VERSION', 'v26.0'))


MESSAGES = {
    "period_closed": "Chỉ cập nhật tháng hiện tại",
    "not_configured": "Chưa cấu hình token Facebook trên máy chủ.",
    "token": "Token hết hạn hoặc không hợp lệ. Nhờ người quản lý cấu hình lại.",
    "permission": "Token chưa có quyền đọc tài khoản quảng cáo này.",
    "unsafe_permissions": "Đã chặn token có quyền ngoài phạm vi chỉ đọc. Cần token riêng chỉ có ads_read và public_profile (nếu có); không dùng token quản lý của Leader.",
    "rate_limit": "Facebook đang giới hạn tốc độ. Vui lòng thử lại sau.",
    "timeout": "Chưa lấy đủ dữ liệu trong 10 phút. Thử lại với khoảng ngày nhỏ hơn.",
    "network": "Không kết nối được Facebook. Vui lòng thử lại.",
    "invalid_data": "Facebook trả dữ liệu chưa đầy đủ hoặc không hợp lệ; chưa công bố tổng.",
    "queue": "Chưa đưa được yêu cầu vào hàng đợi. Vui lòng thử lại.",
    "internal": "Không hoàn tất lấy dữ liệu. Vui lòng thử lại.",
}


class MetaError(Exception):
    def __init__(self, code, retry_after=0):
        self.code = code
        self.retry_after = retry_after if isinstance(retry_after,(int,float)) and math.isfinite(retry_after) and retry_after >= 0 else 0
        super().__init__(MESSAGES.get(code, MESSAGES["internal"]))


def check_period(params, account_timezone=None):
    if 'time_range' not in params: return
    period=json.loads(params['time_range'])
    start,end=date.fromisoformat(period['since']),date.fromisoformat(period['until'])
    now=datetime.now(timezone.utc)
    today=now.astimezone(ZoneInfo('Asia/Ho_Chi_Minh')).date()
    if not (today.replace(day=1)<=start<=end and (end.year,end.month)==(today.year,today.month)):
        raise MetaError('period_closed')
    if account_timezone and end>now.astimezone(ZoneInfo(account_timezone)).date():
        raise MetaError('period_closed')


SOURCE_PATTERN = r'legacy|team-[a-f0-9]{12}'


def token_path(source='legacy'):
    # ADR-0080 phase 2: `legacy` keeps the original file; a Team source is a
    # sibling file in the same secret directory (atomic replace stays possible).
    if not isinstance(source, str) or not re.fullmatch(SOURCE_PATTERN, source):
        raise MetaError('invalid_data')
    base = Path(settings.FACEBOOK_TOKEN_FILE)
    return base if source == 'legacy' else base.with_name(base.name + '.' + source)


def token_value(source='legacy'):
    try:
        value = token_path(source).read_text(encoding="utf-8").strip()
    except (OSError, ValueError):
        return ""
    return value if value and len(value) < 8192 and not any(c.isspace() for c in value) else ""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class RequestPacer:
    """One budget for all reader threads, including permission and paging calls."""
    def __init__(self, state_path=None):
        self.state_path = Path(state_path) if state_path else None
        self.lock = threading.Lock()
        self.next_at = 0
        self.interval = 5
        self.observed_at = 0
        self.last_started = None
        if self.state_path:
            try:
                saved = json.loads(self.state_path.read_text())
                interval, until = float(saved['interval']), float(saved['until'])
                if not math.isfinite(interval) or not math.isfinite(until) or interval < 5:
                    raise ValueError()
                self.interval = max(5, interval)
                self.next_at = time.monotonic() + max(0, until-time.time())
            except (OSError, ValueError, KeyError, TypeError):
                # First deployment must not reset the old reader's request budget.
                self.interval = 60
                self.next_at = time.monotonic()+60

    def persist(self):
        if self.state_path:
            data = {'interval':self.interval, 'until':time.time()+max(0,self.next_at-time.monotonic())}
            tmp=self.state_path.with_suffix('.tmp')
            tmp.write_text(json.dumps(data))
            tmp.replace(self.state_path)

    def wait(self, deadline):
        started = time.monotonic()
        while True:
            with self.lock:
                now = time.monotonic()
                delay = max(0, self.next_at-now)
                if now+delay+1 >= deadline:
                    raise MetaError('rate_limit',max(60,delay))
                if not delay:
                    self.last_started=now
                    self.next_at=now+self.interval
                    self.persist()
                    return now-started
            # Recheck after sleeping: a concurrent response may extend cooldown.
            time.sleep(delay)

    def observe(self, headers):
        values = []
        regain = []
        def visit(value):
            if isinstance(value, dict):
                for key, item in value.items():
                    if isinstance(item, (int, float)) and not isinstance(item, bool) and math.isfinite(item) and item >= 0:
                        if key in {'call_count', 'total_cputime', 'total_time', 'acc_id_util_pct'}:
                            values.append(item)
                        elif key == 'estimated_time_to_regain_access':
                            regain.append(item * 60)
                    elif isinstance(item, (dict, list)):
                        visit(item)
            elif isinstance(value, list):
                for item in value:
                    visit(item)
        by_header = {}
        for label, name in (('app', 'X-App-Usage'), ('ad_account', 'X-Ad-Account-Usage'), ('business', 'X-Business-Use-Case-Usage')):
            before = len(values)
            try:
                visit(json.loads(headers.get(name, '{}')))
            except (ValueError, TypeError):
                pass
            if len(values) > before:
                by_header[label] = max(values[before:])
        with self.lock:
            now = time.monotonic()
            if values:
                usage = max(values)
                previous = self.interval
                self.interval = 60 if usage >= 90 else 30 if usage >= 80 else 15 if usage >= 60 else 5
                if self.interval != previous:
                    # ADR-0078 telemetry: numeric percentages only; no account, URL or token.
                    print(json.dumps({'event': 'meta_usage', 'interval': self.interval, 'previous': previous,
                                      **{k: round(v, 1) for k, v in by_header.items()}}), flush=True)
                self.observed_at = now
                # Interval is start-to-start; network time already consumes it.
                anchor = now if self.last_started is None else self.last_started
                self.next_at = max(self.next_at, anchor + self.interval)
            if regain:
                self.next_at = max(self.next_at, now + max(regain))
            self.persist()

    def defer(self, seconds):
        with self.lock:
            self.interval = max(self.interval, 30)
            self.next_at = max(self.next_at, time.monotonic() + seconds)
            self.persist()


PACER = RequestPacer(os.getenv('FACEBOOK_PACER_STATE', '/run/meta/reader-pacing.json'))


class MetaClient:
    def __init__(self, deadline=None, version=None, token=None, pacer=None):
        self.token = token_value() if token is None else token
        # The shared budget by default; a token check before saving a new token brings its own (ADR-0088).
        self._pacer = pacer
        if not self.token:
            raise MetaError("not_configured")
        self.version = version or settings.FACEBOOK_API_VERSION
        if not re.fullmatch(r"v\d+\.\d+", self.version):
            raise MetaError("invalid_data")
        self.deadline = deadline or time.monotonic() + 600
        self._read_verified = False
        self.metrics = {'pacing_seconds':0.0, 'http_seconds':0.0, 'retry_seconds':0.0,
                        'requests':0, 'permission_requests':0, 'max_interval_seconds':0}

    @property
    def pacer(self):
        # Looked up at call time, so the shared budget stays one object for every client.
        return self._pacer or PACER

    def verify_read_only(self):
        granted = set()
        seen = set()
        for item in self.pages('me/permissions', {}):
            if not isinstance(item, dict) or not isinstance(item.get('permission'), str) or item.get('status') not in {'granted', 'declined', 'expired'} or item['permission'] in seen:
                raise MetaError('invalid_data')
            seen.add(item['permission'])
            if item['status'] == 'granted':
                granted.add(item['permission'])
        if 'ads_read' not in granted:
            raise MetaError('permission')
        self.granted = sorted(granted)
        self._read_verified = True

    def get(self, path, params):
        fixed_identity = bool(re.fullmatch(r'\d{1,40}',path)) and params in ({'fields':'id,account_id,campaign_id'},{'fields':'id,account_id,name'},{'fields':'id,account_id,campaign_id,campaign{id,account_id,name}'})
        # Token identity for the connection screen: only id and name, never other fields.
        source_identity = path in {'me', 'app'} and params == {'fields': 'id,name'}
        # Whether the token identity is a System User of a Business Manager: ids only.
        system_users = bool(re.fullmatch(r'\d{1,40}/system_users', path)) and set(params) <= {'fields', 'limit', 'after'} and params.get('fields') == 'id'
        if not fixed_identity and not source_identity and not system_users and not re.fullmatch(r"me/(permissions|adaccounts)|act_\d+(/insights|/campaigns)?", path):
            raise MetaError("invalid_data")
        allowed = {'fields', 'limit', 'after'}
        if path.endswith('/insights'):
            allowed |= {'level', 'time_increment', 'time_range', 'action_report_time', 'use_unified_attribution_setting'}
        if not isinstance(params, dict) or set(params) - allowed:
            raise MetaError('invalid_data')
        check_period(getattr(self,'period_params',params),getattr(self,'account_timezone',None))
        if path != 'me/permissions' and not self._read_verified:
            self.verify_read_only()
        url = f"https://graph.facebook.com/{self.version}/{path}?{urlencode(params)}"
        for attempt in range(3):
            wait_started = time.monotonic()
            self.pacer.wait(self.deadline)
            self.metrics['pacing_seconds'] += time.monotonic()-wait_started
            self.metrics['max_interval_seconds'] = max(self.metrics['max_interval_seconds'], self.pacer.interval) if isinstance(self.pacer.interval,(int,float)) else 0
            check_period(getattr(self,'period_params',params),getattr(self,'account_timezone',None))
            self.metrics['requests'] += 1
            self.metrics['permission_requests'] += int(path == 'me/permissions')
            remaining = self.deadline - time.monotonic()
            if remaining <= 0:
                raise MetaError("timeout")
            delay = 2 ** attempt
            http_started = time.monotonic()
            try:
                req = Request(url, headers={"Authorization": f"Bearer {self.token}", "Accept": "application/json"}, method="GET")
                with build_opener(ProxyHandler({}), NoRedirect).open(req, timeout=min(30, remaining)) as response:
                    self.pacer.observe(response.headers)
                    raw = response.read(8 * 1024 * 1024 + 1)
                if len(raw) > 8 * 1024 * 1024:
                    raise MetaError("invalid_data")
                result = json.loads(raw)
                if not isinstance(result, dict) or "error" in result:
                    raise MetaError("invalid_data")
                check_period(getattr(self,'period_params',params),getattr(self,'account_timezone',None))
                return result
            except HTTPError as exc:
                self.pacer.observe(exc.headers)
                try:
                    data = json.loads(exc.read(65536)).get("error", {})
                except (ValueError, AttributeError):
                    data = {}
                if not isinstance(data, dict):
                    data = {}
                code = data.get("code")
                print(json.dumps({'event':'meta_http_error','status':exc.code,
                    'upstream_code':code if isinstance(code,int) else None,
                    'attempt':attempt+1}),flush=True)
                if code == 190 or exc.code == 401:
                    raise MetaError("token") from None
                # Meta sometimes reports an invalid metadata field/ID as HTTP500.
                # Retrying that unchanged metadata query cannot resolve code100.
                if fixed_identity and code == 100:
                    raise MetaError('invalid_data') from None
                transient = exc.code == 429 or code in {4, 17, 32, 613, 80004} or exc.code >= 500 or data.get("is_transient") is True
                if not transient:
                    raise MetaError("permission" if exc.code == 403 or code in {10, 200} else "invalid_data") from None
                reason = "rate_limit" if exc.code == 429 or code in {4, 17, 32, 613, 80004} else "network"
                retry = exc.headers.get("Retry-After", "")
                try:
                    delay = max(delay, float(retry))
                except ValueError:
                    try:
                        delay = max(delay, (parsedate_to_datetime(retry) - datetime.now(timezone.utc)).total_seconds())
                    except (TypeError, ValueError, OverflowError):
                        pass
                if reason == 'rate_limit':
                    # Do not spend the short request deadline hammering an exhausted quota.
                    try:
                        usage = json.loads(exc.headers.get('X-Business-Use-Case-Usage','{}'))
                        estimates = [item.get('estimated_time_to_regain_access',0) for items in usage.values() if isinstance(items,list) for item in items if isinstance(item,dict)] if isinstance(usage,dict) else []
                        delay = max([delay] + [minutes*60 for minutes in estimates if isinstance(minutes,(int,float)) and math.isfinite(minutes) and minutes>=0])
                    except (ValueError,TypeError):
                        pass
                    # Numeric diagnostics only: never log URL, response body, token or account.
                    print(json.dumps({'event':'meta_rate_limit','upstream_code':code if isinstance(code,int) else None,'retry_seconds':max(60,delay) if math.isfinite(delay) else 120}),flush=True)
                    self.pacer.defer(max(60, delay))
                    raise MetaError(reason, max(60, delay)) from None
            except (URLError, TimeoutError, OSError) as exc:
                # Fixed diagnostic categories only; never stringify upstream errors.
                cause=getattr(exc,'reason',exc)
                print(json.dumps({'event':'meta_transport_error','type':type(cause).__name__,
                    'errno':getattr(cause,'errno',None) if isinstance(getattr(cause,'errno',None),int) else None,
                    'attempt':attempt+1,'seconds':round(time.monotonic()-http_started,2)}),flush=True)
                reason = "network"
            except (ValueError, TypeError):
                raise MetaError("invalid_data") from None
            finally:
                self.metrics['http_seconds'] += time.monotonic()-http_started
            if attempt == 2:
                raise MetaError(reason)
            if time.monotonic() + delay >= self.deadline:
                raise MetaError("timeout")
            self.metrics['retry_seconds'] += delay
            time.sleep(delay)
        raise MetaError("network")

    def pages(self, path, params):
        seen = set()
        params = {**params, "limit": 100}
        for _ in range(10000):
            result = self.get(path, params)
            if not isinstance(result.get("data"), list):
                raise MetaError("invalid_data")
            yield from result["data"]
            paging = result.get("paging") or {}
            if not isinstance(paging, dict):
                raise MetaError("invalid_data")
            if not paging.get("next"):
                return
            cursors = paging.get("cursors") or {}
            if not isinstance(cursors, dict):
                raise MetaError("invalid_data")
            cursor = cursors.get("after")
            if not isinstance(cursor, str) or not cursor or cursor in seen:
                raise MetaError("invalid_data")
            seen.add(cursor)
            params["after"] = cursor
        raise MetaError("timeout")
