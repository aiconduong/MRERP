"""Company Test leaderboard through the dedicated Kanban projection only."""
import json
import re
import time
from collections import Counter
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

import jwt
from django.conf import settings
from drf_spectacular.utils import extend_schema, OpenApiTypes
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from people_domain.access import get_actor_employee
from people_domain.models import Employee, Team
from people_domain.views import require_capability
from .capabilities import VIEW_REWARDS

PATH = '/mrekanban/api/test-ranking/'


class SourceUnavailable(APIException):
    status_code = 503
    default_detail = 'Không tải được bảng Test từ MREKANBAN. Vui lòng thử lại.'
    default_code = 'kanban_unavailable'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def load_config():
    path = getattr(settings, 'KANBAN_RANKING_CONFIG', '')
    if not path:
        raise SourceUnavailable('Chưa cấu hình kết nối MREKANBAN.')
    return json.loads(Path(path).read_text(encoding='utf-8'))


def fetch_projection(config, month):
    origin = urlsplit(config['origin'])
    if (origin.scheme != 'https' or not origin.hostname or origin.username or origin.password
            or origin.path not in ('', '/') or origin.query or origin.fragment):
        raise ValueError('invalid origin')
    target = PATH + '?' + urlencode({'month': month})
    # Backdate within a fixed 30-second lifetime; tolerate small clock skew
    # without extending the server's expiry window.
    now = int(time.time()) - 2
    key = Path(config['private_key_path']).read_bytes()
    token = jwt.encode({'iss': 'mrerp-test-ranking', 'aud': 'mrekanban-test-ranking',
                        'iat': now, 'exp': now + 30, 'scope': 'test-ranking:read',
                        'method': 'GET', 'target': target}, key, algorithm='EdDSA',
                       headers={'kid': config['key_id']})
    req = Request(f'https://{origin.netloc}{target}', headers={'Authorization': 'Bearer ' + token, 'Accept': 'application/json'})
    with build_opener(NoRedirect).open(req, timeout=8) as response:
        raw = response.read(2_000_001)
        if len(raw) > 2_000_000:
            raise ValueError('source too large')
        return json.loads(raw)


def aggregate(data, config, month):
    if data['version'] != 1 or data['month'] != month or type(data['configured']) is not bool:
        raise ValueError('invalid projection')
    if not isinstance(data['cards'], list) or len(data['cards']) > 10000:
        raise ValueError('invalid cards')
    people = {str(e.pk): e for e in Employee.objects.all()}
    teams = {str(t.pk): t for t in Team.objects.all()}
    counts = Counter()
    pending = Counter()
    seen = {}
    for card in data['cards']:
        card_id = str(UUID(card['card_id']))
        UUID(card['board_id']); UUID(card['workspace_id'])
        if card_id in seen:
            if seen[card_id] != card:
                raise ValueError('conflicting card')
            continue
        seen[card_id] = card
        workspace = card['workspace_id']
        team_id = config['workspaces'].get(workspace)
        if team_id not in teams:
            pending['unmapped_workspace'] += 1
            continue
        status = card['status']
        if status not in {'ready', 'no_author', 'multiple_authors', 'unmapped_author'}:
            raise ValueError('invalid status')
        if status != 'ready':
            pending[status] += 1
            continue
        if not isinstance(card['author_id'], str) or not card['author_id']:
            raise ValueError('invalid author')
        employee_id = config['authors'].get(card['author_id'])
        if employee_id not in people:
            pending['unmapped_employee'] += 1
            continue
        counts[(employee_id, team_id)] += 1
    totals = Counter()
    for (employee_id, team_id), count in counts.items():
        totals[employee_id] += count
    ordered = sorted(totals, key=lambda pk: (-totals[pk], people[pk].employee_code, pk))
    rows, previous, rank = [], None, 0
    for pk in ordered:
        if totals[pk] != previous:
            rank += 1
        previous = totals[pk]
        rows.append({'employee_uuid': pk, 'employee_code': people[pk].employee_code,
                     'display_name': people[pk].display_name, 'win_count': totals[pk], 'rank': rank,
                     'teams': [{'team_uuid': t, 'team_name': teams[t].name, 'win_count': count}
                               for (p, t), count in sorted(counts.items()) if p == pk]})
    return {'month': month, 'results': rows, 'pending_count': sum(pending.values()),
            'pending_reasons': dict(pending), 'total_wins': sum(totals.values()),
            'configured': data['configured'], 'updated_at': data['generated_at']}


class TestLeaderboardView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        get_actor_employee(request.user)
        require_capability(request.user, VIEW_REWARDS)
        month = request.query_params.get('month', '')
        if not re.fullmatch(r'20\d{2}-(0[1-9]|1[0-2])', month):
            raise ValidationError('Chọn tháng hợp lệ.')
        try:
            config = load_config()
            result = aggregate(fetch_projection(config, month), config, month)
        except SourceUnavailable:
            raise
        except (OSError, ValueError, KeyError, TypeError, jwt.PyJWTError):
            raise SourceUnavailable() from None
        response = Response(result)
        response['Cache-Control'] = 'no-store'
        return response
