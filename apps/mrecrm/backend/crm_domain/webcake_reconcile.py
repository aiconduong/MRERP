"""ADR-0098: hourly Webcake API reconciliation, so nobody has to check orders by hand.

Webcake sometimes never sends the webhook of an order, and staff later cancel or mark orders on Webcake.
Every hour this reuses the explicit history run (same checks, same identity locks) over yesterday and
today: orders CRM never received are imported and then go through the normal webhook rules (form Ads
code, duplicates, blacklist, fake phones). Days still covered by the Sheet history are skipped by the run.

Cancelled/returned orders: Webcake statuses 4, 5, 6 and 15 are reported in the Audit of each run. They
only drop an already recorded order when WEBCAKE_RECONCILE_DROP_STATUSES lists them, after the meaning
of each status has been checked against the Sheet.
"""
import json
import os
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .models import Audit, WebcakeHistoryRun, WebcakeReportOrder, WebcakeSourceOrder, WebcakeWebhookInbox

EVERY = timedelta(minutes=60)
SETTLE = timedelta(minutes=5)  # leave the newest orders to their webhook
STARTED = 'webcake_reconcile.started'
REVIEW_STATUSES = (4, 5, 6, 15)


def enabled():
    return os.getenv('WEBCAKE_AUTO_RECONCILE', '0') == '1'


def drop_statuses():
    return {int(v) for v in os.getenv('WEBCAKE_RECONCILE_DROP_STATUSES', '').split(',') if v.strip().isdigit()}


def connections():
    """Teams to reconcile: every Team that turned on "Tự đọc đơn" on screen (ADR-0108), plus the operator file."""
    found = []
    try:
        root = json.loads(Path(settings.WEBCAKE_HISTORY_CONFIG).read_text(encoding='utf-8'))
        found = [c for c in root.get('connections', []) if c.get('enabled') is True and c.get('team_uuid')]
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    from .models import WebcakeWorkspaceSweep
    listed = {str(c['team_uuid']) for c in found}
    for team in WebcakeWorkspaceSweep.objects.filter(enabled=True).values_list('team_uuid', flat=True):
        if str(team) not in listed:
            found.append({'team_uuid': str(team), 'enabled': True})
    return found


def team_actor(team):
    """The automation identity already configured for the Team's Webcake pages."""
    from .webcake_test import config
    from .webcake_webhook import page_configs
    try:
        for c in page_configs(config()):
            if str(c.get('team_uuid')) == str(team) and c.get('actor_uuid'):
                return c['actor_uuid']
    except Exception:  # noqa: BLE001 - no configuration means no automatic run
        return None
    return None


def auto_runs(team):
    return Audit.objects.filter(action=STARTED, after__team_uuid=str(team)).values_list('object_uuid', flat=True)


def drop_cancelled(run):
    """Report (and, when configured, drop) recorded orders whose Webcake status is now cancelled-like."""
    wanted, found = drop_statuses(), []
    for row in run.rows:
        status = (row.get('details') or {}).get('status')
        if status not in REVIEW_STATUSES:
            continue
        source = WebcakeSourceOrder.objects.filter(organization_id=run.organization_id, display_id=row['display_id'],
                                                   details__page_id=row['page_id']).first()
        report = WebcakeReportOrder.objects.filter(source=source, state='accepted').first() if source else None
        if not report:
            continue
        found.append({'display_id': row['display_id'], 'status': status, 'dropped': status in wanted})
        if status not in wanted:
            continue
        with transaction.atomic():
            report = WebcakeReportOrder.objects.select_for_update().get(pk=report.pk)
            order = report.order
            report.state, report.reason, report.order = 'excluded', 'source_status_cancelled', None
            report.revision += 1
            report.save()
            if order:
                order.delete()  # PROTECT on settlements/company sources keeps a used order
            WebcakeWebhookInbox.objects.filter(organization_id=run.organization_id, page_id=row['page_id'],
                                               display_id=row['display_id']).update(
                state='excluded', reason='source_status_cancelled', next_attempt_at=None, processed_at=timezone.now())
    return found


def auto_reconcile(now=None):
    """One step for every enabled Team: promote a finished scan to import, or start the hourly run."""
    if not enabled():
        return False
    from .webcake_history import OPEN, ZONE, history_config, revision
    from .webcake_sync import SyncError
    now = now or timezone.now()
    worked = False
    for conn in connections():
        team = str(conn['team_uuid'])
        mine = list(auto_runs(team))
        for run in WebcakeHistoryRun.objects.filter(team_uuid=team, state='ready', pk__in=mine):
            found = drop_cancelled(run)
            run.state = 'importing'
            run.save(update_fields=['state', 'updated_at'])
            Audit.objects.create(actor_uuid=run.actor_uuid, action='webcake_reconcile.import', kind='webcake_history',
                                 object_uuid=run.pk, after={'team_uuid': team, 'ready': sum(r.get('reason') == 'ready' for r in run.results),
                                                            'status_review': found})
            worked = True
        if WebcakeHistoryRun.objects.filter(team_uuid=team, state__in=OPEN).exists():
            continue
        last = Audit.objects.filter(action=STARTED, after__team_uuid=team).order_by('-created_at').first()
        if last and now - last.created_at < EVERY:
            continue
        actor = team_actor(team)
        try:
            c = history_config(team)
        except SyncError:
            continue
        if not actor:
            continue
        local = now.astimezone(ZONE)
        run = WebcakeHistoryRun.objects.create(team_uuid=team, actor_uuid=actor, organization_id=c['organization_id'],
                                               date_from=(local - timedelta(days=1)).date(), until=now - SETTLE,
                                               credential_revision=revision(c))
        Audit.objects.create(actor_uuid=actor, action=STARTED, kind='webcake_history', object_uuid=run.pk,
                             after={'team_uuid': team, 'date_from': str(run.date_from)})
        worked = True
    return worked
