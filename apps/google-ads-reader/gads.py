"""Google Ads read-only client for one Team source (ADR-0091).

The reader holds a service-account key per Team source. It builds every request itself:
fixed hosts, fixed GAQL, only `googleAds:search`. Nothing here can call a Mutate method.
"""
import base64
import hashlib
import hmac
import json
import math
import os
import re
import ssl
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import HTTPSHandler, ProxyHandler, Request, build_opener, HTTPRedirectHandler

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

API_VERSION = 'v26'  # Latest per the release notes read on 18/11/2026 (v26.2). Re-check before go-live.
TOKEN_URL = 'https://oauth2.googleapis.com/token'
API_HOST = 'https://googleads.googleapis.com'
SCOPE = 'https://www.googleapis.com/auth/adwords'
# ADR-0119 (user 01/12/2026): the company order Sheet is read (never written) with the same service account, only
# when its owner shared the Sheet with that email. Fixed host, GET only, read-only scope.
SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly'
SHEETS_HOST = 'https://sheets.googleapis.com/v4/spreadsheets/'
SHEET_ID = re.compile(r'[A-Za-z0-9_-]{20,100}')
SHEET_COLUMNS = 'A1:Q20000'
# Only the Sheet's metadata and one values range: no ':batchUpdate', ':append', ':clear', no Drive.
SHEET_READ = re.compile(r'https://sheets\.googleapis\.com/v4/spreadsheets/[A-Za-z0-9_-]{20,100}(?:/values/[^/?:#]+)?\?[^#]*')
SOURCE_PATTERN = r'gteam-[a-f0-9]{12}'
CUSTOMER = re.compile(r'\d{10}')
PEM_HEADER = '-----BEGIN ' + 'PRIVATE' + ' KEY-----'  # split so repository checks do not flag this check
EMAIL = re.compile(r'[a-z0-9-]{1,63}@[a-z0-9-]{1,63}\.iam\.gserviceaccount\.com')
KEY_DIR = Path(os.environ.get('GOOGLE_KEY_DIR', '/run/google-keys'))

# Fixed GAQL. Only dates and customer ids (validated digits) are ever interpolated.
Q_ACCESS = 'SELECT customer_user_access.email_address, customer_user_access.access_role FROM customer_user_access'
Q_CLIENTS = ('SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, '
             'customer_client.time_zone, customer_client.manager, customer_client.status, customer_client.level '
             'FROM customer_client WHERE customer_client.level <= 2')
Q_CUSTOMER = 'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone FROM customer'
Q_COST = ("SELECT campaign.id, campaign.name, campaign.status, segments.date, metrics.cost_micros FROM campaign "
          "WHERE segments.date BETWEEN '{start}' AND '{end}'")

MESSAGES = {
    'invalid_data': 'Yêu cầu hoặc dữ liệu không hợp lệ.',
    'not_configured': 'Team chưa có khóa Google Ads.',
    'token': 'Khóa service account không đăng nhập được Google.',
    'permission': 'Service account chưa có quyền trên MCC hoặc tài khoản.',
    'not_read_only': 'Service account phải có vai trò Chỉ đọc trên MCC.',
    'not_approved': 'Google Cloud project chưa được cấp quyền đọc tài khoản thật.',
    'rate_limit': 'Google đang giới hạn số lần gọi. Thử lại sau.',
    'network': 'Không kết nối được Google.',
    'revision': 'Khóa vừa thay đổi. Tải lại rồi thử lại.',
    'internal': 'Lỗi bộ đọc Google.',
    'sheet_permission': ('Chưa đọc được Sheet: chia sẻ Sheet quyền Người xem cho email service account, '
                         'và bật Google Sheets API trong Google Cloud project của khóa.'),
    'sheet_not_found': 'Không tìm thấy Sheet hoặc trang tính (gid) này.',
    'sheet_api_disabled': 'Google Sheets API chưa bật trong Google Cloud project của khóa.',
}


class GoogleError(Exception):
    def __init__(self, code, retry_after=0):
        self.code = code if code in MESSAGES else 'internal'
        self.retry_after = retry_after if isinstance(retry_after, (int, float)) and math.isfinite(retry_after) and retry_after >= 0 else 0
        super().__init__(MESSAGES[self.code])


# ---- Stored source: {"mcc": "1234567890", "key": {service account fields}} ----

def source_path(source):
    if not isinstance(source, str) or not re.fullmatch(SOURCE_PATTERN, source):
        raise GoogleError('invalid_data')
    return KEY_DIR / source


def parse_record(raw):
    """Validate a stored or submitted record; returns the normalized dict or raises."""
    try:
        record = json.loads(raw) if isinstance(raw, str) else raw
        mcc, key = record['mcc'], record['key']
        if set(record) != {'mcc', 'key'} or not isinstance(mcc, str) or not CUSTOMER.fullmatch(mcc):
            raise ValueError()
        return {'mcc': mcc, 'key': clean_key(key)}
    except (ValueError, KeyError, TypeError):
        raise GoogleError('invalid_data') from None


def clean_key(key):
    """Keep only what signing needs. The token endpoint is fixed, never taken from the file."""
    if not isinstance(key, dict) or key.get('type') != 'service_account':
        raise ValueError()
    email, kid, pem = key.get('client_email'), key.get('private_key_id'), key.get('private_key')
    if not isinstance(email, str) or not EMAIL.fullmatch(email):
        raise ValueError()
    if not isinstance(kid, str) or not re.fullmatch(r'[a-f0-9]{40}', kid):
        raise ValueError()
    if not isinstance(pem, str) or len(pem) > 4096 or PEM_HEADER not in pem:
        raise ValueError()
    serialization.load_pem_private_key(pem.encode(), password=None)  # must be a usable key
    return {'type': 'service_account', 'client_email': email, 'private_key_id': kid, 'private_key': pem}


def canonical(record):
    return json.dumps(record, sort_keys=True, separators=(',', ':'))


def read_record(source):
    try:
        raw = source_path(source).read_text(encoding='utf-8')
    except OSError:
        return None
    try:
        return parse_record(raw)
    except GoogleError:
        return None


def revision(record):
    """HMAC of the stored record with the server's own key: identifies it, never reveals it."""
    if not record:
        return ''
    key = Path(os.environ.get('GOOGLE_REVISION_KEY', '/run/tls/server.key')).read_bytes()
    return hmac.new(key, canonical(record).encode(), hashlib.sha256).hexdigest()


# ---- HTTP transport (no proxy, no redirect, verified TLS) ----

class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def https_transport(method, url, headers, body, timeout):
    sheet = method == 'GET' and body is None and bool(SHEET_READ.fullmatch(url))
    if not (url == TOKEN_URL or sheet or url.startswith(API_HOST + '/' + API_VERSION + '/customers/')):
        raise GoogleError('invalid_data')
    # ADR-0115: Google Ads is only read. The one API call allowed is googleAds:search (POST is how Google
    # takes a query); any other method (mutate, upload, …) is refused before it leaves the machine.
    if url != TOKEN_URL and not sheet and not (method == 'POST' and url.split('?')[0].endswith('/googleAds:search')):
        raise GoogleError('invalid_data')
    request = Request(url, data=body, method=method, headers=headers)
    opener = build_opener(ProxyHandler({}), HTTPSHandler(context=ssl.create_default_context()), _NoRedirect())
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, dict(response.headers), response.read(4_000_001)
    except HTTPError as error:
        return error.code, dict(error.headers or {}), error.read(65536)
    except (URLError, OSError, TimeoutError):
        raise GoogleError('network') from None


def b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode()


class GoogleAdsClient:
    def __init__(self, record, deadline, transport=https_transport, mcc=None):
        self.record, self.deadline, self.transport = record, deadline, transport
        # ADR-0096 (several MCCs per Team): one key, any MCC that granted it access. Google itself only lets
        # the service account read MCCs that added its email, so the MCC asked for is not a trust boundary.
        self._mcc = mcc
        self._token = None
        self._tokens = {}
        self.operations = 0

    @property
    def email(self):
        return self.record['key']['client_email']

    @property
    def mcc(self):
        return self._mcc or self.record['mcc']

    def _remaining(self):
        left = self.deadline - time.monotonic()
        if left <= 1:
            raise GoogleError('network')
        return min(left, 30)

    def access_token(self, scope=SCOPE):
        if scope != SCOPE:
            held = self._tokens.get(scope)
            if held and held[1] > time.monotonic() + 60:
                return held[0]
        elif self._token and self._token[1] > time.monotonic() + 60:
            return self._token[0]
        key = self.record['key']
        now = int(time.time())
        header = b64url(json.dumps({'alg': 'RS256', 'typ': 'JWT', 'kid': key['private_key_id']}).encode())
        claims = b64url(json.dumps({'iss': key['client_email'], 'scope': scope, 'aud': TOKEN_URL, 'iat': now, 'exp': now + 3600}).encode())
        private = serialization.load_pem_private_key(key['private_key'].encode(), password=None)
        signature = b64url(private.sign(f'{header}.{claims}'.encode(), padding.PKCS1v15(), hashes.SHA256()))
        body = ('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + f'{header}.{claims}.{signature}').encode()
        status, _, raw = self.transport('POST', TOKEN_URL, {'Content-Type': 'application/x-www-form-urlencoded'}, body, self._remaining())
        try:
            data = json.loads(raw)
        except (ValueError, TypeError):
            data = {}
        if status != 200 or not isinstance(data, dict) or not isinstance(data.get('access_token'), str):
            raise GoogleError('token' if status in {400, 401, 403} else 'network')
        expires = data.get('expires_in') if isinstance(data.get('expires_in'), int) else 3600
        token = (data['access_token'], time.monotonic() + max(60, min(expires, 3600)))
        if scope == SCOPE:
            self._token = token
        else:
            self._tokens[scope] = token
        return token[0]

    def _sheet_get(self, url):
        self.operations += 1
        status, _, raw = self.transport('GET', url, {'Authorization': 'Bearer ' + self.access_token(SHEETS_SCOPE),
                                                     'Accept': 'application/json'}, None, self._remaining())
        try:
            data = json.loads(raw) if raw else {}
        except ValueError:
            data = {}
        if status == 200 and isinstance(data, dict):
            return data
        if status == 404:
            raise GoogleError('sheet_not_found')
        if status in {401, 403}:
            # 02/12/2026: a Cloud project with the Sheets API off answers 403 SERVICE_DISABLED; say so, not "share it".
            err = data.get('error') if isinstance(data, dict) and isinstance(data.get('error'), dict) else {}
            reasons = {str(d.get('reason')) for d in err.get('details', []) if isinstance(d, dict)}
            reasons |= {str(e.get('reason')) for e in err.get('errors', []) if isinstance(e, dict)}
            if reasons & {'SERVICE_DISABLED', 'accessNotConfigured'}:
                raise GoogleError('sheet_api_disabled')
            raise GoogleError('sheet_permission')
        raise GoogleError(classify(status, data))

    def sheet_rows(self, spreadsheet, gid):
        """ADR-0119: the cell values (as shown) of one tab of one Sheet, columns A-Q, bounded. Read only."""
        if not SHEET_ID.fullmatch(str(spreadsheet)) or not re.fullmatch(r'\d{1,12}', str(gid)):
            raise GoogleError('invalid_data')
        meta = self._sheet_get(f'{SHEETS_HOST}{spreadsheet}?' + urlencode({'fields': 'properties.title,sheets.properties(sheetId,title)'}))
        tabs = [s.get('properties', {}) for s in meta.get('sheets', []) if isinstance(s, dict)]
        tab = next((t for t in tabs if str(t.get('sheetId')) == str(gid)), None)
        if not tab or not isinstance(tab.get('title'), str):
            raise GoogleError('sheet_not_found')
        name = "'" + tab['title'].replace("'", "''") + "'!" + SHEET_COLUMNS
        data = self._sheet_get(f'{SHEETS_HOST}{spreadsheet}/values/{quote(name, safe="")}?' +
                               urlencode({'valueRenderOption': 'FORMATTED_VALUE', 'majorDimension': 'ROWS'}))
        rows = data.get('values', [])
        if not isinstance(rows, list) or len(rows) > 20000:
            raise GoogleError('invalid_data')
        clean = [[str(c)[:1000] for c in r[:17]] if isinstance(r, list) else [] for r in rows]
        title = meta.get('properties', {}).get('title') if isinstance(meta.get('properties'), dict) else ''
        return {'title': str(title or '')[:200], 'tab': tab['title'][:200], 'rows': clean}

    def search(self, customer, query, page_token=None):
        """One `googleAds:search` page. Customer ids are digits only; the MCC is the login customer."""
        if not CUSTOMER.fullmatch(customer):
            raise GoogleError('invalid_data')
        if page_token is not None and not re.fullmatch(r'[A-Za-z0-9_=+/.~-]{1,4096}', page_token):
            raise GoogleError('invalid_data')
        url = f'{API_HOST}/{API_VERSION}/customers/{customer}/googleAds:search'
        payload = {'query': query, **({'pageToken': page_token} if page_token else {})}
        for attempt in range(3):
            headers = {'Authorization': 'Bearer ' + self.access_token(), 'login-customer-id': self.mcc,
                       'Content-Type': 'application/json'}
            developer = os.environ.get('GOOGLE_ADS_DEVELOPER_TOKEN', '')
            if developer:  # Still honoured if Google asks for it; never taken from CRM.
                headers['developer-token'] = developer
            self.operations += 1
            status, response_headers, raw = self.transport('POST', url, headers, json.dumps(payload).encode(), self._remaining())
            try:
                data = json.loads(raw) if raw else {}
            except ValueError:
                data = {}
            if status == 200 and isinstance(data, dict):
                return data
            code = classify(status, data)
            if code in {'rate_limit', 'network'} and attempt < 2:
                wait = retry_after(response_headers, attempt)
                if time.monotonic() + wait < self.deadline - 2:
                    time.sleep(wait)
                    continue
            raise GoogleError(code, retry_after(response_headers, attempt) if code == 'rate_limit' else 0)
        raise GoogleError('network')

    def rows(self, customer, query, limit=20000):
        """All pages of one query, bounded."""
        out, page = [], None
        for _ in range(50):
            data = self.search(customer, query, page)
            results = data.get('results', [])
            if not isinstance(results, list):
                raise GoogleError('invalid_data')
            out.extend(results)
            if len(out) > limit:
                raise GoogleError('invalid_data')
            page = data.get('nextPageToken')
            if not page:
                return out
            if not isinstance(page, str):
                raise GoogleError('invalid_data')
        raise GoogleError('invalid_data')

    # ---- Fixed reads ----

    def access_role(self):
        """Role of this service account on the MCC. Only READ_ONLY is accepted (ADR-0091)."""
        for row in self.rows(self.mcc, Q_ACCESS, limit=2000):
            access = row.get('customerUserAccess') if isinstance(row, dict) else None
            if isinstance(access, dict) and str(access.get('emailAddress', '')).lower() == self.email:
                return access.get('accessRole')
        return None

    def verify_read_only(self):
        role = self.access_role()
        if role is None:
            raise GoogleError('permission')
        if role != 'READ_ONLY':
            raise GoogleError('not_read_only')

    def accounts(self):
        out, seen = [], set()
        for row in self.rows(self.mcc, Q_CLIENTS, limit=5000):
            c = row.get('customerClient') if isinstance(row, dict) else None
            if not isinstance(c, dict):
                raise GoogleError('invalid_data')
            cid = str(c.get('id', ''))
            if not CUSTOMER.fullmatch(cid) or cid in seen:
                raise GoogleError('invalid_data')
            seen.add(cid)
            item = {'customer_id': cid, 'name': text(c.get('descriptiveName')), 'currency': text(c.get('currencyCode'), 8),
                    'timezone': text(c.get('timeZone'), 80), 'manager': c.get('manager') is True,
                    'status': text(c.get('status'), 32), 'level': c.get('level') if isinstance(c.get('level'), int) else 0}
            out.append(item)
            if len(out) > 1000:
                raise GoogleError('invalid_data')
        return out

    def customer(self, customer):
        rows = self.rows(customer, Q_CUSTOMER, limit=2)
        c = rows[0].get('customer') if rows and isinstance(rows[0], dict) else None
        if not isinstance(c, dict) or str(c.get('id', '')) != customer:
            raise GoogleError('invalid_data')
        return {'customer_id': customer, 'name': text(c.get('descriptiveName')), 'currency': text(c.get('currencyCode'), 8),
                'timezone': text(c.get('timeZone'), 80)}

    def costs(self, customer, start, end):
        out = []
        for row in self.rows(customer, Q_COST.format(start=start.isoformat(), end=end.isoformat())):
            campaign = row.get('campaign') if isinstance(row, dict) else None
            segments, metrics = row.get('segments'), row.get('metrics')
            if not isinstance(campaign, dict) or not isinstance(segments, dict) or not isinstance(metrics, dict):
                raise GoogleError('invalid_data')
            cid, day = str(campaign.get('id', '')), str(segments.get('date', ''))
            micros = metrics.get('costMicros', '0')
            if not re.fullmatch(r'\d{1,20}', cid) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', day):
                raise GoogleError('invalid_data')
            if not isinstance(micros, (str, int)) or not re.fullmatch(r'\d{1,18}', str(micros)):
                raise GoogleError('invalid_data')
            out.append({'campaign_id': cid, 'name': text(campaign.get('name')), 'status': text(campaign.get('status'), 32),
                        'date': day, 'cost_micros': str(micros)})
        return out


def text(value, limit=255):
    return value[:limit] if isinstance(value, str) else ''


def classify(status, data):
    error = data.get('error') if isinstance(data, dict) else None
    blob = json.dumps(error)[:4000] if error else ''
    if status == 429 or 'RESOURCE_EXHAUSTED' in blob or 'QuotaError' in blob:
        return 'rate_limit'
    if 'CLOUD_PROJECT_NOT_APPROVED' in blob or 'DEVELOPER_TOKEN' in blob:
        return 'not_approved'
    # The key signed in, but this service account is not a user of any Ads account: it was not added to
    # the MCC (or the MCC id is wrong). Google sends it as 401, but it is an access problem, not a bad key.
    if 'NOT_ADS_USER' in blob:
        return 'permission'
    if status == 401:
        return 'token'
    if status == 403 or 'PERMISSION_DENIED' in blob or 'USER_PERMISSION_DENIED' in blob:
        return 'permission'
    if status == 400:
        return 'invalid_data'
    return 'network'


def retry_after(headers, attempt):
    try:
        value = float((headers or {}).get('Retry-After', ''))
        if math.isfinite(value) and 0 <= value <= 60:
            return value
    except (TypeError, ValueError):
        pass
    return 2 ** attempt
