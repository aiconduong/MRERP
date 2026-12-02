"""ADR-0103: hold Webcake webhooks while the CRM backend is restarting, then deliver them.

Webcake sends each order once and does not retry. Before this buffer, a deploy that restarted crm-backend
answered 502 and the order was lost (10 lost on 14/11 and 18/11/2026). The buffer sits between the nginx
gateway and crm-backend:

- it forwards every POST to crm-backend and returns the backend's answer when the backend answers below 500;
- when crm-backend cannot be reached, times out, or answers 5xx, it writes the request to a spool file
  (0600, on a private volume) and answers 202, so Webcake counts the order as delivered;
- a background loop re-sends spooled requests, oldest first, and deletes each one once crm-backend answers
  below 500. The CRM receiver is idempotent per order, so a repeat after a slow answer is harmless.

Standard library only; no request body, phone number or token is ever logged.
"""
import base64
import http.client
import json
import logging
import os
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PATH = "/api/v1/crm/webcake-test/receive/"
UPSTREAM_HOST = os.environ.get("BUFFER_UPSTREAM_HOST", "crm-backend")
UPSTREAM_PORT = int(os.environ.get("BUFFER_UPSTREAM_PORT", "8000"))
SPOOL = Path(os.environ.get("BUFFER_SPOOL", "/spool"))
REJECTED = Path(os.environ.get("BUFFER_REJECTED", "/rejected"))  # ADR-0105: summaries read by crm-backend
MAX_REJECTED = 5000
TIMEOUT = float(os.environ.get("BUFFER_TIMEOUT", "15"))
RETRY_EVERY = float(os.environ.get("BUFFER_RETRY_EVERY", "10"))
MAX_BODY = 16384
MAX_INSPECT = 1024 * 1024  # an over-size body is read (never kept) only to log which order was refused
MAX_SPOOL = int(os.environ.get("BUFFER_MAX_SPOOL", "5000"))
FORWARD_HEADERS = ("Authorization", "Content-Type", "X-Request-ID")

log = logging.getLogger("webcake-buffer")


ORDER_KEYS = ("page_id", "display_id", "inserted_at", "location", "organization_id")


def order_fields(body):
    """Order identity only (page, order number, order time, page URL, workspace). Never name/phone/address/token."""
    fields = {}
    try:
        data = json.loads(body)
    except (ValueError, UnicodeDecodeError):
        return fields
    if isinstance(data, dict):
        for key in ORDER_KEYS:
            value = data.get(key)
            if value not in (None, ""):
                text = str(value)[:300 if key == "location" else 64]
                fields[key] = "".join(c for c in text if c.isalnum() or c in "-:T._/?=&%+ ")
    return fields


def identity(body):
    fields = order_fields(body)
    return "size=%s page_id=%s display_id=%s inserted_at=%s" % (
        len(body), fields.get("page_id", "-"), fields.get("display_id", "-"), fields.get("inserted_at", "-"))


def keep_summary(trace, status, reason, body):
    """Write a small summary file for crm-backend (shared volume). Losing it must never break the reply."""
    try:
        REJECTED.mkdir(parents=True, exist_ok=True)
        if sum(1 for _ in REJECTED.glob("*.json")) >= MAX_REJECTED:
            return
        name = f"{time.time_ns():020d}-{uuid.uuid4().hex[:8]}.json"
        tmp = REJECTED / f".{name}.tmp"
        tmp.write_text(json.dumps({"received_at": time.time(), "reason": reason, "status": status, "size": len(body),
                                   "trace": trace, "order": order_fields(body)}))
        os.replace(tmp, REJECTED / name)
    except OSError as exc:
        log.error("buffer: trace=%s could not keep refusal summary (%s)", trace, type(exc).__name__)


def log_refusal(trace, status, reason, body):
    log.warning("buffer: trace=%s rejected status=%s reason=%s %s", trace, status, reason, identity(body))
    if reason == "too_large":
        keep_summary(trace, status, reason, body)


def forward(headers, body):
    """POST to crm-backend. Returns (status, body) or raises OSError/HTTPException when unreachable."""
    conn = http.client.HTTPConnection(UPSTREAM_HOST, UPSTREAM_PORT, timeout=TIMEOUT)
    try:
        send = {k: v for k, v in headers.items() if v}
        send["Host"] = UPSTREAM_HOST
        send["Content-Length"] = str(len(body))
        conn.request("POST", PATH, body=body, headers=send)
        response = conn.getresponse()
        return response.status, response.read()
    finally:
        conn.close()


def spool_write(headers, body):
    SPOOL.mkdir(parents=True, exist_ok=True)
    if sum(1 for _ in SPOOL.glob("*.json")) >= MAX_SPOOL:
        raise OSError("spool full")
    name = f"{time.time_ns():020d}-{uuid.uuid4().hex[:8]}.json"
    tmp = SPOOL / f".{name}.tmp"
    data = json.dumps({"received_at": time.time(), "headers": headers, "body": base64.b64encode(body).decode()})
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, SPOOL / name)
    return name


def drain_once():
    """Re-send spooled requests oldest first; stop at the first one the backend still cannot take."""
    if not SPOOL.exists():
        return 0
    sent = 0
    for item in sorted(SPOOL.glob("*.json")):
        try:
            data = json.loads(item.read_text())
            status, _ = forward(data["headers"], base64.b64decode(data["body"]))
        except (OSError, http.client.HTTPException) as exc:
            log.warning("buffer: backend still unavailable (%s), %s waiting", type(exc).__name__, pending())
            return sent
        except (ValueError, KeyError):
            log.error("buffer: unreadable spool file %s kept aside", item.name)
            item.rename(item.with_suffix(".bad"))
            continue
        if status >= 500:
            log.warning("buffer: backend answered %s, %s waiting", status, pending())
            return sent
        item.unlink()
        sent += 1
        log.info("buffer: delivered held request %s -> %s", item.name, status)
    return sent


def pending():
    return sum(1 for _ in SPOOL.glob("*.json")) if SPOOL.exists() else 0


def drain_forever(stop):
    while not stop.wait(RETRY_EVERY):
        try:
            drain_once()
        except Exception:  # never let the loop die
            log.exception("buffer: drain loop error")


class Handler(BaseHTTPRequestHandler):
    server_version = "webcake-buffer"
    sys_version = ""

    def log_message(self, fmt, *args):  # no URLs, IPs or bodies in logs
        pass

    def reply(self, status, body=b"", content_type="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/healthz":
            return self.reply(200, json.dumps({"ok": True, "pending": pending()}).encode())
        return self.reply(404)

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        trace = self.headers.get("X-Request-ID") or "-"
        if self.path != PATH:
            log_refusal(trace, 404, "wrong_path", self.rfile.read(min(length, MAX_INSPECT)))
            return self.reply(404)
        if length > MAX_BODY:
            log_refusal(trace, 413, "too_large", self.rfile.read(min(length, MAX_INSPECT)))
            return self.reply(413)
        body = self.rfile.read(length)
        headers = {k: self.headers.get(k, "") for k in FORWARD_HEADERS}
        # Keep order: while older requests are waiting, new ones wait behind them.
        if pending() == 0:
            try:
                status, answer = forward(headers, body)
                if status < 500:
                    log.info("buffer: trace=%s passed -> %s", trace, status)
                    if status >= 400:
                        log_refusal(trace, status, "backend", body)
                    return self.reply(status, answer)
                reason = f"backend {status}"
            except (OSError, http.client.HTTPException) as exc:
                reason = type(exc).__name__
        else:
            reason = "older requests waiting"
        try:
            name = spool_write(headers, body)
        except OSError as exc:
            log.error("buffer: trace=%s could not hold request (%s)", trace, exc)
            return self.reply(503, b'{"detail":"buffer unavailable"}')
        log.warning("buffer: trace=%s held as %s (%s)", trace, name, reason)
        return self.reply(202, b'{"queued":true}')


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    stop = threading.Event()
    threading.Thread(target=drain_forever, args=(stop,), daemon=True).start()
    server = ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("BUFFER_PORT", "8090"))), Handler)
    log.info("buffer: listening, %s waiting in spool", pending())
    try:
        server.serve_forever()
    finally:
        stop.set()


if __name__ == "__main__":
    main()
