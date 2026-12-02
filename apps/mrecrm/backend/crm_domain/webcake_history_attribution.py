"""Resolve historical Ads codes without changing an existing page's owner."""
from copy import deepcopy
from types import SimpleNamespace

from .models import WebcakeConnectedPage, WebcakeEmployeeConnection, Audit


def _team_code(row, ctx, team):
    """26/11 (backup review): an unseen page is taken only when its form names an eligible person of this
    Team. A page of another Team sharing the workspace, or a form without a known code, is never taken."""
    from .webcake_attribution import ads_code, codes_in_any_field
    from .webcake_order_attribution import references
    refs = references(ctx, team)
    codes = {' '.join(str(e.get('code') or '').upper().split()) for e in refs if str(team) == str(e.get('team_uuid'))}
    code, error = ads_code(row['details'])
    if error:
        return False
    if not code:
        found = codes_in_any_field(row['details'], codes)
        code = next(iter(found)) if len(found) == 1 else ''
    return bool(code) and code in codes


def resolve(run, row, ctx):
    from .webcake_attribution import ads_code
    from .campaign_identity import historical_owners
    from .webcake_dynamic import effective_config
    from .webcake_team_mapping import team_policy

    page = WebcakeConnectedPage.objects.select_related('connection').filter(pk=row['page_id']).first()
    if page and (page.connection.organization_id != run.organization_id
                 or str(page.connection.team_uuid) != str(run.team_uuid)):
        return None, None, 'page_unmapped'
    from .webcake_order_attribution import enabled
    if enabled() and page:
        if not page.connection.enabled: return None,None,'reporting_disabled'
        return page,effective_config(page),None
    if enabled() and not page:
        # ADR-0107: a page that never sent a webhook joins the Team key, exactly like its first webhook order
        # (webcake_dynamic.resolve); the form Ads code then picks the employee.
        receivers=list(WebcakeEmployeeConnection.objects.filter(organization_id=run.organization_id,
            team_uuid=run.team_uuid,employee_uuid__isnull=True,enabled=True))
        location=str(row['details'].get('location') or '')
        if len(receivers)==1 and location.startswith('https://') and _team_code(row,ctx,run.team_uuid):
            policy=deepcopy(receivers[0].policy)
            binding=policy.get('report_binding')
            if isinstance(binding,dict):
                binding['page_id']=row['page_id']
                policy.update(location=location,product='',dynamic_page=True)
                candidate=SimpleNamespace(pk=row['page_id'],connection=receivers[0],config=policy,
                                          name=row['page_name'],location=location)
                return candidate,effective_config(candidate),None
    code, error = ads_code(row['details'])
    if error:
        return None, None, error if page else 'page_unmapped'
    employee = str(page.connection.employee_uuid) if page and page.connection.employee_uuid else None
    if code:
        owners = {(str(uid), str(team)) for alias, uid, team in historical_owners()
                  if str(alias or '').strip().upper() == code and uid and team}
        for person in ctx.get('employees', []):
            if str(person.get('code', '')).strip().upper() == code:
                owners.add((person['uuid'], person['team_uuid']))
        for owner in WebcakeEmployeeConnection.objects.filter(organization_id=run.organization_id):
            if owner.policy.get('report_binding', {}).get('employee_code', '').strip().upper() == code:
                owners.add((str(owner.employee_uuid), str(owner.team_uuid)))
        if len(owners) != 1:
            return None, None, 'unknown_or_ambiguous_ads_code' if page else 'page_unmapped'
        resolved, team = next(iter(owners))
        if team != str(run.team_uuid):
            return None, None, 'page_unmapped'
        if employee and employee != resolved:
            return None, None, 'page_ads_code_conflict'
        employee = resolved
    if not employee:
        return None, None, 'unassigned_employee' if page else 'page_unmapped'
    person = next((p for p in ctx.get('employees', []) if p['uuid'] == employee
                   and p['team_uuid'] == str(run.team_uuid) and p.get('webcake_eligible') is True), None)
    if not person:
        return None, None, 'employee_unavailable'
    if page and page.connection.employee_uuid:
        if not page.connection.enabled:
            return None, None, 'reporting_disabled'
        return page, effective_config(page), None
    # Require an established Team owner/policy; never inherit another Team's configuration.
    existing=list(WebcakeEmployeeConnection.objects.filter(organization_id=run.organization_id,
        employee_uuid=employee))
    if existing and (len(existing)!=1 or not existing[0].enabled or str(existing[0].team_uuid)!=str(run.team_uuid)):
        return None, None, 'ads_owner_unavailable'
    owner=existing[0] if existing else None
    if not owner:
        # The code already resolves to one currently eligible ERP UUID. Create no
        # public API key; inherit only the existing Team receiver's live policy.
        seed=page.connection if page else WebcakeEmployeeConnection.objects.filter(
            organization_id=run.organization_id,team_uuid=run.team_uuid,enabled=True).first()
        if not seed:
            return None, None, 'ads_owner_unavailable'
        policy=deepcopy(seed.policy)
        policy['report_binding'].update(employee_uuid=employee,employee_code=code)
        owner=SimpleNamespace(pk=None,employee_uuid=employee,team_uuid=run.team_uuid,
            organization_id=run.organization_id,enabled=True,policy=policy)
    policy = deepcopy(owner.policy)
    policy.pop('api_configurations', None)
    policy.pop('team_receiver', None)
    policy.update(dynamic_page=True, require_owner_eligible=True, auto_ads_code=code,
                  location=row['details'].get('location') or (page.location if page else ''))
    policy['report_binding']['page_id'] = row['page_id']
    mapping = team_policy(owner.team_uuid)
    if mapping is not None:
        policy['form_mapping'] = mapping
    candidate = SimpleNamespace(pk=row['page_id'], connection=owner, config=policy,
                                name=page.name if page else row['page_name'], location=policy['location'])
    return candidate, policy, None


def materialize(run, row, candidate, policy, ctx):
    from .webcake_blacklist import lock
    from .webcake_attribution import attach_unassigned
    lock('webcake-owner:' + run.organization_id + ':' + str(candidate.connection.employee_uuid))
    if candidate.connection.pk is None:
        import secrets
        owner=WebcakeEmployeeConnection.objects.filter(organization_id=run.organization_id,
            employee_uuid=candidate.connection.employee_uuid).first()
        if owner and (not owner.enabled or str(owner.team_uuid)!=str(run.team_uuid)):
            return 'ads_owner_unavailable'
        if owner is None:
            owner_policy=deepcopy(policy)
            owner_policy['report_binding'].pop('page_id',None)
            owner=WebcakeEmployeeConnection.objects.create(organization_id=run.organization_id,
                team_uuid=run.team_uuid,employee_uuid=candidate.connection.employee_uuid,
                key_digest=secrets.token_hex(32),policy=owner_policy)
        candidate.connection=owner
    lock('webcake-page:' + row['page_id'])
    page = WebcakeConnectedPage.objects.select_for_update().filter(pk=row['page_id']).first()
    if page and page.connection_id != candidate.connection.pk:
        error = attach_unassigned(page.pk, candidate.connection, ctx, policy.get('auto_ads_code', ''))
        if error:
            return error
    elif not page:
        WebcakeConnectedPage.objects.create(page_id=row['page_id'], connection=candidate.connection,
            config=policy, name=row['page_name'][:200], location=candidate.location)
        Audit.objects.create(actor_uuid=run.actor_uuid, action='webcake_history.page_discovered',
            kind='webcake', object_uuid=row['page_id'], after={'run_uuid':str(run.pk),
            'team_uuid':str(run.team_uuid), 'employee_uuid':str(candidate.connection.employee_uuid)})
    return None
