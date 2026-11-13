import uuid
from django.conf import settings
from django.db import models


class IdentityLink(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    issuer = models.URLField(max_length=500)
    subject = models.CharField(max_length=255)
    sync_state = models.CharField(max_length=24, default='ready')
    desired_active = models.BooleanField(default=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['issuer', 'subject'], name='identity_unique_subject')]


class IdentitySession(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    sid = models.CharField(max_length=255)
    tokens = models.TextField()  # Authenticated encryption; never serialized to browser/audit.
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen = models.DateTimeField(auto_now_add=True)
    revoked = models.BooleanField(default=False)


class AccountOperation(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    employee = models.ForeignKey('people_domain.Employee', on_delete=models.PROTECT)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    action = models.CharField(max_length=32)
    sequence = models.PositiveBigIntegerField(default=0)
    status = models.CharField(max_length=24, default='pending')
    error = models.CharField(max_length=100, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class LogoutReceipt(models.Model):
    jti = models.CharField(max_length=255, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
