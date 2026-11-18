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
from meta import MetaError, RequestPacer, SOURCE_PATTERN, token_path, token_value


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


def previous_path(source='legacy'):
    path = token_path(source)
    return path.with_name(path.name + '.previous')


def previous_value(source='legacy'):
    """The one kept previous token (ADR-0088), with the same checks as the current token."""
    try:
        value = previous_path(source).read_text(encoding='utf-8').strip()
    except (OSError, ValueError):
        return ''
    return value if value and len(value) < 8192 and not any(c.isspace() for c in value) else ''


def write_secret(path, value):
    """Atomic 0600 write in the secret directory."""
    temporary = path.with_name('.rotation-'+secrets.token_hex(12))
    try:
        with temporary.open('x', encoding='utf-8') as stream:
            os.chmod(temporary, 0o600)
            stream.write(value)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def account_listing(client, token):
    available, listing = set(), []
    fields = ('id', 'name', 'currency', 'timezone_name')
    for row in client.pages('me/adaccounts', {'fields': 'id,name,currency,timezone_name'}):
        if not isinstance(row, dict) or not re.fullmatch(r'act_\d{1,40}', str(row.get('id', ''))) or row['id'] in available:
            raise MetaError('invalid_data')
        available.add(row['id'])
        if len(available) > 1000:
            raise MetaError('invalid_data')
        # ADR-0080: metadata for CRM to mirror a Team source's accounts.
        if all(isinstance(row.get(k), str) and len(row[k]) <= 300 and token not in row[k] for k in fields):
            listing.append({k: row[k] for k in fields})
    return available, listing


class Configuration:
    def __init__(self, revision, client):
        self.revision, self.client = revision, client
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        self.pending, self.issued, self.rotated = {}, {}, {}
        self.lock = threading.Lock()

    def state(self, source='legacy'):
        token = token_value(source)
        previous = previous_value(source)
        saved = None
        if previous:
            try:
                saved = int(previous_path(source).stat().st_mtime)
            except OSError:
                saved = None
        # ADR-0088: only the fingerprint and time of the previous token, never the token.
        return {'configured': bool(token), 'revision': self.revision(token), 'source': source,
                'previous': {'configured': bool(previous), 'revision': self.revision(previous) if previous else None,
                             'saved_at': saved}}

    def restore(self, actor, accounts, source='legacy'):
        """ADR-0088: swap the current token with the kept previous one, after the same checks as rotate."""
        if not self.lock.acquire(blocking=False):
            raise MetaError('rate_limit', 60)
        try:
            if self.rotated.get(actor, 0) > time.monotonic()-60:
                raise MetaError('rate_limit', 60)
            previous, current = previous_value(source), token_value(source)
            if not previous:
                raise MetaError('not_configured')
            self.rotated[actor] = time.monotonic()
            client = self.client(token=previous, deadline=time.monotonic()+25, pacer=RequestPacer())
            client.verify_read_only()
            available, listing = account_listing(client, previous)
            if not available or not set(accounts).issubset(available):
                raise MetaError('permission')
            # Keep the token being replaced first, then switch: no step loses a token.
            following = previous_path(source).with_name(previous_path(source).name + '.next')
            if current:
                write_secret(following, current)
            try:
                write_secret(token_path(source), previous)
                if current:
                    os.replace(following, previous_path(source))
            finally:
                following.unlink(missing_ok=True)
            # Challenges issued for the replaced token would fail their revision check anyway.
            self.pending = {k: v for k, v in self.pending.items() if v.get('source') != source}
            return {**self.state(source), 'accounts': listing}
        finally:
            self.lock.release()

    def challenge(self, actor, accounts, source='legacy'):
        now = time.monotonic()
        with self.lock:
            self.pending = {k: v for k, v in self.pending.items() if v['expires'] > now}
            recent = [t for t in self.issued.get(actor, []) if now-t < 60]
            if len(recent) >= 4 or len(self.pending) >= 16:
                raise MetaError('rate_limit', 60)
            self.issued[actor] = recent + [now]
            nonce = secrets.token_urlsafe(32)
            revision = self.state(source)['revision']
            self.pending[nonce] = {'actor': actor, 'accounts': accounts, 'revision': revision, 'source': source, 'expires': now+300}
            public = self.key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
            return {'nonce': nonce, 'revision': revision, 'public_key': base64.b64encode(public).decode(), 'expires_in': 300}

    def rotate(self, actor, envelope, accounts, source='legacy'):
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
            if accounts != item['accounts'] or source != item['source']:
                raise MetaError('revision')
            if self.rotated.get(actor, 0) > time.monotonic()-60:
                raise MetaError('rate_limit', 60)
            if item['revision'] != self.state(source)['revision']:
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
                if payload['revision'] != item['revision'] or payload['source'] != source or payload['actor'] != actor:
                    raise ValueError()
                if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9_-]{20,8191}', token):
                    raise ValueError()
            except Exception:
                raise MetaError('invalid_data') from None
            self.rotated[actor] = time.monotonic()
            # A token being checked is not the token the cost reads use: its two or three
            # requests must not wait behind a running CPQC slot (they timed out on 18/11).
            client = self.client(token=token, deadline=time.monotonic()+25, pacer=RequestPacer())
            client.verify_read_only()
            available, listing = account_listing(client, token)
            # A new Team source has no prior grant to keep, but must read at least one account.
            if not available or not set(item['accounts']).issubset(available):
                raise MetaError('permission')
            if item['revision'] != self.state(source)['revision']:
                raise MetaError('revision')
            path = token_path(source)
            # ADR-0088: keep the token being replaced so the screen can switch back to it.
            current = token_value(source)
            # Pasting the token already in use changes nothing: the real previous token stays kept.
            if current and current != token:
                write_secret(previous_path(source), current)
                write_secret(path, token)
            elif not current:
                write_secret(path, token)
            return {**self.state(source), 'accounts': listing}
        finally:
            self.lock.release()

    def remove(self, actor, source):
        """ADR-0080: delete a Team source's token file. Idempotent; `legacy` is never removable."""
        if source == 'legacy':
            raise MetaError('invalid_data')
        if not self.lock.acquire(blocking=False):
            raise MetaError('rate_limit', 60)
        try:
            # No per-person limit here: removal makes no Meta request, and CRM removes the oldest Team token
            # right after the same person saved a new one (ADR-0088); the limit silently kept it forever.
            self.pending = {k: v for k, v in self.pending.items() if v.get('source') != source}
            token_path(source).unlink(missing_ok=True)
            previous_path(source).unlink(missing_ok=True)  # ADR-0088: no orphan secret for a removed source
            return self.state(source)
        finally:
            self.lock.release()

    def dispatch(self, target, body):
        if not isinstance(body, dict):
            raise MetaError('invalid_data')
        try:
            actor = str(UUID(body.get('actor', '')))
        except (ValueError, TypeError, AttributeError):
            raise MetaError('invalid_data') from None
        # ADR-0080: `source` is optional; an older CRM keeps addressing `legacy`.
        source = body.get('source', 'legacy')
        if not isinstance(source, str) or not re.fullmatch(SOURCE_PATTERN, source):
            raise MetaError('invalid_data')
        keys = set(body) - {'source'}
        if target == '/configuration/status' and keys == {'actor'}:
            return self.state(source)
        if target == '/configuration/challenge' and keys == {'actor', 'accounts'}:
            accounts = body['accounts']
            # Only a Team source may start without accounts (its first token); legacy keeps its grant.
            minimum = 1 if source == 'legacy' else 0
            if not isinstance(accounts, list) or not minimum <= len(accounts) <= 1000 or any(not isinstance(a, str) or not re.fullmatch(r'act_\d{1,40}', a) for a in accounts):
                raise MetaError('invalid_data')
            return self.challenge(actor, accounts, source)
        if target == '/configuration/rotate' and keys == {'actor', 'envelope', 'accounts'}:
            return self.rotate(actor, body['envelope'], body['accounts'], source)
        if target == '/configuration/restore' and keys == {'actor', 'accounts'}:
            accounts = body['accounts']
            minimum = 1 if source == 'legacy' else 0
            if not isinstance(accounts, list) or not minimum <= len(accounts) <= 1000 or any(not isinstance(a, str) or not re.fullmatch(r'act_\d{1,40}', a) for a in accounts):
                raise MetaError('invalid_data')
            return self.restore(actor, accounts, source)
        if target == '/configuration/remove' and keys == {'actor'} and source != 'legacy':
            return self.remove(actor, source)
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
