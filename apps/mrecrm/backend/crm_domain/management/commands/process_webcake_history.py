import time
from django.core.management.base import BaseCommand
from django.db import close_old_connections
from crm_domain.webcake_history import process_history
from crm_domain.sales_reconciliation import process_reconciliation
from crm_domain.webcake_reconcile import auto_reconcile
from crm_domain.sheet_backfill import auto_backfill, auto_blacklist  # ADR-0119 orders; ADR-0125 Team blacklist tab

class Command(BaseCommand):
    help='Process Webcake history runs; the hourly reconciliation (ADR-0098) runs only with WEBCAKE_AUTO_RECONCILE=1.'
    def add_arguments(self,parser):parser.add_argument('--loop',action='store_true')
    def handle(self,*args,**options):
        while True:
            close_old_connections()
            if not process_history():
                # User 02/12/2026: "Tự đọc đơn" (ADR-0107) removed; the older file-based hourly run stays off by default.
                if not auto_reconcile() and not auto_backfill() and not auto_blacklist():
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
