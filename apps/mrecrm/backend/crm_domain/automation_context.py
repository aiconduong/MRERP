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
    try:
        from .erp_ads_codes import sync_quietly
        sync_quietly(ctx)  # ADR-0121; an older worker image without the module skips it
    except ImportError:
        pass
    return ctx


def team_actors(team):
    """People who set this Team up in CRM, newest first (schedule, reads, CPQC rule, Webcake keys).
    Works on older worker images too: a model the image does not have is simply skipped."""
    from . import models
    found = []
    queries = (('CampaignSchedule', 'connection__team_uuid', None), ('CampaignCollection', 'connection__team_uuid', '-created_at'),
               ('WebcakeHistoryRun', 'team_uuid', '-created_at'), ('CpqcPolicy', 'team_uuid', '-created_at'))
    for name, field, order in queries:
        model = getattr(models, name, None)
        if model is None:
            continue
        rows = model.objects.filter(**{field: team})
        rows = rows.order_by(order) if order else rows
        found += [str(a) for a in rows.values_list('actor_uuid', flat=True)[:20]]
    connections = getattr(models, 'WebcakeEmployeeConnection', None)
    if connections is not None:
        for policy in connections.objects.filter(team_uuid=team).values_list('policy', flat=True)[:200]:
            if isinstance(policy, dict) and policy.get('actor_uuid'):
                found.append(str(policy['actor_uuid']))
    return list(dict.fromkeys(found))


def team_automation(primary, team, limit=6, fetch=None):
    """ADR-0108: run as the person who set the job up; if they lost CEO/Leader rights for the Team (left, moved),
    as another person who set this Team up and still has them. ERP decides every time; nobody new is granted."""
    fetch = fetch or automation_context
    try:
        return fetch(primary, team)  # the usual case: one call, no extra query
    except Exception as exc:  # noqa: BLE001 - ERP refused this person or was unreachable; try the others
        error = exc
    tried = 1
    for actor in team_actors(team):
        if actor == str(primary):
            continue
        if tried >= limit:
            break
        tried += 1
        try:
            return fetch(actor, team)
        except Exception as exc:  # noqa: BLE001
            error = exc
    raise error
