"""Preserve exact source codes already bound to an ERP UUID, never guess names."""
from collections import defaultdict
import re

from .models import CampaignRecognition


def historical_owners():
    """Project identity triples, not campaign names/observation JSON per report."""
    from django.db import connection
    if connection.vendor == 'postgresql':
        table = connection.ops.quote_name(CampaignRecognition._meta.db_table)
        with connection.cursor() as cursor:
            cursor.execute(f"""SELECT DISTINCT entry->>'employee_code',
                entry->>'employee_uuid', entry->>'team_uuid'
                FROM {table} CROSS JOIN LATERAL jsonb_array_elements(history) AS entry""")
            yield from cursor.fetchall()
    else:
        for history in CampaignRecognition.objects.values_list('history', flat=True).iterator(chunk_size=500):
            for entry in history:
                yield entry.get('employee_code', ''), entry.get('employee_uuid'), entry.get('team_uuid')


def report_display_references(refs):
    """Use a verified, unambiguous campaign alias across every report month.

    This changes display labels only, never source matching or historical ownership.
    Multiple aliases have no canonical choice: retain the ERP name in that case.
    """
    aliases = defaultdict(set)
    for ref in source_references(refs):
        code = ref['code'].strip().upper()
        if code and not re.fullmatch(r'(?:MRE\s*)?\d+', code):
            aliases[ref['uuid']].add(code)
    return {ref['uuid']: {**ref, **({'name': next(iter(aliases[ref['uuid']])),
                                  'code': next(iter(aliases[ref['uuid']]))}
                                 if len(aliases[ref['uuid']]) == 1 else {})}
            for ref in refs}


def source_references(refs):
    current = {e['uuid']: e for e in refs}
    owners = defaultdict(set)
    for employee in refs:
        owners[' '.join(employee['code'].upper().split())].add((employee['uuid'], employee['team_uuid']))
    # Include conflicting historical owners even when they are no longer in scope.
    # Return no identity or alias for those owners to the caller.
    for raw_code, employee_uuid, team_uuid in historical_owners():
        code = ' '.join((raw_code or '').upper().split())
        if code and employee_uuid and team_uuid:
            owners[code].add((employee_uuid, team_uuid))
    result = list(refs)
    current_codes = {' '.join(e['code'].upper().split()) for e in refs}
    for code, bindings in owners.items():
        if len(bindings) != 1 or code in current_codes:
            continue
        uuid, team = next(iter(bindings))
        employee = current.get(uuid)
        if employee and employee['team_uuid'] == team:
            result.append({**employee, 'code': code})
    return result


def repairable_history(history, owner, match):
    """Only restore missing bindings when the whole history agrees on one owner."""
    target = (owner['uuid'], owner['team_uuid'])
    if any(h.get('employee_uuid') and (h['employee_uuid'], h.get('team_uuid')) != target for h in history):
        return history
    result = []
    for entry in history:
        recognized = match(entry.get('name', ''))
        if not entry.get('employee_uuid') and recognized and (recognized['uuid'], recognized['team_uuid']) == target:
            entry = {**entry, 'employee_uuid': owner['uuid'], 'team_uuid': owner['team_uuid'],
                     'employee_name': owner['name'], 'employee_code': recognized['code'], 'basis': 'source_code_restored'}
        result.append(entry)
    return result


def report_tab_labels(refs, labels):
    """User 01/12/2026: every Team gets a report tab per Ads person (not only those with a historical alias).

    The tab shows the campaign alias (history, then the Team's Ads code table when it has exactly one code for the
    person), else the short given name (the full name when two people of the Team share it). Read once per context
    request; never polled."""
    from .models import AdsCodeAlias
    erp_like = re.compile(r'(?:MRE\s*)?\d+', re.I)
    teams = {str(r.get('team_uuid')) for r in refs if r.get('team_uuid')}
    table = defaultdict(set)
    if teams:
        for team, code, employee in AdsCodeAlias.objects.filter(team_uuid__in=teams).values_list('team_uuid', 'code', 'employee_uuid'):
            table[(str(team), str(employee))].add(code.strip().upper())
    short = lambda ref: (ref.get('name') or '').split()[-1] if (ref.get('name') or '').split() else ''
    shared = defaultdict(int)
    for ref in refs:
        shared[(str(ref.get('team_uuid')), short(ref).casefold())] += 1
    result = {}
    for ref in refs:
        alias = (labels.get(ref['uuid'], {}).get('code') or '').strip()
        codes = table.get((str(ref.get('team_uuid')), str(ref['uuid'])), set())
        if alias and not erp_like.fullmatch(alias):
            label = alias
        elif len(codes) == 1:
            label = next(iter(codes))
        elif short(ref) and shared[(str(ref.get('team_uuid')), short(ref).casefold())] == 1:
            label = short(ref)
        else:
            label = ref.get('name') or ref.get('code') or ''
        result[ref['uuid']] = label
    return result
