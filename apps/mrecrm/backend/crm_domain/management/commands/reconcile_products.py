"""Read-only by default; --apply only creates reporting references, never edits orders."""
import hashlib
import json
import re
from collections import Counter
from uuid import UUID
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from crm_domain.models import ProductReference, CampaignDay, WebcakeWebhookInbox, Audit, WriteLock
from crm_domain.product_mapping import Catalog, key, campaign_candidate, product_candidates, form_product_names, load_catalog, resolve_webcake, resolve_campaign, lookup, repair_encoding


class Command(BaseCommand):
    def add_arguments(self, parser):
        parser.add_argument('--team', required=True, type=UUID)
        parser.add_argument('--source', choices=['all', 'webcake', 'campaign'], default='all')
        parser.add_argument('--apply', action='store_true')
        parser.add_argument('--actor', type=UUID)
        parser.add_argument('--reason', default='')
        # User 01/12/2026: add only the names a form states itself (Trend `product_name`), for a Team that already
        # has a product list; book/offer titles and campaign names stay the Leader's job there.
        parser.add_argument('--form-names-only', action='store_true')

    def handle(self, *args, **options):
        team = options['team']
        if options['apply'] and (not options['actor'] or len(options['reason'].strip()) < 10):
            raise CommandError('--apply requires --actor and a reason of at least 10 characters')
        # Read saved source only. No external calls or Sheet/Apps Script access.
        campaigns = (list(CampaignDay.objects.filter(team_uuid=team).values_list('name', flat=True).distinct())
                     if options['source'] != 'webcake' and not options['form_names_only'] else [])
        inbox = list(WebcakeWebhookInbox.objects.filter(team_uuid=team).order_by('uuid'))
        candidates = {}
        for name in campaigns:
            candidate = repair_encoding(campaign_candidate(name))
            if candidate and len(candidate) <= 200:
                candidates.setdefault(key(candidate), (candidate, 'campaign_name'))
        catalog = load_catalog(team)
        for receipt in inbox:
            if options['source'] == 'campaign':
                break
            if resolve_webcake(receipt.payload, catalog)['reason'] == 'matched':
                continue  # Do not create offer-title duplicates of a known primary.
            for title in form_product_names(receipt.payload):
                title = ' '.join(repair_encoding(title).split())
                if 0 < len(title) <= 200:
                    candidates.setdefault(key(title), (title, 'form_product_name'))
            if options['form_names_only']:
                continue
            # Titles identify catalog entries, never a combo's primary product.
            for title in product_candidates(receipt.payload):
                title = repair_encoding(title).strip()
                if 0 < len(title) <= 200:
                    candidates.setdefault(key(title), (title, 'selected_book_title'))
        catalog = load_catalog(team)
        existing = {p['name_key'] for p in catalog}
        new = {k: v for k, v in candidates.items() if lookup(v[0], catalog)['reason'] == 'unknown_product'}
        before = self.fingerprint(inbox)
        if options['apply']:
            with transaction.atomic():
                WriteLock.objects.get_or_create(pk=1)
                WriteLock.objects.select_for_update().get(pk=1)
                catalog = load_catalog(team)
                for k, (name, evidence) in sorted(new.items()):
                    if lookup(name, catalog)['reason'] != 'unknown_product':
                        continue
                    row, created = ProductReference.objects.get_or_create(team_uuid=team, name_key=k,
                        defaults={'name': name.upper(), 'evidence': {'type': evidence, 'discovered': True}})
                    if created:
                        Audit.objects.create(actor_uuid=options['actor'], action='product.reference.create',
                            kind='product', object_uuid=row.pk, after={'team': str(team), 'name': row.name}, reason=options['reason'])
            catalog = load_catalog(team)
        else:
            catalog = Catalog([*catalog, *[dict(uuid='candidate:'+k,name=v[0].upper(),name_key=k,aliases=[],version=1) for k,v in new.items()]])
        resolved = [resolve_webcake(r.payload, catalog) for r in inbox]
        campaign_results = [resolve_campaign(name, catalog) for name in campaigns]
        after = self.fingerprint(list(WebcakeWebhookInbox.objects.filter(team_uuid=team).order_by('uuid')))
        self.stdout.write(json.dumps({'applied': options['apply'], 'team': str(team),
            'catalog_existing': len(existing), 'catalog_candidates': len(new),
            'webcake_receipts': len(inbox), 'webcake_reasons': dict(Counter(r['reason'] for r in resolved)),
            'distinct_campaign_names': len(campaigns), 'campaign_reasons': dict(Counter(r['reason'] for r in campaign_results)),
            'inbox_unchanged': before == after,
            'unresolved_orders': [{'receipt':str(r.pk),'order':r.display_id,'reason':m['reason']}
                for r,m in zip(inbox,resolved) if m['reason']!='matched']}, ensure_ascii=False))

    @staticmethod
    def fingerprint(rows):
        values = [(str(r.pk),r.product,r.state,r.reason,r.normalized,r.payload_hash,r.receive_count) for r in rows]
        return hashlib.sha256(json.dumps(values,sort_keys=True,default=str).encode()).hexdigest()
