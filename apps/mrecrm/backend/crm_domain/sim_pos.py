"""ADR-0111 load simulation (not collected: no test_ prefix). Run on purpose:

    CRM_DB_ENGINE=sqlite python manage.py test crm_domain.sim_pos.PosLoadSimulation.test_three_thousand_orders

3.000 POS orders in one day across 2 shops of one Team (synthetic data): 2.400 LadiPage orders, 300 Webcake
orders that must be left out, 300 repeats of a customer in the other shop. Read twice (a re-read must add
nothing), then processed by the normal receiving rules.
"""
import time

from django.utils import timezone

from . import test_pos
from .models import WebcakeReportOrder, WebcakeWebhookInbox

N_LADI, N_WEBCAKE, N_REPEAT = 2400, 300, 300


class PosLoadSimulation(test_pos.PosFlowTests):
    def test_three_thousand_orders(self):
        self.connect(shops=('1021', '2077'))
        webcake_note = 'radio_input_3: LINHTX,\nlink: https://www.hdglab1134.online/banhvaanh?fbclid=x'
        self.orders['1021'] = [test_pos.pos_order(i, phone=f'0917{i:07d}', minutes=1 + i % 600) for i in range(1, N_LADI + 1)]
        self.orders['1021'] += [test_pos.pos_order(100000 + i, note=webcake_note, phone=f'0918{i:07d}') for i in range(N_WEBCAKE)]
        self.orders['2077'] = [test_pos.pos_order(200000 + i, phone=f'0917{i:07d}', minutes=1 + i % 600) for i in range(1, N_REPEAT + 1)]
        started = time.monotonic(); self.tick(); read = time.monotonic() - started
        rows_after_first = WebcakeWebhookInbox.objects.count()
        self.tick()  # same window again
        self.assertEqual(WebcakeWebhookInbox.objects.count(), rows_after_first)
        started = time.monotonic()
        from .webcake_webhook import process_pending
        from unittest.mock import patch
        with patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
            for _ in range(400):
                if not WebcakeWebhookInbox.objects.filter(state='pending', next_attempt_at__lte=timezone.now()).exists():
                    break
                process_pending(self.c)
        processed = time.monotonic() - started
        accepted = WebcakeReportOrder.objects.filter(state='accepted').count()
        repeats = WebcakeWebhookInbox.objects.filter(reason='duplicate_auto_excluded').count()
        print(f'\nĐọc 2 shop ({N_LADI + N_WEBCAKE + N_REPEAT} đơn POS): {read:.1f} s · ghi {rows_after_first} đơn vào hàng chờ'
              f'\nXử lý hàng chờ: {processed:.1f} s · ghi nhận {accepted} · trùng loại {repeats} · đơn Webcake bỏ qua {N_WEBCAKE}')
        self.assertEqual(rows_after_first, N_LADI + N_REPEAT)
        self.assertEqual(accepted, N_LADI)
        self.assertEqual(repeats, N_REPEAT)
