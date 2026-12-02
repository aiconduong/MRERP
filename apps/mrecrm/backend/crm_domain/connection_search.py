"""ADR-0116 (user 28/11/2026): one search box on Cấu hình kết nối, for the Team on screen only ("Chỉ Team đang mở").

Finds ad accounts (Facebook: name, act_ ID; Google: name, customer ID), pages (Webcake and LadiPage: name, host,
path, page ID) and people (ERP code, name, Ads code). Reads CRM's own tables with the same visibility as the screens it
points to: an Ads account sees only what its own screens show. Never calls Meta or Google, never returns a token.
"""
import unicodedata

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

LIMIT = 30


def fold(value):
    """Lowercase Vietnamese without accents (đ -> d): "Hữu" matches "huu"."""
    text = unicodedata.normalize('NFD', str(value or '')).replace('đ', 'd').replace('Đ', 'D')
    return ''.join(c for c in text if unicodedata.category(c) != 'Mn').lower()


def squash(value):
    """Same, without act_, spaces, dashes, dots, underscores: "123-456-7890" and "act_2602…" match their digits."""
    text = fold(value)
    if text.startswith('act_'):
        text = text[4:]
    return ''.join(c for c in text if c not in ' -_./')


def matches(query, *keys):
    q, s = fold(query).strip(), squash(query)
    return any(k and (q in fold(k) or (len(s) >= 3 and s in squash(k))) for k in keys)


def search(ctx, team, query):
    from .campaigns import accounts_in_scope
    from .models import AdsCodeAlias, GoogleAdsConnection
    from .webcake_manage import page_rows, read_people, runtime
    out = []
    # Ad accounts: the CPQC tab, Facebook then Google.
    for a in accounts_in_scope(ctx, team).order_by('name'):
        if matches(query, a.name, a.account_id):
            out.append({'group': 'account', 'tab': 'cpqc', 'source': 'facebook', 'key': a.account_id, 'title': a.name,
                        'detail': f'{a.account_id} · {a.currency} · {a.timezone}'})
    connection = GoogleAdsConnection.objects.filter(team_uuid=team).first()
    if connection:
        for a in connection.accounts.order_by('name'):
            if matches(query, a.name, a.customer_id):
                out.append({'group': 'account', 'tab': 'cpqc', 'source': 'google', 'key': a.customer_id, 'title': a.name,
                            'detail': f'{a.customer_id} · {a.currency}'})
    # Pages: the Doanh số tab (Webcake or LadiPage tile), as page_rows shows them to this viewer.
    try:
        c, _ = runtime()
        pages = [p for p in page_rows(ctx, c) if p['team_uuid'] == str(team)]
    except ValidationError:
        pages = []  # Webcake not set up on this server: nothing to find there
    people = read_people(ctx)
    for p in pages:
        names = [r['name'] for r in p.get('order_people') or []] + [p.get('employee_name') or '']
        if matches(query, p['name'], p['location'], p['page_id'], *names):
            out.append({'group': 'page', 'tab': 'sales', 'source': p['source'], 'key': p['location'] or p['name'], 'title': p['name'],
                        'detail': ' · '.join(x for x in [p['location'], ', '.join(n for n in names if n)] if x)})
    # People of the Team: code, name, Ads code; they lead to the pages they have orders on.
    codes = {}
    for code, employee in AdsCodeAlias.objects.filter(team_uuid=team).values_list('code', 'employee_uuid'):
        codes.setdefault(str(employee), []).append(code)
    for uuid, person in sorted(people.items(), key=lambda kv: kv[1].get('code') or ''):
        if str(person.get('team_uuid')) != str(team):
            continue
        ads = codes.get(uuid, [])
        if not matches(query, person.get('code'), person.get('name'), *ads):
            continue
        theirs = [p for p in pages if uuid in {r['uuid'] for r in p.get('order_people') or []} or p.get('employee_uuid') == uuid]
        out.append({'group': 'person', 'tab': 'sales', 'source': theirs[0]['source'] if theirs else 'webcake',
                    'key': (theirs[0]['location'] or theirs[0]['name']) if theirs else '', 'title': f"{person.get('code', '')} · {person.get('name', '')}",
                    'detail': (f"Mã Ads {', '.join(ads)} · " if ads else '') + (f"{len(theirs)} page: {', '.join(p['name'] for p in theirs[:3])}" if theirs else 'chưa có page')})
    order = {'account': 0, 'page': 1, 'person': 2}
    out.sort(key=lambda r: order[r['group']])
    return out[:LIMIT]


class ConnectionSearchView(APIView):
    @extend_schema(parameters=[OpenApiParameter('team', OpenApiTypes.UUID), OpenApiParameter('q', str)], responses=OpenApiTypes.OBJECT)
    def get(self, request):
        from .campaigns import allowed_team
        from .webcake_manage import require_connections
        require_connections(request.auth)
        team = allowed_team(request.auth, request.query_params.get('team'))
        query = str(request.query_params.get('q') or '').strip()
        if len(query) < 2:
            return Response({'results': []})
        if len(query) > 100:
            raise ValidationError('Từ khóa quá dài.')
        return Response({'results': search(request.auth, team, query)}, headers={'Cache-Control': 'private, no-store'})
