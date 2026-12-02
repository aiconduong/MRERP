"""ADR-0121 (user 02/12/2026): the Ads code on the ERP profile fills the Team's Ads code table (ADR-0096).

"Thêm ô vào hồ sơ ERP" + "Theo ERP": HR or the Team's Leader writes BHANH on the profile; CRM puts (Team, BHANH) ->
that person into AdsCodeAlias, which every reader already uses (Webcake/LadiPage/POS orders, GG/FB costs, reports).
- ERP wins: a CRM row with the same code for another person is moved to the ERP person (audited).
- Rows that came from ERP are marked (created_by = ERP_SOURCE); clearing the code in ERP removes the row. Rows a
  Leader added in CRM for codes ERP does not name stay as they are.
- Only Teams whose people the context lists are touched, and nothing at all when ERP does not send ads_code yet.
- Runs when CRM reads the ERP context (requests, worker); skipped while nothing changed. Never blocks a request.
"""
import hashlib
import json
import logging
import uuid

from django.core.cache import cache
from django.db import IntegrityError, transaction

ERP_SOURCE = uuid.uuid5(uuid.NAMESPACE_URL, 'mrerp:employee.ads_code')
SEEN = 600  # seconds a context digest is remembered as already applied
log = logging.getLogger(__name__)


def norm(code):
    return ''.join(str(code or '').upper().split())


def wanted(ctx):
    """(teams fully listed, {(team, code): employee uuid}) from the ERP context; None when ERP sends no ads_code."""
    people = {}
    for key in ('employees', 'performance_employees', 'former_employees'):
        for e in ctx.get(key) or []:
            if e.get('uuid') and e.get('team_uuid'):
                people.setdefault(str(e['uuid']), e)
    if not people or not any('ads_code' in e for e in people.values()):
        return None
    teams = {str(e['team_uuid']) for e in people.values()}
    codes = {}
    for e in people.values():
        code = norm(e.get('ads_code'))
        if code:
            codes[(str(e['team_uuid']), code)] = str(e['uuid'])
    return teams, codes


def sync(ctx):
    found = wanted(ctx)
    if found is None:
        return 0
    teams, codes = found
    digest = hashlib.sha256(json.dumps([sorted(teams), sorted(f'{t}|{c}|{e}' for (t, c), e in codes.items())]).encode()).hexdigest()
    key = 'erp-ads-codes:' + digest
    try:
        if cache.get(key):
            return 0
    except Exception:  # noqa: BLE001 - no cache: just do the (idempotent) work
        pass
    changed = apply(teams, codes)
    try:
        cache.set(key, 1, SEEN)
    except Exception:  # noqa: BLE001
        pass
    return changed


def apply(teams, codes):
    from .models import AdsCodeAlias, Audit
    changed = 0
    with transaction.atomic():
        rows = {(str(r.team_uuid), r.code): r for r in AdsCodeAlias.objects.select_for_update().filter(team_uuid__in=teams)}
        for (team, code), employee in codes.items():
            row = rows.get((team, code))
            if row is None:
                try:
                    with transaction.atomic():
                        row = AdsCodeAlias.objects.create(team_uuid=team, code=code, employee_uuid=employee, created_by=ERP_SOURCE)
                except IntegrityError:
                    continue  # written at the same moment by another process
                Audit.objects.create(actor_uuid=ERP_SOURCE, action='ads_code_erp_added', kind='google', object_uuid=row.pk,
                                     before={}, after={'team': team, 'code': code, 'employee': employee})
                from .ads_code_fix import release_code  # ADR-0122: orders shown under the code move to the person
                release_code(team, code, employee)
                changed += 1
            elif str(row.employee_uuid) != employee or row.created_by != ERP_SOURCE:
                before = {'code': code, 'employee': str(row.employee_uuid), 'created_by': str(row.created_by)}
                AdsCodeAlias.objects.filter(pk=row.pk).update(employee_uuid=employee, created_by=ERP_SOURCE)
                Audit.objects.create(actor_uuid=ERP_SOURCE, action='ads_code_erp_set', kind='google', object_uuid=row.pk,
                                     before=before, after={'team': team, 'code': code, 'employee': employee})
                changed += 1
        for (team, code), row in rows.items():
            if row.created_by == ERP_SOURCE and (team, code) not in codes:
                Audit.objects.create(actor_uuid=ERP_SOURCE, action='ads_code_erp_removed', kind='google', object_uuid=row.pk,
                                     before={'team': team, 'code': code, 'employee': str(row.employee_uuid)}, after={})
                row.delete()
                changed += 1
    if changed:
        log.info('erp_ads_codes.synced', extra={'changed': changed})
    return changed


def sync_quietly(ctx):
    try:
        return sync(ctx)
    except Exception:  # noqa: BLE001 - the code table is a convenience; never block sign-in or a worker step on it
        log.exception('erp_ads_codes.failed')
        return 0
