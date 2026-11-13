"""Local multi-account webhook credentials, restricted to explicit page bindings."""
import hmac

from rest_framework.exceptions import AuthenticationFailed


def authenticated_config(config, authorization):
    from .webcake_page_access import configured
    if configured() and (config.get('dynamic_webhook_connections') is not True
                         or config.get('report_webhook', {}).get('enabled') is not True):
        raise AuthenticationFailed('Cấu hình page chưa sẵn sàng.', code='page_access_unavailable')
    if config.get('dynamic_webhook_connections') is True:
        from .webcake_dynamic import authenticate
        return authenticate(config, authorization)
    from .webcake_webhook import page_configs

    def denied():
        raise AuthenticationFailed('Không xác thực được kết nối.')

    connections = config.get('webhook_connections')
    if connections is None:
        if not hmac.compare_digest(authorization.encode(), ('Bearer ' + config['token']).encode()):
            denied()
        return config

    # Opt-in mode replaces the legacy credential; it must not remain a bypass.
    if not isinstance(connections, list) or not connections:
        denied()
    pages = page_configs(config)
    by_id = {p['report_binding']['page_id']: p for p in pages}
    if len(by_id) != len(pages):
        denied()
    used_ids, used_tokens, used_pages = set(), set(), set()
    selected = None
    for connection in connections:
        if not isinstance(connection, dict):
            denied()
        key, token, allowed = (connection.get(k) for k in ('id', 'token', 'page_ids'))
        if (not isinstance(key, str) or not key or key in used_ids
                or not isinstance(token, str) or len(token) < 40 or token in used_tokens
                or not isinstance(allowed, list) or not allowed
                or any(not isinstance(p, str) or p not in by_id for p in allowed)
                or len(set(allowed)) != len(allowed) or used_pages.intersection(allowed)):
            denied()
        used_ids.add(key); used_tokens.add(token); used_pages.update(allowed)
        matches = hmac.compare_digest(authorization.encode(), ('Bearer ' + token).encode())
        if matches and connection.get('enabled') is True:
            selected = connection
    if selected is None:
        denied()
    allowed_pages = [by_id[p] for p in selected['page_ids']]
    if any(not p.get('enabled') for p in allowed_pages):
        denied()
    root = {**allowed_pages[0], 'additional_pages': allowed_pages[1:]}
    return {**config, 'report_webhook': root}
