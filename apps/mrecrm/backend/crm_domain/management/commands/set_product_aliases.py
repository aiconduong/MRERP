"""Operator-only, audited replacement of verified aliases within one Team."""
from uuid import UUID
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from crm_domain.models import ProductReference, Audit, WriteLock
from crm_domain.product_mapping import key, PLACEHOLDERS


class Command(BaseCommand):
    def add_arguments(self, parser):
        parser.add_argument('--team', required=True, type=UUID)
        parser.add_argument('--product', required=True, type=UUID)
        parser.add_argument('--expected-version', required=True, type=int)
        parser.add_argument('--alias', action='append', default=[])
        parser.add_argument('--actor', required=True, type=UUID)
        parser.add_argument('--reason', required=True)

    def handle(self, *args, **options):
        reason = options['reason'].strip()
        aliases = list(dict.fromkeys(a.strip() for a in options['alias']))
        if len(reason) < 10 or len(reason) > 2000:
            raise CommandError('Provide a reason/evidence of 10–2000 characters')
        if len(aliases) > 100 or any(len(a) > 200 or key(a) in PLACEHOLDERS for a in aliases):
            raise CommandError('Invalid aliases')
        with transaction.atomic():
            # Rare administrative operation, not in webhook or report request path.
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            row = ProductReference.objects.select_for_update().filter(pk=options['product'], team_uuid=options['team']).first()
            if row is None:
                raise CommandError('Product not found in this Team')
            if row.version != options['expected_version']:
                raise CommandError('Version conflict; read the current reference first')
            wanted = {key(a) for a in aliases}
            for other in ProductReference.objects.filter(team_uuid=row.team_uuid).exclude(pk=row.pk):
                if wanted & {key(other.name), *(key(a) for a in other.aliases)}:
                    raise CommandError('Alias already identifies another product in this Team')
            before = {'aliases': row.aliases, 'version': row.version}
            row.aliases = aliases
            row.version += 1
            row.evidence = {'reason': reason, 'actor': str(options['actor']), 'type': 'operator_verified_aliases'}
            row.save(update_fields=['aliases', 'version', 'evidence', 'updated_at'])
            Audit.objects.create(actor_uuid=options['actor'], action='product.reference.aliases',
                kind='product', object_uuid=row.pk, before=before,
                after={'aliases': row.aliases, 'version': row.version, 'team': str(row.team_uuid)}, reason=reason)
        self.stdout.write(str(row.pk) + ' version=' + str(row.version))
