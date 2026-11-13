"""Local credential rotation. Separate mTLS listener; never exposes Meta mutations."""
import base64
import json
import os
import re
import secrets
import ssl
import threading
import time
from pathlib import Path
from uuid import UUID

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from meta import MetaError, settings, token_value


def unpack(value, maximum):
    if not isinstance(value, str) or len(value) > maximum * 2:
        raise MetaError('invalid_data')
    try:
        raw = base64.b64decode(value, validate=True)
        if len(raw) > maximum:
            raise ValueError()
        return raw
    except ValueError:
        raise MetaError('invalid_data') from None


class Configuration:
    def __init__(self, revision, client):
        self.revision, self.client = revision, client
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        self.pending, self.issued, self.rotated = {}, {}, {}
        self.lock = threading.Lock()

    def state(self):
        token = token_value()
        return {'configured': bool(token), 'revision': self.revision(token)}

    def challenge(self, actor, accounts):
        now = time.monotonic()
        with self.lock:
            self.pending = {k: v for k, v in self.pending.items() if v['expires'] > now}
            recent = [t for t in self.issued.get(actor, []) if now-t < 60]
            if len(recent) >= 4 or len(self.pending) >= 16:
                raise MetaError('rate_limit', 60)
            self.issued[actor] = recent + [now]
            nonce = secrets.token_urlsafe(32)
            revision = self.state()['revision']
            self.pending[nonce] = {'actor': actor, 'accounts': accounts, 'revision': revision, 'expires': now+300}
            public = self.key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
            return {'nonce': nonce, 'revision': revision, 'public_key': base64.b64encode(public).decode(), 'expires_in': 300}

    def rotate(self, actor, envelope, accounts):
        if not isinstance(envelope, dict) or set(envelope) != {'nonce', 'key', 'iv', 'ciphertext'}:
            raise MetaError('invalid_data')
        nonce = envelope['nonce']
        if not isinstance(nonce, str) or len(nonce) > 64:
            raise MetaError('invalid_data')
        # Serializes verification and commit; reads can continue against old token.
        if not self.lock.acquire(blocking=False):
            raise MetaError('rate_limit', 60)
        try:
            item = self.pending.pop(nonce, None)
            if not item or item['actor'] != actor or item['expires'] <= time.monotonic():
                raise MetaError('revision')
            if accounts != item['accounts']:
                raise MetaError('revision')
            if self.rotated.get(actor, 0) > time.monotonic()-60:
                raise MetaError('rate_limit', 60)
            if item['revision'] != self.state()['revision']:
                raise MetaError('revision')
            try:
                aes = self.key.decrypt(unpack(envelope['key'], 384), padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
                iv = unpack(envelope['iv'], 12)
                if len(aes) != 32 or len(iv) != 12:
                    raise ValueError()
                payload = json.loads(AESGCM(aes).decrypt(iv, unpack(envelope['ciphertext'], 12000), nonce.encode()))
                if not isinstance(payload, dict) or set(payload) != {'token', 'revision', 'source', 'actor'}:
                    raise ValueError()
                token = payload['token']
                if payload['revision'] != item['revision'] or payload['source'] != 'legacy' or payload['actor'] != actor:
                    raise ValueError()
                if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9_-]{20,8191}', token):
                    raise ValueError()
            except Exception:
                raise MetaError('invalid_data') from None
            self.rotated[actor] = time.monotonic()
            client = self.client(token=token, deadline=time.monotonic()+25)
            client.verify_read_only()
            available = set()
            for row in client.pages('me/adaccounts', {'fields': 'id,name,currency,timezone_name'}):
                if not isinstance(row, dict) or not re.fullmatch(r'act_\d{1,40}', str(row.get('id', ''))):
                    raise MetaError('invalid_data')
                available.add(row['id'])
                if len(available) > 1000:
                    raise MetaError('invalid_data')
            if not set(item['accounts']).issubset(available):
                raise MetaError('permission')
            if item['revision'] != self.state()['revision']:
                raise MetaError('revision')
            path = Path(settings.FACEBOOK_TOKEN_FILE)
            temporary = path.with_name('.rotation-'+secrets.token_hex(12))
            try:
                with temporary.open('x', encoding='utf-8') as stream:
                    os.chmod(temporary, 0o600)
                    stream.write(token)
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)
            return self.state()
        finally:
            self.lock.release()

    def dispatch(self, target, body):
        if not isinstance(body, dict):
            raise MetaError('invalid_data')
        try:
            actor = str(UUID(body.get('actor', '')))
        except (ValueError, TypeError, AttributeError):
            raise MetaError('invalid_data') from None
        if target == '/configuration/status' and set(body) == {'actor'}:
            return self.state()
        if target == '/configuration/challenge' and set(body) == {'actor', 'accounts'}:
            accounts = body['accounts']
            if not isinstance(accounts, list) or not 1 <= len(accounts) <= 1000 or any(not isinstance(a, str) or not re.fullmatch(r'act_\d{1,40}', a) for a in accounts):
                raise MetaError('invalid_data')
            return self.challenge(actor, accounts)
        if target == '/configuration/rotate' and set(body) == {'actor', 'envelope', 'accounts'}:
            return self.rotate(actor, body['envelope'], body['accounts'])
        raise MetaError('invalid_data')


def start_configuration(base_handler, server_type, revision, client):
    directory = Path('/run/config-tls')
    if not (directory/'server.key').exists():
        return  # Explicitly disabled on existing read-only QA/deployments.
    config = Configuration(revision, client)

    class Handler(base_handler):
        do_GET = base_handler.denied

        def do_POST(self):
            if any(k.lower() in {'transfer-encoding', 'x-http-method-override', 'x-method-override', 'x-http-method'} for k in self.headers):
                return self.reply(400, {'code': 'invalid_data'})
            try:
                if len(self.headers.get_all('Content-Length', [])) != 1:
                    raise ValueError()
                length = int(self.headers['Content-Length'])
                if not 0 < length <= 32768 or self.headers.get('Content-Type') != 'application/json':
                    raise ValueError()
                body = json.loads(self.rfile.read(length))
                self.reply(200, config.dispatch(self.path, body))
            except MetaError as error:
                self.reply(409, {'code': error.code, 'retry_after': error.retry_after})
            except Exception:
                self.reply(400, {'code': 'invalid_data'})

    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain(directory/'server.crt', directory/'server.key')
    tls.load_verify_locations(directory/'ca.crt')
    tls.verify_mode = ssl.CERT_REQUIRED
    http = server_type(('0.0.0.0', 8444), Handler)
    http.socket = tls.wrap_socket(http.socket, server_side=True, do_handshake_on_connect=False)
    threading.Thread(target=http.serve_forever, daemon=True).start()
