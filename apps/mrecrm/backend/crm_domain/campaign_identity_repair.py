"""Operator-only correction of missing source-code bindings; no HTTP endpoint.

Call only with a freshly verified ERP reference set and after a database backup.
Original published snapshots are retained. No spend, rate or source timestamp changes.
"""
from copy import copy
from uuid import uuid4

from django.db import transaction
from django.utils import timezone

from .campaign_identity import source_references, repairable_history
from .campaigns import recognizable
from .models import Audit, CampaignConnection, CampaignCoverage, CampaignDay, CampaignRecognition, CampaignReset, WriteLock
from .report_publication import record_publication


@transaction.atomic
def restore_missing(team, start, end, refs, actor, *, apply=False, allowed_uuids=None):
    if any(e['team_uuid'] != str(team) for e in refs):
        raise ValueError('Reference outside repair Team')
    WriteLock.objects.get_or_create(pk=1)
    WriteLock.objects.select_for_update().get(pk=1)
    CampaignConnection.objects.select_for_update().get(team_uuid=team)
    source_refs = source_references(refs)
    current_codes = {e['code'] for e in refs}
    aliases = [e for e in source_refs if e['code'] not in current_codes and (allowed_uuids is None or e['uuid'] in allowed_uuids)]
    match = lambda name: recognizable(name, source_refs)
    changes = {}
    histories = {}
    coverage = CampaignCoverage.objects.filter(account__connection__team_uuid=team, date__range=(start, end))
    published = set(coverage.values_list('account_id', 'date', 'reset_id'))
    for row in CampaignDay.objects.filter(reset_id__in=coverage.values('reset_id'), date__range=(start, end), employee_uuid=None).select_related('reset__account').iterator(chunk_size=1000):
        # Only repair rows that are currently published for this account/day.
        if (row.reset.account_id, row.date, row.reset_id) not in published:
            continue
        owner = match(row.name)
        if not owner or owner not in aliases:
            continue
        key = (row.reset.account.account_id, row.campaign_id)
        if key not in histories:
            recognition = CampaignRecognition.objects.get(account_id=key[0], campaign_id=key[1])
            histories[key] = recognition
        recognition = histories[key]
        if any(h.get('employee_uuid') and (h['employee_uuid'], h.get('team_uuid')) != (owner['uuid'], owner['team_uuid']) for h in recognition.history):
            continue
        changes[row.pk] = owner
    counts = {'rows': len(changes), 'snapshots': 0, 'employees': {}}
    for owner in changes.values():
        counts['employees'][owner['uuid']] = counts['employees'].get(owner['uuid'], 0) + 1
    resets = CampaignReset.objects.filter(campaignday__pk__in=changes).distinct()
    counts['snapshots'] = resets.count()
    if not apply or not changes:
        return counts
    operation = uuid4()
    for original in resets:
        replacement = copy(original)
        replacement.pk = uuid4()
        replacement._state.adding = True
        replacement.finished_at = timezone.now()
        replacement.save(force_insert=True)
        rows = list(CampaignDay.objects.filter(reset=original))
        for row in rows:
            owner = changes.get(row.pk)
            row.pk = None
            row.reset = replacement
            if owner:
                row.employee_uuid = owner['uuid']; row.team_uuid = owner['team_uuid']
                row.employee_code = owner['code']; row.employee_name = owner['name']
                row.basis = 'source_code_restored'
        CampaignDay.objects.bulk_create(rows, batch_size=1000)
        coverage.filter(reset=original).update(reset=replacement)
        Audit.objects.create(actor_uuid=actor, action='campaign.source_code_restore', kind='campaign', object_uuid=replacement.pk,
                             before={'snapshot': str(original.pk)}, after={'operation': str(operation), 'snapshot': str(replacement.pk)},
                             reason='Restore exact historical source code to the same active ERP UUID; raw values unchanged.')
        record_publication('campaign-identity', replacement.pk, start, end)
    for recognition in histories.values():
        updated = recognition.history
        for owner in aliases:
            updated = repairable_history(updated, owner, match)
        if updated != recognition.history:
            Audit.objects.create(actor_uuid=actor, action='campaign.source_history_restore', kind='campaign', object_uuid=operation,
                                 before={'recognition': recognition.pk, 'history': recognition.history}, after={'history': updated})
            recognition.history = updated
            recognition.save(update_fields=['history'])
    return counts
