import time
from django.core.management.base import BaseCommand
from django.db import close_old_connections
from crm_domain.webcake_history import process_history
from crm_domain.sales_reconciliation import process_reconciliation

class Command(BaseCommand):
    help='Process explicitly requested Webcake history runs; no scheduled source polling.'
    def add_arguments(self,parser):parser.add_argument('--loop',action='store_true')
    def handle(self,*args,**options):
        while True:
            close_old_connections()
            if not process_history():
                process_reconciliation()
            if not options['loop']:return
            time.sleep(1)
