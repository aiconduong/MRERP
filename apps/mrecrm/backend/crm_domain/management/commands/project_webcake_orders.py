"""Attach pre-policy accepted receipts to Orders without reevaluating their money."""
from django.core.management.base import BaseCommand
from django.db import transaction
from crm_domain.webcake_test import config
from crm_domain.webcake_webhook import page_configs
from crm_domain.webcake_sync import authorize
from crm_domain.webcake_review import identity, project
from crm_domain.webcake_blacklist import lock
from crm_domain.models import WebcakeReportOrder, WebcakeWebhookInbox


class Command(BaseCommand):
    def handle(self,*args,**options):
        count=0
        for c in page_configs(config()):
            ctx=authorize(c)
            rows=WebcakeReportOrder.objects.filter(binding__organization_id=c['organization_id'],binding__page_id=c['report_binding']['page_id'],state='accepted')
            for pk in rows.values_list('pk',flat=True):
                with transaction.atomic():
                    lock('projection:'+str(pk))
                    r=WebcakeReportOrder.objects.select_for_update().get(pk=pk)
                    d=r.source.details
                    inbox=WebcakeWebhookInbox.objects.filter(organization_id=c['organization_id'],page_id=c['report_binding']['page_id'],display_id=r.source.display_id).first()
                    if inbox:
                        ident=identity(c,inbox.payload)
                        for k,v in ident.items():setattr(inbox,k,v)
                        inbox.team_uuid=r.binding.team_uuid;inbox.employee_uuid=r.binding.employee_uuid
                        # No reevaluation or state/price change of pre-policy decisions.
                        inbox.save()
                    if not d.get('location'):
                        d['location']=c['location'];r.source.details=d;r.source.save(update_fields=['details'])
                    if not r.order_id:
                        project(r,ctx,c.get('product',''),c['location']);count+=1
        self.stdout.write(f'Projected {count} accepted orders; no revenue change.')
