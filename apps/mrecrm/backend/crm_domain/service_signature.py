import hashlib
import json
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit
import jwt
from django.conf import settings


def sign_context(headers, method, url, body=b''):
    config = json.loads(Path(settings.CRM_BRIDGE_SIGNING_CONFIG).read_text())
    issued = int(time.time())
    raw = '\n'.join(headers.get(k, '') for k in ('Cookie', 'X-CSRFToken', 'Origin', 'Referer')).encode() + b'\n' + body
    return jwt.encode({'iss': 'mrecrm-session', 'aud': 'mrerp-session-context', 'iat': issued, 'exp': issued+30,
                       'jti': str(uuid.uuid4()), 'method': method, 'target': urlsplit(url).path,
                       'digest': hashlib.sha256(raw).hexdigest()},
                      Path(config['private_key_path']).read_bytes(), algorithm='EdDSA', headers={'kid': config['key_id']})
