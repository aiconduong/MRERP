"""Bounded local shared-key experiment; no automatic production enrollment.

Authentication identifies the permitted producer scope. The explicit Ads field
declares attribution, not the identity of a Webcake logged-in user.
"""
from rest_framework.exceptions import AuthenticationFailed

from .models import WebcakeEmployeeConnection, CampaignRecognition, Audit


def team_owner(anchor, code, settings):
    """Resolve verified aliases, never customer names or the shared key owner.

    Current employment/Team eligibility is checked by the worker before money
    is published. Historical conflicting owners remain ambiguous.
    """
    from copy import deepcopy
    from datetime import date, datetime, time
    from zoneinfo import ZoneInfo
    import secrets
    import uuid
    from .webcake_blacklist import lock
    owners = set()
    for history in CampaignRecognition.objects.values_list('history', flat=True).iterator():
        for entry in history:
            if str(entry.get('employee_code', '')).strip().upper() == code:
                try:
                    owners.add((str(uuid.UUID(entry['employee_uuid'])), str(uuid.UUID(entry['team_uuid']))))
                except (ValueError, KeyError, TypeError):
                    return None, 'unknown_or_ambiguous_ads_code'
    for connection in WebcakeEmployeeConnection.objects.filter(organization_id=anchor.organization_id):
        if connection.policy.get('report_binding', {}).get('employee_code', '').strip().upper() == code:
            owners.add((str(connection.employee_uuid), str(connection.team_uuid)))
    if not owners:
        return None, 'unrecognized_ads_code'
    if len(owners) != 1:
        return None, 'unknown_or_ambiguous_ads_code'
    employee, team = next(iter(owners))
    if team != str(anchor.team_uuid):
        return None, 'ads_owner_outside_team'
    lock('webcake-owner:' + anchor.organization_id + ':' + employee)
    connections = list(WebcakeEmployeeConnection.objects.filter(
        organization_id=anchor.organization_id, employee_uuid=employee))
    if connections:
        if len(connections) != 1 or not connections[0].enabled or str(connections[0].team_uuid) != team:
            return None, 'ads_owner_unavailable'
        return connections[0], None
    try:
        day = date.fromisoformat(settings['new_employee_report_from'])
    except (ValueError, KeyError, TypeError):
        return None, 'team_reporting_window_unconfigured'
    policy = deepcopy(anchor.policy)
    policy.pop('api_configurations', None)
    policy.pop('product', None)
    policy.update(require_owner_eligible=True, dynamic_page=True)
    policy['report_binding'] = dict(employee_uuid=employee, employee_code=code,
        currency='VND', price_mode='source', reporting_enabled=True,
        date_from=day.isoformat(), new_orders_from=datetime.combine(day, time.min, ZoneInfo('Asia/Ho_Chi_Minh')).isoformat())
    # Internal ownership record only: no individual credential is issued.
    connection = WebcakeEmployeeConnection.objects.create(organization_id=anchor.organization_id,
        employee_uuid=employee, team_uuid=team, key_digest=secrets.token_hex(32), policy=policy)
    Audit.objects.create(actor_uuid=policy['actor_uuid'], action='webcake.team_owner_enrolled',
        kind='webcake', object_uuid=connection.pk, before={},
        after={'employee_uuid':employee, 'team_uuid':team, 'ads_code':code})
    return connection, None


def route(config, payload):
    from .webcake_dynamic import page_identity, quarantine
    pilot = config['_shared_ads_pilot']
    anchor = WebcakeEmployeeConnection.objects.filter(
        pk=pilot.get('anchor_connection'), enabled=True,
        organization_id=pilot.get('organization_id'), team_uuid=pilot.get('team_uuid')).first()
    if anchor is None:
        raise AuthenticationFailed('Kết nối thử đã tắt hoặc sai phạm vi.')

    def hold(reason):
        return config, quarantine(anchor, payload, reason)

    page, reason = page_identity(payload)
    if reason:
        return hold(reason)
    if pilot.get('scope') != 'team' and str(page) not in pilot.get('test_page_ids', []):
        return hold('ads_pilot_page_out_of_scope')
    # Team credential receives pages before employee attribution.
    if pilot.get('scope') == 'team':
        from .models import WebcakeConnectedPage
        existing = WebcakeConnectedPage.objects.select_related('connection').filter(pk=page).first()
        if existing:
            if existing.connection.organization_id != anchor.organization_id or existing.connection.team_uuid != anchor.team_uuid:
                return hold('page_owner_conflict')
        from .webcake_order_attribution import enabled
        if enabled():
            if existing:
                return {**config, '_connection_id':str(existing.connection_id)}, None
            from .webcake_teams import unassigned_owner
            owner = unassigned_owner(anchor, pilot.get('new_employee_report_from'))
            return {**config, '_connection_id':str(owner.pk)}, None
        if existing:
            if existing.config.get('allocation_confirmed') and existing.connection.employee_uuid:
                return {**config, '_connection_id':str(existing.connection_id)}, None
    from .webcake_attribution import ads_code, attach_unassigned
    code, error = ads_code(payload)
    if error:
        return hold(error)
    if not code:
        if pilot.get('scope') == 'team':
            if existing and existing.connection.employee_uuid:
                return {**config, '_connection_id':str(existing.connection_id)}, None
            from .webcake_teams import unassigned_owner
            owner = unassigned_owner(anchor, pilot.get('new_employee_report_from'))
            return {**config, '_connection_id':str(owner.pk)}, None
        return hold('missing_ads_code')
    code = code.strip().upper()
    if pilot.get('scope') == 'team':
        owner, reason = team_owner(anchor, code, pilot)
        if reason == 'unrecognized_ads_code' and not existing:
            from .webcake_teams import unassigned_owner
            owner = unassigned_owner(anchor, pilot.get('new_employee_report_from'))
        elif reason:
            return hold('unknown_or_ambiguous_ads_code' if reason == 'unrecognized_ads_code' else reason)
        if existing and existing.connection.employee_uuid is None and owner.employee_uuid:
            from .webcake_sync import authorize
            reason = attach_unassigned(existing.pk, owner, authorize(owner.policy), code)
            if reason:
                return hold(reason)
        return {**config, '_connection_id': str(owner.pk)}, None
    # Never scan arbitrary customer text, guess names, or fall back to the key owner.
    matches = [m for m in pilot.get('members', []) if m.get('ads_code') == code]
    if len(matches) != 1:
        return hold('unknown_or_ambiguous_ads_code')
    member = matches[0]
    owner = WebcakeEmployeeConnection.objects.filter(
        pk=member.get('connection_id'), enabled=True, employee_uuid=member.get('employee_uuid'),
        organization_id=anchor.organization_id, team_uuid=anchor.team_uuid).first()
    if owner is None:
        return hold('ads_owner_unavailable')
    # Existing resolver still locks/checks page ownership; worker rechecks ERP eligibility.
    return {**config, '_connection_id': str(owner.pk)}, None
