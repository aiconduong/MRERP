"""Evidence for same-product repeats; unknown books never match every product."""
import unicodedata
import re


def product_key(value):
    if not isinstance(value, str):
        return ''
    value = ' '.join(unicodedata.normalize('NFKC', value).split()).casefold()
    # Older/test forms used this field for the purchase choice. A generic
    # "Buy Combo 2 Books" label is never a cross-page product identity.
    return '' if value in {'', 'product', 'undefined', 'null', 'none'} or re.match(r'^buy\s+(?:combo|\d+\s+books?\b)',value) else value


def book_product(row):
    """EDU's verified product field, independent of combo price or page ID.

    radio_input_2 is meaningful only in the books profile. Reporting product
    mapping and the original normalized money/description remain untouched.
    """
    fields = row.payload.get('fields')
    fields = fields if isinstance(fields, dict) else {}
    radio = fields.get('radio')
    radio = radio if isinstance(radio, dict) else {}
    values = {product_key(v) for v in (row.payload.get('product'), fields.get('product'),
              fields.get('radio_input_2'), radio.get('radio_input_2'))} - {''}
    if values:
        # Conflicting fields are not proof that two products are the same.
        return next(iter(values)) if len(values) == 1 else ''
    if not row.normalized.get('product_unidentified'):
        return product_key(row.normalized.get('product') or row.product)
    return ''


def first_in_group(row, matches):
    """ADR-0085: of repeated orders, the earliest received one is the order; later ones are not recorded.

    An already accepted repeat always wins. Ties on arrival time fall back to the receipt UUID,
    so every member of a group reaches the same answer under the group lock."""
    if any(m.state == 'accepted' for m in matches):
        return False
    def key(r):
        # Same arrival instant: the lower Webcake order number came first; the UUID only breaks a true tie.
        display = int(r.display_id) if str(r.display_id).isdigit() else 0
        return (r.received_at, display, str(r.pk))
    me = key(row)
    return all(me < key(m) for m in matches)


def matching_orders(row):
    from .models import WebcakeWebhookInbox
    others = WebcakeWebhookInbox.objects.filter(organization_id=row.organization_id).exclude(pk=row.pk).exclude(state='excluded')
    # User 02/12/2026: a receipt held with no package (no price, no currency) never makes the full order of the same
    # submission a repeat; the bare one is dropped instead (webcake_webhook.bare_repeat).
    others = others.exclude(state='pending', reason='currency_unverified')
    if row.normalized.get('version') != 'webcake-books-php-v1':
        return list(others.filter(duplicate_group=row.duplicate_group))
    product = book_product(row)
    if not product:
        return []
    others = others.filter(normalized_phone=row.normalized_phone, source_day=row.source_day,
                           normalized__version='webcake-books-php-v1')
    return [other for other in others if book_product(other) == product]
