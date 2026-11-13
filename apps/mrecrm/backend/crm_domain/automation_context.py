import hashlib
import json
import time
import uuid
from pathlib import Path
from urllib.request import Request, build_opener
import jwt
from .identity import NoRedirect

PATH = '/api/v1/integrations/crm/automation-context/'


def automation_context(employee, team):
    config = json.loads(Path('/run/crm-automation/config.json').read_text())
    # This approval is for the local Docker bridge only.
    if config['origin'] != 'http://backend:8000':
        raise ValueError('Invalid automation origin')
    raw = json.dumps({'employee_uuid': str(employee), 'team_uuid': str(team)}, separators=(',', ':')).encode()
    issued = int(time.time()) - 2
    token = jwt.encode({'iss': 'mrecrm-automation', 'aud': 'mrerp-automation-context', 'iat': issued, 'exp': issued + 30,
                        'jti': str(uuid.uuid4()),
                        'scope': 'crm:automation-context', 'method': 'POST', 'target': PATH,
                        'body_sha256': hashlib.sha256(raw).hexdigest()},
                       Path(config['private_key_path']).read_bytes(), algorithm='EdDSA', headers={'kid': config['key_id']})
    request = Request(config['origin'] + PATH, data=raw, headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token})
    with build_opener(NoRedirect).open(request, timeout=8) as response:
        data = response.read(2_000_001)
        if len(data) > 2_000_000:
            raise ValueError('Context too large')
        ctx = json.loads(data)
    if ctx['employee_uuid'] != str(employee) or ctx['role'] not in {'ceo', 'leader'} or {t['uuid'] for t in ctx['teams']} != {str(team)}:
        raise ValueError('Context scope mismatch')
    return ctx
