"""ADR-0094: the ad platform of an order, read once from its Ladipage link.

Only click identifiers that the platforms add themselves count. `utm_source` is not used: the
company's links put campaign names there.
"""
from urllib.parse import parse_qs, urlsplit

GOOGLE_KEYS = ('gclid', 'gbraid', 'wbraid')
FACEBOOK_KEYS = ('fbclid',)


def platform_of(location):
    try:
        query = parse_qs(urlsplit(str(location or '')).query, max_num_fields=100)
    except ValueError:
        return ''
    google = any(query.get(k) for k in GOOGLE_KEYS)
    facebook = any(query.get(k) for k in FACEBOOK_KEYS)
    if google == facebook:  # neither, or both (unclear): decided by the person's title
        return ''
    return 'google' if google else 'facebook'
