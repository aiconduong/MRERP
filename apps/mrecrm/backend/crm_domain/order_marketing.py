from urllib.parse import parse_qs, urlsplit, urlunsplit


def marketing_summary(row):
    """Public landing address and explicit campaign only; never expose raw UTM/PII."""
    try:
        url = urlsplit(row.get('landing_url') or '')
        if url.scheme not in {'https', 'http'} or not url.hostname or url.username or url.password:
            return {'campaign_name': None, 'landing_url': None}
        query = parse_qs(url.query, max_num_fields=100)
        names = {name.strip() for name in query.get('utm_campaign', []) if name.strip()}
        return {
            'campaign_name': next(iter(names)) if len(names) == 1 else None,
            'landing_url': urlunsplit((url.scheme, url.netloc, url.path, '', '')),
        }
    except (ValueError, TypeError):
        return {'campaign_name': None, 'landing_url': None}
