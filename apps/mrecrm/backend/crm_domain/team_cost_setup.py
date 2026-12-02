"""ADR-0108 (26/11, user: "every Team, not only EDU"): a Team that connects Facebook gets its cost without hand setup.

Facebook now works like Google:
- cost is read on a schedule (CampaignSchedule, five daily slots like EDU), created here once the Team's source
  lists accounts — own token or the CEO's shared one. A schedule someone turned off is never turned back on;
- no CPQC rule is needed: without one the report counts VIT campaigns at the Team's month rate box
  (cpqc.default_policy). A rule the CEO commits still replaces that default. So nothing is copied or invented here.
"""
from django.utils import timezone

from .models import Audit, CampaignAccount, CampaignSchedule


def ensure_schedule(connection, actor):
    """A read schedule for a Team whose source lists accounts. Returns True when one was created."""
    if not actor or CampaignSchedule.objects.filter(connection=connection).exists():
        return False
    if not CampaignAccount.objects.filter(connection=connection, available=True).exists():
        return False
    row = CampaignSchedule.objects.create(connection=connection, actor_uuid=actor, mode='selective', enabled=True,
                                          state='scheduled', next_run_at=timezone.now(), version=1)
    Audit.objects.create(actor_uuid=actor, action='campaign.schedule_auto', kind='campaign', object_uuid=connection.pk,
                         before={}, after={'mode': row.mode, 'enabled': True})
    return True


def ensure(connection, actor):
    """Caller holds the write lock (as mirror() and the CEO's shared-source save do)."""
    ensure_schedule(connection, actor)
