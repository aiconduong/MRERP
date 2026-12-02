from drf_spectacular.utils import OpenApiTypes, extend_schema
"""Authenticated employee connections discover pages, never owners from payloads."""
from copy import deepcopy
import hashlib
import hmac
import os
import re
import uuid
from urllib.parse import urlsplit

from django.db import transaction
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.response import Response

from .models import WebcakeEmployeeConnection, WebcakeConnectedPage, WebcakeUnresolvedDelivery, Audit
from .webcake_blacklist import lock


def key_digest(key):
    return hashlib.sha256(key.encode()).hexdigest()


def authenticate(config, authorization):
    if not authorization.startswith('Bearer ') or len(authorization[7:]) < 40:
        raise AuthenticationFailed('Không xác thực được kết nối.')
    digest = key_digest(authorization[7:])
    from .webcake_api_configurations import authenticated
    additional = authenticated(config, digest)
    if additional:
        return additional
    # Production shared transport requires a separate fail-closed page boundary.
    pilots = [p for p in config.get('shared_ads_pilots', [])
              if p.get('enabled') is True and hmac.compare_digest(str(p.get('key_digest', '')), digest)]
    if len(pilots) == 1:
        from .webcake_configuration_state import require_active
        anchor = WebcakeEmployeeConnection.objects.filter(pk=pilots[0].get('anchor_connection')).first()
        if not anchor:
            raise AuthenticationFailed('Không xác thực được kết nối.')
        require_active(anchor, 'team')
        from .webcake_page_access import shared_allowed
        if os.environ.get('CRM_ENV') in {'development', 'test'} or shared_allowed(pilots[0]):
            return {**config, '_shared_ads_pilot': pilots[0]}
    connection = WebcakeEmployeeConnection.objects.filter(key_digest=digest, enabled=True).first()
    if not connection:
        raise AuthenticationFailed('Không xác thực được kết nối.')
    from .webcake_configuration_state import require_active
    require_active(connection, 'personal')
    return {**config, '_connection_id': str(connection.pk)}


def page_configs(config):
    pages = WebcakeConnectedPage.objects.filter(connection__enabled=True)
    if config.get('_connection_id'):
        pages = pages.filter(connection_id=config['_connection_id'])
    from .webcake_page_access import permits_policy
    policies = [effective_config(p) for p in pages.select_related('connection')]
    return [policy for policy in policies if policy.get('team_receiver') or permits_policy(policy)]


def effective_config(page):
    policy = deepcopy(page.config)
    if page.connection.policy.get('form_mapping'):
        policy['form_mapping'] = deepcopy(page.connection.policy['form_mapping'])
    from .webcake_team_mapping import team_policy
    configured = team_policy(page.connection.team_uuid)
    if configured is not None:
        policy['form_mapping'] = configured
    return policy


def page_identity(payload):
    raw = payload.get('page_id')
    explicit = None
    if raw not in (None, ''):
        try: explicit = uuid.UUID(str(raw))
        except (TypeError, ValueError): return None, 'invalid_page_identity'
    try:
        location = urlsplit(str(payload.get('location') or ''))
    except ValueError:
        return None, 'invalid_page_location'
    # This is the preview URL shape observed in the real pilot deliveries.
    match = re.fullmatch(r'/preview/([0-9a-fA-F-]{36})/?', location.path)
    inferred = None
    if location.scheme == 'https' and location.netloc == 'www.webcake.me' and match:
        try: inferred = uuid.UUID(match[1])
        except ValueError: pass
    if explicit and inferred and explicit != inferred:
        return None, 'conflicting_page_identity'
    return (explicit or inferred), (None if explicit or inferred else 'missing_page_identity')


def quarantine(connection, payload, reason):
    from .webcake_webhook import digest
    fingerprint = digest(payload)
    lock('unresolved:' + str(connection.pk) + ':' + fingerprint)
    row, created = WebcakeUnresolvedDelivery.objects.get_or_create(connection=connection,
        fingerprint=fingerprint, defaults={'payload': payload, 'reason': reason})
    if not created:
        row.receive_count += 1
        row.save(update_fields=['receive_count', 'last_received_at'])
    return Response({'received': True, 'receipt_id': str(row.pk), 'duplicate': not created,
        'state': 'pending', 'reason': row.reason}, status=202 if created else 200)


def resolve(config, payload):
    """Caller keeps this transaction open through durable receipt creation."""
    from .webcake_page_access import check_delivery, permits_policy
    from .webcake_configuration_state import require_active
    pilot = config.get('_shared_ads_pilot')
    if config.get('_api_configuration_id'):
        from .models import WebcakeApiConfiguration
        from .webcake_api_configurations import require_active as require_api_active
        api = WebcakeApiConfiguration.objects.select_for_update().get(pk=config['_api_configuration_id'])
        require_api_active(api, config)
    credential_id = pilot.get('anchor_connection') if pilot else config['_connection_id']
    credential = WebcakeEmployeeConnection.objects.select_for_update().filter(pk=credential_id).first()
    if not credential:
        raise AuthenticationFailed('Không xác thực được kết nối.')
    if not config.get('_api_configuration_id'):
        require_active(credential, 'team' if pilot else 'personal')
    if pilot and pilot.get('team_receiver'):
        from .webcake_sync import authorize
        from .webcake_teams import require_team
        ctx = authorize(credential.policy)
        require_team(ctx, str(credential.team_uuid), True)
    else:
        check_delivery(payload)
    if config.get('_shared_ads_pilot'):
        from .webcake_shared_ads import route
        config, held = route(config, payload)
        if held is not None:
            return None, held
    connection = WebcakeEmployeeConnection.objects.get(pk=config['_connection_id'])
    if not connection.enabled:
        raise AuthenticationFailed('Kết nối đã tắt.')
    page_id, reason = page_identity(payload)
    if reason:
        return None, quarantine(connection, payload, reason)
    lock('webcake-page:' + str(page_id))
    page = WebcakeConnectedPage.objects.select_for_update().filter(pk=page_id).first()
    if page and page.connection_id != connection.pk:
        return None, quarantine(connection, payload, 'page_owner_conflict')
    location = str(payload.get('location') or '')
    try:
        parsed = urlsplit(location)
    except ValueError:
        return None, quarantine(connection, payload, 'invalid_page_location')
    if parsed.scheme != 'https' or not parsed.netloc or parsed.username or parsed.password:
        return None, quarantine(connection, payload, 'invalid_page_location')
    if page is None:
        policy = deepcopy(connection.policy)
        binding = policy.get('report_binding')
        if not binding:
            # Store real orders without switching historical report cells.
            binding = policy['report_binding'] = dict(employee_uuid=str(connection.employee_uuid),
                employee_code=policy.get('employee_code',''), currency='VND', price_mode='source',
                date_from='1970-01-01', new_orders_from='1970-01-01T00:00:00Z', reporting_enabled=False)
        # Only an approved employee cutover is inherited. Product and currency
        # must come from the new page's delivery, not a previous pilot page.
        binding['page_id'] = str(page_id)
        policy.update(location=location, product='', dynamic_page=True)
        if payload.get('source_platform') == 'ladipage':
            policy['source_platform'] = 'ladipage'  # ADR-0109: listed under LadiPage, not Webcake
        page = WebcakeConnectedPage.objects.create(page_id=page_id, connection=connection,
            config=policy, location=location, name=str(payload.get('page_name') or '')[:200])
    else:
        page.location = location
        if payload.get('page_name'): page.name = str(payload['page_name'])[:200]
        page.save(update_fields=['location', 'name', 'last_received_at'])
    if config.get('_shared_ads_pilot', {}).get('scope') == 'team' and not page.config.get('require_owner_eligible'):
        page.config['require_owner_eligible'] = True
        page.save(update_fields=['config'])
    policy = effective_config(page)
    if not policy.get('team_receiver') and not permits_policy(policy):
        from rest_framework.exceptions import PermissionDenied
        raise PermissionDenied('Page không thuộc phạm vi kết nối.', code='page_scope_mismatch')
    return policy, None


@transaction.atomic
def import_existing(config, *, refresh=False):
    """Explicit deployment action; leaves every old page policy and receipt intact."""
    from .webcake_webhook import page_configs as configured_pages
    legacy = {k: v for k, v in config.items() if k not in ('dynamic_webhook_connections', '_connection_id')}
    pages = configured_pages(legacy)
    accounts = config.get('webhook_connections') or [{'token': config['token'], 'enabled': True,
        'page_ids': [p['report_binding']['page_id'] for p in pages]}]
    for account in accounts:
        owned = [p for p in pages if p['report_binding']['page_id'] in account['page_ids']]
        owners = {(p['organization_id'], p['report_binding']['employee_uuid'], p['team_uuid']) for p in owned}
        if len(owners) != 1: raise ValueError('connection_requires_one_owner')
        org, employee, team = owners.pop()
        # Once imported, the registry owns verified page settings. The legacy
        # bootstrap file may still contain an older timezone or publication flag.
        effective = []
        for original in owned:
            stored = WebcakeConnectedPage.objects.select_related('connection').filter(
                pk=original['report_binding']['page_id']).first()
            if stored:
                owner = stored.connection
                if (owner.organization_id, str(owner.employee_uuid), str(owner.team_uuid)) != (org, employee, team):
                    raise ValueError('page_owner_conflict')
            effective.append(stored.config if stored else original)
        # Reject conflicting historical windows rather than silently moving cutover.
        windows = {p['report_binding']['date_from'] for p in effective}
        if len(windows) != 1: raise ValueError('employee_cutover_conflict')
        policy = deepcopy(next((p for p in effective if p.get('publish_enabled')), effective[0]))
        policy.pop('additional_pages', None)
        policy.pop('product', None)
        policy.pop('product_field', None)
        binding = policy['report_binding']
        from django.utils.dateparse import parse_datetime
        binding['new_orders_from'] = min(parse_datetime(p['report_binding']['new_orders_from']) for p in effective).isoformat()
        for field in ('page_id', 'verified_page_currency', 'amount', 'include_source_ids', 'replace_fixed_test_price'):
            binding.pop(field, None)
        binding['price_mode'] = 'source'
        connection, created = WebcakeEmployeeConnection.objects.get_or_create(key_digest=key_digest(account['token']),
            defaults=dict(organization_id=org, employee_uuid=employee, team_uuid=team,
                enabled=account.get('enabled') is True, policy=policy))
        if (connection.organization_id, str(connection.employee_uuid), str(connection.team_uuid)) != (org, employee, team):
            raise ValueError('connection_owner_conflict')
        if created:
            Audit.objects.create(actor_uuid=policy['actor_uuid'], action='webcake.connection_imported',
                kind='webcake', object_uuid=connection.pk, before={},
                after={'employee_uuid':employee, 'team_uuid':team, 'pages':len(owned)})
        elif refresh:
            connection.policy = policy
            connection.save(update_fields=['policy'])
            for dynamic in WebcakeConnectedPage.objects.filter(connection=connection):
                if not dynamic.config.get('dynamic_page'): continue
                dynamic.config['publish_enabled'] = policy.get('publish_enabled', False)
                dynamic.save(update_fields=['config'])
            Audit.objects.create(actor_uuid=policy['actor_uuid'], action='webcake.connection_policy_refreshed',
                kind='webcake', object_uuid=connection.pk, before={},
                after={'publish_enabled':policy.get('publish_enabled', False)})
        for c in owned:
            page, _ = WebcakeConnectedPage.objects.get_or_create(page_id=c['report_binding']['page_id'],
                defaults={'connection': connection, 'config': c, 'location': c['location'], 'name': c.get('page_name', '')})
            if page.connection_id != connection.pk: raise ValueError('page_owner_conflict')
    return WebcakeEmployeeConnection.objects.count(), WebcakeConnectedPage.objects.count()


from rest_framework.views import APIView
from rest_framework.exceptions import PermissionDenied


class WebcakeConnectionsView(APIView):
    """Internal status only: never includes secrets or customer payloads."""
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        ctx = request.auth
        role = ctx.get('role')
        qs = WebcakeEmployeeConnection.objects.all()
        if role in {'ceo', 'accountant'}:
            pass
        elif role == 'leader':
            qs = qs.filter(team_uuid__in=[t['uuid'] for t in ctx.get('teams', [])])
        elif role == 'ads':
            qs = qs.filter(employee_uuid=ctx['employee_uuid'], team_uuid=ctx['team_uuid'])
        else:
            raise PermissionDenied('Không có quyền xem kết nối.')
        pages = WebcakeConnectedPage.objects.filter(connection__in=qs).order_by('-last_received_at')[:100]
        return Response({'pages': [{'page_id': str(p.pk), 'connection_id': str(p.connection_id),
            'employee_uuid': str(p.connection.employee_uuid), 'team_uuid': str(p.connection.team_uuid),
            'name': p.name, 'location': p.location, 'last_received_at': p.last_received_at} for p in pages.select_related('connection')],
            'pending': list(WebcakeUnresolvedDelivery.objects.filter(connection__in=qs)
                .order_by('-last_received_at').values('uuid','reason','receive_count','last_received_at')[:100])})
