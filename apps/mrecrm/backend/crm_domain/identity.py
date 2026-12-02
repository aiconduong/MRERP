import json
from http.cookies import SimpleCookie, CookieError
from types import SimpleNamespace
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError, URLError
from django.conf import settings
from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed, APIException, PermissionDenied


class IdentityUnavailable(APIException):
    status_code = 503
    default_detail = "Chưa xác minh được phiên MRERP. Thử lại sau."


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_context(request, *, rewards=False):
    try:
        jar = SimpleCookie()
        jar.load(request.headers.get("Cookie", ""))
    except CookieError:
        raise AuthenticationFailed("Phiên đăng nhập không hợp lệ.")
    if settings.MRERP_SESSION_COOKIE_NAME not in jar:
        raise AuthenticationFailed("Đăng nhập MRERP để tiếp tục.")
    cookies = "; ".join(f"{k}={jar[k].value}" for k in (settings.MRERP_SESSION_COOKIE_NAME, settings.MRERP_CSRF_COOKIE_NAME) if k in jar)
    headers = {"Cookie": cookies, "Accept": "application/json"}
    for key in ("X-CSRFToken", "Origin", "Referer"):
        if request.headers.get(key):
            headers[key] = request.headers[key]
    method = "GET" if request.method in {"GET", "HEAD", "OPTIONS"} else "POST"
    # Fixed sibling endpoint: never accept a caller-supplied context URL.
    context_url = settings.MRERP_CONTEXT_URL
    if rewards:
        context_url = context_url.rsplit('/context/', 1)[0] + '/rewards-context/'
    if settings.APP_ENV == 'production':
        from .service_signature import sign_context
        try:
            headers['X-MRERP-Service'] = sign_context(headers, method, context_url)
        except Exception:
            raise IdentityUnavailable() from None
    req = Request(context_url, headers=headers, method=method, data=b"" if method == "POST" else None)
    try:
        with build_opener(NoRedirect).open(req, timeout=5) as response:
            data = json.loads(response.read(2 * 1024 * 1024))
    except HTTPError as exc:
        if exc.code in {401, 403}:
            # Only interpret known ERP codes; never relay arbitrary upstream errors.
            try:
                denial = json.loads(exc.read(8192))
            except (ValueError, OSError):
                denial = {}
            code = denial.get("code") if isinstance(denial, dict) else None
            if code in {"not_authenticated", "authentication_failed"} or exc.code == 401:
                raise AuthenticationFailed("Phiên đăng nhập đã hết hiệu lực. Vui lòng đăng nhập lại; bộ lọc báo cáo được giữ nguyên.") from None
            if method == "POST" and isinstance(denial, dict) and str(denial.get("detail", "")).startswith("CSRF Failed"):
                raise PermissionDenied("Chưa xác minh được thao tác. Tải lại trang rồi thử lại.") from None
            raise PermissionDenied("ERP từ chối quyền truy cập CRM. Kiểm tra quyền CRM và trạng thái nhân sự của tài khoản hiện tại.") from None
        raise IdentityUnavailable() from None
    except (URLError, TimeoutError, ValueError, OSError):
        raise IdentityUnavailable() from None
    roles = {'rewards_reader'} if rewards else {"ceo", "leader", "accountant", "ads", "viewer"}
    if not isinstance(data, dict) or data.get("role") not in roles or not data.get("employee_uuid") or not isinstance(data.get("teams"), list) or not isinstance(data.get("employees"), list):
        raise IdentityUnavailable()
    if rewards and data.get('purpose') != 'rewards_leaderboard':
        raise IdentityUnavailable()
    if not rewards:
        from .history_access import unrestricted
        data['history_unrestricted'] = unrestricted(data)
        from .ads_units import with_google_units
        try:
            with_google_units(data)  # ADR-0108
        except Exception:  # noqa: BLE001 - a unit list is presentation; never block sign-in on it
            pass
        from .erp_ads_codes import sync_quietly
        sync_quietly(data)  # ADR-0121: Ads codes on ERP profiles fill the Team's code table
    if not rewards and method == 'POST' and data.get('team_read_access'):
        # Broader read access never grants mutation access, including to a
        # Backoffice Leader whose readable Teams exceed managed Teams.
        if data['role'] == 'viewer':
            raise PermissionDenied('Chỉ có quyền xem dữ liệu CRM.')
        data['teams'] = data.get('write_teams', [])
        ids = {t['uuid'] for t in data['teams']}
        for key in ('employees', 'performance_employees', 'former_employees'):
            data[key] = [e for e in data.get(key, []) if e['team_uuid'] in ids]
        data['team_read_access'] = False
        data['company_scope'] = data.get('company_scope', False) and data['role'] in {'ceo', 'accountant'}
    return data


class MRERPSessionBridge(BaseAuthentication):
    def authenticate(self, request):
        context = fetch_context(request)
        return SimpleNamespace(is_authenticated=True, pk=context["employee_uuid"], context=context), context


class RewardsSessionBridge(BaseAuthentication):
    def authenticate(self, request):
        context = fetch_context(request, rewards=True)
        return SimpleNamespace(is_authenticated=True, pk=context['employee_uuid'], context=context), context
