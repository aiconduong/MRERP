from celery import shared_task
from .models import IdentityLink, AccountOperation


@shared_task(name='identity_domain.retry_locks')
def retry_locks():
    from .accounts import operate
    from rest_framework.exceptions import APIException
    count=0
    for link in IdentityLink.objects.filter(sync_state__in=['pending','retry_required'], desired_active=False).select_related('user')[:50]:
        employee=link.user.employee_profile
        op=AccountOperation.objects.filter(employee=employee).order_by('-sequence','-created_at','-id').first()
        if not op or op.action!='lock':
            continue
        try:
            operate(actor=op.actor, employee=employee, action='lock', expected_operation=op.pk)
            count+=1
        except APIException:
            pass
    return count
