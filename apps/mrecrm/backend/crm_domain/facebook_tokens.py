"""ADR-0124 (user 02/12/2026): several Facebook tokens per Team, one per Business Manager.

Token 1 is the connection's own source (`CampaignConnection.source_id/source_revision`); further tokens are
`CampaignToken` rows, each a separate reader source file (`team-<12hex>`). Every ad account is read by one
token (`CampaignAccount.token`, null = Token 1). CRM never sees a token: only its HMAC revision.
"""
import time
from dataclasses import dataclass

from django.utils import timezone

from .models import Audit, CampaignAccount, CampaignCollection, CampaignReset

MAX_TOKENS = 10
OPEN = ['collecting', 'ready', 'blocked', 'paused', 'waiting']


@dataclass
class Slot:
    token: object  # CampaignToken, or None for Token 1
    source: str
    revision: str
    listed: object  # list of account ids from the last complete listing, or None when unknown

    @property
    def id(self):
        return self.token.pk if self.token is not None else None


def first_slot(connection):
    return Slot(None, connection.source_id, connection.source_revision, connection.listed)


def slots(connection):
    """Token 1 first, then the extra tokens in the order they were added. A shared (`legacy`) Team has one."""
    out = [first_slot(connection)]
    if connection.source_id != 'legacy':
        out += [Slot(t, t.source_id, t.source_revision, t.listed) for t in connection.tokens.order_by('created_at', 'uuid')]
    return out


def slot_for(connection, token):
    return next((s for s in slots(connection) if s.id == (token.pk if token is not None else None)), None)


def account_source(account):
    """(source, revision) of the token that reads this account."""
    token = account.token
    if token is not None:
        return token.source_id, token.source_revision
    return account.connection.source_id, account.connection.source_revision


def fresh_source(account_id):
    """The account's token as stored now (callers compare it with a job's revision)."""
    account = CampaignAccount.objects.select_related('connection', 'token').get(pk=account_id)
    return account_source(account)


def team_revisions(connection):
    # Token 1 always counts, even unset (jobs of an unconfigured source carry the same empty revision).
    revisions = {connection.source_revision}
    if connection.source_id != 'legacy':
        revisions |= {r for r in connection.tokens.values_list('source_revision', flat=True) if r}
    return sorted(revisions)


def team_cooldown(connection):
    """A Team waits while any of its tokens rests after a Meta rate limit."""
    from .campaigns import cooldown
    return max((v for r in team_revisions(connection) if (v := cooldown(r))), default=None)


def verify_sources(pairs, client, seconds):
    """`verify_read_only` once per distinct token. Returns the verifiers (their source metrics)."""
    out = []
    for source, revision in sorted(set(pairs)):
        verifier = client(deadline=time.monotonic() + seconds, source=source, expected_revision=revision or 'invalid')
        verifier.verify_read_only()
        out.append(verifier)
    return out


def bump(connection, actor, action, before, after):
    """A token of the Team changed: same effect as `adopt_revision` for Token 1 (caller holds the write lock)."""
    connection.revision += 1
    connection.save(update_fields=['revision', 'updated_at'])
    now = timezone.now()
    CampaignReset.objects.filter(account__connection=connection, status__in=['queued', 'running', 'ready']).update(
        status='failed', error_code='revision', finished_at=now, payload={}, resolved=[])
    CampaignCollection.objects.filter(connection=connection, status__in=OPEN).update(
        status='cancelled', error_code='revision', lease_id=None, lease_until=None, updated_at=now)
    Audit.objects.create(actor_uuid=actor, action=action, kind='facebook', object_uuid=connection.pk, before=before, after=after)


def label(connection, token):
    """"Token 1", "Token 2"… as the screen numbers them."""
    for i, slot in enumerate(slots(connection)):
        if slot.id == (token.pk if token is not None else None):
            return f'Token {i + 1}'
    return 'Token'


NOBODY = object()


def duplicate_of(connection, revision, skip=NOBODY):
    """The other slot of the Team that already holds this exact token (same HMAC revision), if any.
    `skip` is the slot id being changed (None = Token 1)."""
    for slot in slots(connection):
        if (skip is NOBODY or slot.id != skip) and slot.revision and slot.revision == revision:
            return slot
    return None
