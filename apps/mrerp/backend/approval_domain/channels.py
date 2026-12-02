"""External channels for approval notices.

ADR-0093 / OD-30: the ERP notification bell is the primary channel. WhatsApp goes through Meta's official
Cloud API with approved templates; it stays off until configured and can never break the ERP flow.
Secrets come from the environment only and are never logged or returned.
"""
import json
import logging
import os
import re
import urllib.error
import urllib.request

logger = logging.getLogger(__name__)
GRAPH_VERSION = os.getenv("MRERP_WHATSAPP_GRAPH_VERSION", "v21.0")
TIMEOUT_SECONDS = 10


class WhatsAppError(Exception):
    pass


def whatsapp_enabled():
    return os.getenv("MRERP_APPROVAL_WHATSAPP", "").lower() in {"1", "true", "on"}


def _config():
    token, phone_id = os.getenv("MRERP_WHATSAPP_TOKEN", ""), os.getenv("MRERP_WHATSAPP_PHONE_NUMBER_ID", "")
    if not token or not re.fullmatch(r"\d{5,30}", phone_id):
        raise WhatsAppError("Thiếu MRERP_WHATSAPP_TOKEN hoặc MRERP_WHATSAPP_PHONE_NUMBER_ID.")
    return token, phone_id


def normalize_number(value):
    """Digits only, international form; a Vietnamese 0xxxxxxxxx becomes 84xxxxxxxxx."""
    digits = re.sub(r"\D", "", value or "")
    if digits.startswith("0") and len(digits) == 10:
        digits = "84" + digits[1:]
    if not re.fullmatch(r"\d{8,15}", digits):
        raise WhatsAppError("Số WhatsApp không hợp lệ.")
    return digits


def send_template(to, template, language="vi", body_params=(), button_url_suffix=None):
    """POST one approved template message to the Cloud API. Returns the WhatsApp message id."""
    token, phone_id = _config()
    components = []
    if body_params:
        components.append({"type": "body", "parameters": [{"type": "text", "text": str(p)[:500]} for p in body_params]})
    if button_url_suffix:
        components.append({"type": "button", "sub_type": "url", "index": "0", "parameters": [{"type": "text", "text": str(button_url_suffix)}]})
    payload = {"messaging_product": "whatsapp", "to": normalize_number(to), "type": "template",
               "template": {"name": template, "language": {"code": language}, **({"components": components} if components else {})}}
    request = urllib.request.Request(f"https://graph.facebook.com/{GRAPH_VERSION}/{phone_id}/messages", data=json.dumps(payload).encode(),
                                     headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            data = json.loads(response.read().decode() or "{}")
    except urllib.error.HTTPError as exc:
        try:
            detail = json.loads(exc.read().decode() or "{}").get("error", {})
        except ValueError:
            detail = {}
        raise WhatsAppError(f"Meta từ chối ({exc.code}): {detail.get('message', 'không rõ lý do')}") from None
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise WhatsAppError(f"Không kết nối được Meta: {exc.__class__.__name__}") from None
    messages = data.get("messages") or []
    if not messages:
        raise WhatsAppError("Meta không trả về mã tin nhắn.")
    return messages[0].get("id", "")


def _send(employee, text):
    # Production wiring needs each approver's WhatsApp number in the ERP profile and an approved template (OD-30).
    raise WhatsAppError("Chưa có số WhatsApp trong hồ sơ hoặc chưa có mẫu tin được duyệt.")


def send_whatsapp(employee, text):
    """Best effort. Returns True only when a message was handed to Meta."""
    if not whatsapp_enabled():
        return False
    try:
        _send(employee, text)
        return True
    except Exception:  # noqa: BLE001 - an external channel must never fail the request
        logger.warning("approval whatsapp send failed", extra={"employee": str(getattr(employee, "pk", ""))})
        return False
