"""Google Ads reader (ADR-0091): mTLS, no database, fixed read-only operations per Team source.

Port 8443 (GET): /v1/<source>/status | /accounts | /costs?account=&from=&to= | /sheet?id=&gid= (ADR-0119)   (all take ?revision=)
Port 8444 (POST, separate certificate dir): /configuration/status | challenge | rotate | restore | remove
"""
import base64
import hmac
import json
import os
import re
import secrets
import ssl
import threading
import time
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit
from uuid import UUID

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from gads import (CUSTOMER, SHEET_ID, SOURCE_PATTERN, GoogleAdsClient, GoogleError, canonical, https_transport,
                  parse_record, read_record, revision, source_path)

SLOTS = threading.BoundedSemaphore(2)
TRANSPORT = {'send': https_transport}  # replaced by fakes in tests only


def client_for(record, seconds, mcc=None):
    return GoogleAdsClient(record, time.monotonic() + seconds, TRANSPORT['send'], mcc=mcc)


# ---------------- Data API ----------------

def parse_target(target):
    if len(target) > 2048 or '%' in target.split('?', 1)[0]:
        raise GoogleError('invalid_data')
    url = urlsplit(target)
    if url.scheme or url.netloc or url.fragment:
        raise GoogleError('invalid_data')
    match = re.fullmatch(r'/v1/(' + SOURCE_PATTERN + r')/(status|accounts|costs|sheet)', url.path)
    if not match:
        raise GoogleError('invalid_data')
    pairs = parse_qsl(url.query, keep_blank_values=True, strict_parsing=bool(url.query))
    query = dict(pairs)
    if len(query) != len(pairs):
        raise GoogleError('invalid_data')
    source, kind = match[1], match[2]
    allowed = {'revision', 'mcc'} | ({'account', 'from', 'to'} if kind == 'costs' else {'id', 'gid'} if kind == 'sheet' else set())
    if set(query) - allowed or ('revision' in query and not re.fullmatch(r'[a-f0-9]{64}', query['revision'])):
        raise GoogleError('invalid_data')
    if 'mcc' in query and not CUSTOMER.fullmatch(query['mcc']):
        raise GoogleError('invalid_data')
    if kind == 'sheet' and not ({'id', 'gid'} <= set(query) and SHEET_ID.fullmatch(query['id']) and re.fullmatch(r'\d{1,12}', query['gid'])):
        raise GoogleError('invalid_data')
    if kind == 'costs':
        if set(query) - {'revision', 'mcc'} != {'account', 'from', 'to'} or not CUSTOMER.fullmatch(query['account']):
            raise GoogleError('invalid_data')
        try:
            start, end = date.fromisoformat(query['from']), date.fromisoformat(query['to'])
        except ValueError:
            raise GoogleError('invalid_data') from None
        if not 0 <= (end - start).days <= 30 or end > date.today():
            raise GoogleError('invalid_data')
        query['start'], query['end'] = start, end
    return source, kind, query


def dispatch(target):
    source, kind, query = parse_target(target)
    record = read_record(source)
    if not record:
        raise GoogleError('not_configured')
    current = revision(record)
    if query.get('revision') and not hmac.compare_digest(query['revision'], current):
        raise GoogleError('revision')
    client = client_for(record, 120, query.get('mcc'))  # the MCC asked for, else the one saved with the key
    if kind == 'status':
        client.verify_read_only()
        result = {'configured': True, 'identity': client.email, 'mcc': client.mcc}
    elif kind == 'sheet':
        result = client.sheet_rows(query['id'], query['gid'])  # ADR-0119: no Ads call, no write
    elif kind == 'accounts':
        client.verify_read_only()
        result = {'data': client.accounts()}
    else:
        if query['account'] not in {a['customer_id'] for a in client.accounts()}:
            raise GoogleError('permission')  # only accounts under this Team's MCC
        result = {'account': client.customer(query['account']),
                  'data': client.costs(query['account'], query['start'], query['end'])}
    # Never splice pages from two keys; never reflect key material.
    if revision(read_record(source)) != current:
        raise GoogleError('revision')
    secret = record['key']['private_key']
    if secret[40:80] in json.dumps(result):
        raise GoogleError('invalid_data')
    return result | {'revision': current, 'operations': client.operations}


# ---------------- Configuration API ----------------

def write_secret(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name('.rotation-' + secrets.token_hex(12))
    try:
        with temporary.open('x', encoding='utf-8') as stream:
            os.chmod(temporary, 0o600)
            stream.write(value)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def previous_path(source):
    path = source_path(source)
    return path.with_name(path.name + '.previous')


def read_previous(source):
    try:
        return parse_record(previous_path(source).read_text(encoding='utf-8'))
    except (OSError, GoogleError):
        return None


def unpack(value, maximum):
    if not isinstance(value, str) or len(value) > maximum * 2:
        raise GoogleError('invalid_data')
    try:
        raw = base64.b64decode(value, validate=True)
    except ValueError:
        raise GoogleError('invalid_data') from None
    if len(raw) > maximum:
        raise GoogleError('invalid_data')
    return raw


class Configuration:
    def __init__(self):
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        self.pending, self.issued, self.rotated = {}, {}, {}
        self.lock = threading.Lock()

    def state(self, source):
        record, previous = read_record(source), read_previous(source)
        saved = None
        if previous:
            try:
                saved = int(previous_path(source).stat().st_mtime)
            except OSError:
                saved = None
        return {'configured': bool(record), 'revision': revision(record), 'source': source,
                'mcc': record['mcc'] if record else None, 'identity': record['key']['client_email'] if record else None,
                'previous': {'configured': bool(previous), 'revision': revision(previous) if previous else None,
                             'mcc': previous['mcc'] if previous else None, 'saved_at': saved}}

    def verified(self, record):
        """A key is kept only if it signs in, is READ_ONLY on its MCC and sees at least one account."""
        client = client_for(record, 25)
        client.verify_read_only()
        accounts = client.accounts()
        if not any(not a['manager'] for a in accounts):
            raise GoogleError('permission')
        return accounts

    def challenge(self, actor, source):
        now = time.monotonic()
        with self.lock:
            self.pending = {k: v for k, v in self.pending.items() if v['expires'] > now}
            recent = [t for t in self.issued.get(actor, []) if now - t < 60]
            if len(recent) >= 4 or len(self.pending) >= 16:
                raise GoogleError('rate_limit', 60)
            self.issued[actor] = recent + [now]
            nonce = secrets.token_urlsafe(32)
            current = self.state(source)['revision']
            self.pending[nonce] = {'actor': actor, 'revision': current, 'source': source, 'expires': now + 300}
            public = self.key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
            return {'nonce': nonce, 'revision': current, 'public_key': base64.b64encode(public).decode(), 'expires_in': 300}

    def rotate(self, actor, envelope, source):
        if not isinstance(envelope, dict) or set(envelope) != {'nonce', 'key', 'iv', 'ciphertext'}:
            raise GoogleError('invalid_data')
        nonce = envelope['nonce']
        if not isinstance(nonce, str) or len(nonce) > 64:
            raise GoogleError('invalid_data')
        if not self.lock.acquire(blocking=False):
            raise GoogleError('rate_limit', 60)
        try:
            item = self.pending.pop(nonce, None)
            if not item or item['actor'] != actor or item['source'] != source or item['expires'] <= time.monotonic():
                raise GoogleError('revision')
            if self.rotated.get(actor, 0) > time.monotonic() - 60:
                raise GoogleError('rate_limit', 60)
            if item['revision'] != self.state(source)['revision']:
                raise GoogleError('revision')
            try:
                aes = self.key.decrypt(unpack(envelope['key'], 384), padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
                iv = unpack(envelope['iv'], 12)
                if len(aes) != 32 or len(iv) != 12:
                    raise ValueError()
                payload = json.loads(AESGCM(aes).decrypt(iv, unpack(envelope['ciphertext'], 16000), nonce.encode()))
                if not isinstance(payload, dict) or set(payload) != {'key', 'mcc', 'revision', 'source', 'actor'}:
                    raise ValueError()
                if payload['revision'] != item['revision'] or payload['source'] != source or payload['actor'] != actor:
                    raise ValueError()
                if not isinstance(payload['key'], str) or len(payload['key']) > 8000:
                    raise ValueError()
                mcc = re.sub(r'[\s-]', '', str(payload['mcc']))
                record = parse_record({'mcc': mcc, 'key': json.loads(payload['key'])})
            except Exception:
                raise GoogleError('invalid_data') from None
            self.rotated[actor] = time.monotonic()
            accounts = self.verified(record)
            if item['revision'] != self.state(source)['revision']:
                raise GoogleError('revision')
            current = read_record(source)
            if current and canonical(current) != canonical(record):
                write_secret(previous_path(source), canonical(current))  # ADR-0088: keep one previous key
            if not current or canonical(current) != canonical(record):
                write_secret(source_path(source), canonical(record))
            return {**self.state(source), 'accounts': accounts}
        finally:
            self.lock.release()

    def restore(self, actor, source):
        if not self.lock.acquire(blocking=False):
            raise GoogleError('rate_limit', 60)
        try:
            if self.rotated.get(actor, 0) > time.monotonic() - 60:
                raise GoogleError('rate_limit', 60)
            previous, current = read_previous(source), read_record(source)
            if not previous:
                raise GoogleError('not_configured')
            self.rotated[actor] = time.monotonic()
            accounts = self.verified(previous)
            following = previous_path(source).with_name(previous_path(source).name + '.next')
            if current:
                write_secret(following, canonical(current))
            try:
                write_secret(source_path(source), canonical(previous))
                if current:
                    os.replace(following, previous_path(source))
            finally:
                following.unlink(missing_ok=True)
            self.pending = {k: v for k, v in self.pending.items() if v['source'] != source}
            return {**self.state(source), 'accounts': accounts}
        finally:
            self.lock.release()

    def remove(self, actor, source):
        with self.lock:
            self.pending = {k: v for k, v in self.pending.items() if v['source'] != source}
            source_path(source).unlink(missing_ok=True)
            previous_path(source).unlink(missing_ok=True)
            return self.state(source)

    def dispatch(self, target, body):
        if not isinstance(body, dict):
            raise GoogleError('invalid_data')
        try:
            actor = str(UUID(body.get('actor', '')))
        except (ValueError, TypeError, AttributeError):
            raise GoogleError('invalid_data') from None
        source = body.get('source')
        if not isinstance(source, str) or not re.fullmatch(SOURCE_PATTERN, source):
            raise GoogleError('invalid_data')
        keys = set(body)
        if target == '/configuration/status' and keys == {'actor', 'source'}:
            return self.state(source)
        if target == '/configuration/challenge' and keys == {'actor', 'source'}:
            return self.challenge(actor, source)
        if target == '/configuration/rotate' and keys == {'actor', 'source', 'envelope'}:
            return self.rotate(actor, body['envelope'], source)
        if target == '/configuration/restore' and keys == {'actor', 'source'}:
            return self.restore(actor, source)
        if target == '/configuration/remove' and keys == {'actor', 'source'}:
            return self.remove(actor, source)
        raise GoogleError('invalid_data')


# ---------------- HTTP ----------------

class TLSHTTPServer(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        print('google_reader_request_failed', flush=True)  # never bodies, headers or locals

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(10)
        return connection, address


class Handler(BaseHTTPRequestHandler):
    server_version = 'GoogleAdsReader'
    timeout = 10

    def log_message(self, *args):
        pass

    def log_error(self, *args):
        pass

    def send_error(self, code, message=None, explain=None):
        self.reply(code, {'code': 'invalid_data'})

    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(body)
        self.close_connection = True

    def overridden(self):
        return any(k.lower() in {'transfer-encoding', 'x-http-method-override', 'x-method-override', 'x-http-method'} for k in self.headers)

    def do_GET(self):
        if self.overridden() or 'Content-Length' in self.headers:
            return self.reply(400, {'code': 'invalid_data'})
        if not SLOTS.acquire(blocking=False):
            return self.reply(429, {'code': 'rate_limit'})
        try:
            self.reply(200, dispatch(self.path))
        except GoogleError as error:
            self.reply(409 if error.code == 'revision' else 502, {'code': error.code, 'retry_after': error.retry_after})
        except Exception:
            self.reply(502, {'code': 'internal'})
        finally:
            SLOTS.release()

    def denied(self):
        self.reply(405, {'code': 'read_only'})

    do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = do_HEAD = do_TRACE = do_CONNECT = denied


def config_handler(config):
    class ConfigHandler(Handler):
        do_GET = Handler.denied

        def do_POST(self):
            if self.overridden():
                return self.reply(400, {'code': 'invalid_data'})
            try:
                if len(self.headers.get_all('Content-Length', [])) != 1:
                    raise ValueError()
                length = int(self.headers['Content-Length'])
                if not 0 < length <= 32768 or self.headers.get('Content-Type') != 'application/json':
                    raise ValueError()
                self.reply(200, config.dispatch(self.path, json.loads(self.rfile.read(length))))
            except GoogleError as error:
                self.reply(409, {'code': error.code, 'retry_after': error.retry_after})
            except Exception:
                self.reply(400, {'code': 'invalid_data'})
    return ConfigHandler


def tls_context(directory):
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain(directory / 'server.crt', directory / 'server.key')
    tls.load_verify_locations(directory / 'ca.crt')
    tls.verify_mode = ssl.CERT_REQUIRED
    return tls


def serve(port, handler, directory, background):
    http = TLSHTTPServer(('0.0.0.0', port), handler)
    http.socket = tls_context(directory).wrap_socket(http.socket, server_side=True, do_handshake_on_connect=False)
    if background:
        threading.Thread(target=http.serve_forever, daemon=True).start()
    else:
        http.serve_forever()


if __name__ == '__main__':
    serve(8444, config_handler(Configuration()), Path('/run/config-tls'), background=True)
    serve(8443, Handler, Path('/run/tls'), background=False)
