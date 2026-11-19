"""External channels for approval notices.

ADR-0093 / OD-30: WhatsApp is wanted but no sending channel is chosen yet. The ERP notification bell is the
primary channel; this hook stays off until a provider is decided, and it can never break the ERP flow.
"""
import logging
import os

logger = logging.getLogger(__name__)


def whatsapp_enabled():
    return os.getenv("MRERP_APPROVAL_WHATSAPP", "").lower() in {"1", "true", "on"}


def _send(employee, text):  # pragma: no cover - replaced once OD-30 picks a provider
    raise NotImplementedError("No WhatsApp provider configured (OD-30).")


def send_whatsapp(employee, text):
    """Best effort. Returns True only when a message was handed to a provider."""
    if not whatsapp_enabled():
        return False
    try:
        _send(employee, text)
        return True
    except Exception:  # noqa: BLE001 - an external channel must never fail the request
        logger.warning("approval whatsapp send failed", extra={"employee": str(getattr(employee, "pk", ""))})
        return False
