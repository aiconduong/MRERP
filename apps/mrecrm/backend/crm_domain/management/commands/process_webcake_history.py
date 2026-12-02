import time
from django.core.management.base import BaseCommand
from django.db import close_old_connections
from crm_domain.webcake_history import process_history
from crm_domain.sales_reconciliation import process_reconciliation
from crm_domain.webcake_reconcile import auto_reconcile
from crm_domain.webcake_sweep import auto_sweep
from crm_domain.sheet_backfill import auto_backfill  # ADR-0119: company Sheet fills what Webcake did not send

class Command(BaseCommand):
    help='Process Webcake history runs; the hourly reconciliation (ADR-0098) runs only with WEBCAKE_AUTO_RECONCILE=1.'
    def add_arguments(self,parser):parser.add_argument('--loop',action='store_true')
    def handle(self,*args,**options):
        while True:
            close_old_connections()
            if not process_history():
                # ADR-0107: Teams with "Tự đọc đơn" on; then the older file-based hourly run.
                if not auto_sweep() and not auto_reconcile() and not auto_backfill():
                    try:
                        from crm_domain.pos_sync import auto_pos
                        auto_pos()  # ADR-0111: LadiPage orders read from Pancake POS
                    except Exception as exc:  # noqa: BLE001 - POS never stops Webcake order processing
                        self.stderr.write(f'auto_pos: {type(exc).__name__}')
                    process_reconciliation()
                    from crm_domain.product_auto import auto_products
                    try:
                        auto_products()  # ADR-0108: a new Team's first product list
                    except Exception as exc:  # noqa: BLE001 - never stop order processing for the catalog
                        self.stderr.write(f'auto_products: {type(exc).__name__}')
            if not options['loop']:return
            time.sleep(1)
