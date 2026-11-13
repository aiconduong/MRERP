import time
import uuid
from datetime import timedelta
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from .models import IdentitySession, IdentityLink
from .provider import InvalidIdentity, decrypt, encrypt, token_request, introspect


def revoke_user(user_id):
    IdentitySession.objects.filter(user_id=user_id, revoked=False).update(revoked=True, tokens='')


def validate_session(request):
    if not request.user.is_authenticated:
        return
    from people_domain.access import get_actor_employee
    get_actor_employee(request.user)
    try:
        session_id = uuid.UUID(str(request.session.get('identity_session', '')))
    except ValueError:
        raise InvalidIdentity() from None
    with transaction.atomic():
        session = IdentitySession.objects.select_for_update().filter(pk=session_id, user=request.user, revoked=False).first()
        now = timezone.now()
        if not session or now-session.created_at >= timedelta(hours=8) or now-session.last_seen >= timedelta(minutes=30):
            raise InvalidIdentity()
        tokens = decrypt(session.tokens)
        if tokens.get('expires_at', 0) <= time.time()+10:
            refreshed = token_request(grant_type='refresh_token', refresh_token=tokens['refresh_token'])
            tokens.update(refreshed)
            tokens['expires_at'] = time.time() + refreshed['expires_in']
            session.tokens = encrypt(tokens)
        claims = introspect(tokens['access_token'])
        link = IdentityLink.objects.filter(user=request.user).first()
        if not link or claims.get('sub') != link.subject or claims.get('iss') != settings.OIDC_ISSUER or not link.desired_active or link.sync_state != 'ready':
            raise InvalidIdentity()
        session.last_seen = now
        session.save(update_fields=['tokens', 'last_seen'])


class IdentityMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if settings.IDENTITY_MODE == 'oidc' and request.user.is_authenticated and not request.path.startswith(('/api/v1/public/', '/api/v1/auth/oidc/', '/api/v1/auth/logout/')):
            from django.http import JsonResponse
            from rest_framework.exceptions import APIException
            try:
                validate_session(request)
            except APIException as exc:
                return JsonResponse({'detail': str(exc.detail), 'code': exc.default_code}, status=exc.status_code)
        return self.get_response(request)
