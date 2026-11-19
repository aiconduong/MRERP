"""ADR-0080: describe the configured source for the connection screen.

Returns who issued the token (Meta user or system user), the Developer App, the
granted permissions and the ad accounts with their owning Business Manager.
Never returns the token, a token fragment, a cursor or any other field.
"""
import re
from meta import MetaError

ACCOUNT_FIELDS = 'id,name,account_status,currency,timezone_name,business{id,name}'
# A read-only token (ads_read only) may not see an account's owning Business Manager: Meta refuses
# the whole listing (error 100). The listing is then read again without it (19/11/2026).
BASIC_FIELDS = 'id,name,account_status,currency,timezone_name'
MAX_ACCOUNTS = 5000


def _pair(raw, token):
    if (not isinstance(raw, dict) or not isinstance(raw.get('id'), str) or not re.fullmatch(r'\d{1,40}', raw['id'])
            or not isinstance(raw.get('name'), str) or token in raw['name'] or len(raw['name']) > 300):
        raise MetaError('invalid_data')
    return {'id': raw['id'], 'name': raw['name']}


MAX_BUSINESSES = 5


def _identity_kind(client, identity_id, accounts):
    """'system_user' when the identity is listed among a Business Manager's system users,
    'user' when every owning BM was checked and it is not, None when it could not be checked."""
    businesses = sorted({a['business']['id'] for a in accounts if a.get('business')})[:MAX_BUSINESSES]
    if not businesses:
        return None
    for business in businesses:
        try:
            for row in client.pages(business + '/system_users', {'fields': 'id'}):
                if isinstance(row, dict) and row.get('id') == identity_id:
                    return 'system_user'
        except MetaError as error:
            if error.code in {'permission', 'invalid_data'}:
                return None
            raise
    return 'user'


def describe(client, token, revision, revision_of, token_value):
    """Caller has just verified ads_read on this client (client.granted is set)."""
    identity = _pair(client.get('me', {'fields': 'id,name'}), token)
    app = _pair(client.get('app', {'fields': 'id,name'}), token)
    try:
        accounts = _accounts(client, token, ACCOUNT_FIELDS)
    except MetaError as error:
        if error.code != 'invalid_data':
            raise
        accounts = _accounts(client, token, BASIC_FIELDS)
    identity['kind'] = _identity_kind(client, identity['id'], accounts)
    if revision_of(token_value()) != revision:
        raise MetaError('revision')
    permissions = [p for p in getattr(client, 'granted', []) if isinstance(p, str) and re.fullmatch(r'[a-z_]{1,64}', p)]
    return {'revision': revision, 'identity': identity, 'app': app, 'permissions': permissions,
            'accounts': accounts, 'timing': client.metrics}


def _accounts(client, token, fields):
    accounts, seen = [], set()
    for row in client.pages('me/adaccounts', {'fields': fields}):
        if (not isinstance(row, dict) or not isinstance(row.get('id'), str) or not re.fullmatch(r'act_\d{1,40}', row['id'])
                or row['id'] in seen or not isinstance(row.get('name'), str) or token in row['name']
                or not isinstance(row.get('currency'), str) or not isinstance(row.get('account_status'), int)
                or not isinstance(row.get('timezone_name'), str) or token in row['timezone_name']):
            raise MetaError('invalid_data')
        business = row.get('business')
        seen.add(row['id'])
        accounts.append({'id': row['id'], 'name': row['name'], 'currency': row['currency'], 'timezone_name': row['timezone_name'],
                         'account_status': row['account_status'],
                         'business': _pair(business, token) if business is not None else None})
        if len(accounts) > MAX_ACCOUNTS:
            raise MetaError('invalid_data')
    return accounts
