"""ADR-0115: CRM only reads its sources (Webcake, Pancake POS, Facebook, Google). It never writes back.

Every call CRM makes to a source host goes through `build_opener` from this module (same signature as
urllib's). Anything but GET to a source host is refused before it leaves the machine. A host that is not a
known source (CRM's own internal readers) is not this module's concern.
"""
from urllib.parse import urlsplit
from urllib.request import build_opener as _build_opener

SOURCE_HOSTS = {
    'api.webcake.io', 'webcake.io', 'www.webcake.io',
    'pos.pages.fm', 'pages.fm',
    'graph.facebook.com', 'facebook.com', 'www.facebook.com',
    'googleads.googleapis.com', 'sheets.googleapis.com', 'docs.google.com',
    'api.ladipage.com', 'ladipage.com',
}


class SourceWriteBlocked(PermissionError):
    pass


def is_source(url):
    host = (urlsplit(url).hostname or '').lower()
    return host in SOURCE_HOSTS or any(host.endswith('.' + h) for h in SOURCE_HOSTS)


def check(request):
    """Refuse anything but a read to a source host."""
    url = request.full_url
    if is_source(url) and (request.get_method() != 'GET' or request.data is not None):
        raise SourceWriteBlocked('source_write_blocked')  # never the URL: it may carry a key
    return request


class _ReadOnlyOpener:
    def __init__(self, opener):
        self._opener = opener

    def open(self, request, *args, **kwargs):
        if isinstance(request, str):
            from urllib.request import Request
            request = Request(request)
        check(request)
        return self._opener.open(request, *args, **kwargs)

    def __getattr__(self, name):
        return getattr(self._opener, name)


def build_opener(*handlers):
    return _ReadOnlyOpener(_build_opener(*handlers))
