"""ADR-0108 (user 26/11: a new Team only fills its tokens and keys): a Team's first product list builds itself.

A Team with no product yet gets its products from its own saved orders and campaign names, the same rules as the
operator command `reconcile_products --apply` (never edits orders, never calls anything outside). A Team that
already has a product list is never touched: its Leader keeps naming and merging products on the screen.
"""
from datetime import timedelta
from io import StringIO

from django.core.management import call_command
from django.utils import timezone

from .models import Audit, CampaignDay, ProductReference, WebcakeWebhookInbox

EVERY = timedelta(hours=6)
STARTED = 'product.catalog_auto'
REASON = 'ADR-0108: tự tạo danh mục sản phẩm cho Team mới từ đơn và tên campaign đã lưu.'


def candidate_teams():
    teams = set(WebcakeWebhookInbox.objects.exclude(team_uuid=None).values_list('team_uuid', flat=True).distinct())
    teams |= set(CampaignDay.objects.exclude(team_uuid=None).values_list('team_uuid', flat=True).distinct())
    return sorted(teams - set(ProductReference.objects.values_list('team_uuid', flat=True).distinct()), key=str)


def auto_products(now=None):
    """One Team per call at most. Returns True when a Team was handled."""
    from .automation_context import team_actors
    now = now or timezone.now()
    for team in candidate_teams():
        last = Audit.objects.filter(action=STARTED, after__team_uuid=str(team)).order_by('-created_at').first()
        if last and now - last.created_at < EVERY:
            continue
        actors = team_actors(team)
        if not actors:
            continue
        call_command('reconcile_products', team=team, apply=True, actor=actors[0], reason=REASON, stdout=StringIO())
        Audit.objects.create(actor_uuid=actors[0], action=STARTED, kind='product', object_uuid=team,
                             after={'team_uuid': str(team), 'products': ProductReference.objects.filter(team_uuid=team).count()})
        return True
    return form_names()


FORM_NAMES = 'product.catalog_form_names'
FORM_REASON = 'Người dùng 01/12/2026: tự thêm tên sản phẩm form ghi sẵn (product_name) vào danh mục.'


def form_names():
    """User 01/12/2026 ("Tự thêm vào danh mục"): a Team with a product list still gets the product names its forms
    state (Trend `product_name`), at most every 6 hours per Team. Only creates references; never renames or merges."""
    from django.core.cache import cache
    from .automation_context import team_actors
    from .product_mapping import form_product_names, key, load_catalog, lookup
    since = timezone.localdate() - timedelta(days=62)
    for team in sorted(set(ProductReference.objects.values_list('team_uuid', flat=True).distinct()), key=str):
        if not cache.add(f'{FORM_NAMES}:{team}', 1, timeout=int(EVERY.total_seconds())):
            continue
        catalog = load_catalog(team)
        missing = False
        for payload in WebcakeWebhookInbox.objects.filter(team_uuid=team, source_day__gte=since).values_list('payload', flat=True).iterator():
            if any(lookup(name, catalog)['reason'] == 'unknown_product' for name in form_product_names(payload)):
                missing = True
                break
        actors = team_actors(team) if missing else []
        if not actors:
            continue
        before = ProductReference.objects.filter(team_uuid=team).count()
        call_command('reconcile_products', team=team, apply=True, form_names_only=True, actor=actors[0],
                     reason=FORM_REASON, stdout=StringIO())
        Audit.objects.create(actor_uuid=actors[0], action=FORM_NAMES, kind='product', object_uuid=team,
                             after={'team_uuid': str(team), 'added': ProductReference.objects.filter(team_uuid=team).count() - before})
        return True
    return False
