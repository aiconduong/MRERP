"""Simulation (user 27/11/2026): every role that can create an official request × every request kind → which route it
takes, using the real routing code (services._skip_reason, access.step_actor_ids). Not a regular test; run on purpose:

    PYTHONIOENCODING=utf-8 MRERP_DB_ENGINE=sqlite python manage.py test approval_domain.sim_request_flows -v 0

Two set-ups: A) every position filled; B) as on the user's screen: no Trưởng bộ phận mua, no Kế toán thanh toán, no item
group. In B a step nobody holds is marked "→ CHỌN": the proposal is that the creator picks the person who handles it.
"""
import sys
from collections import Counter, OrderedDict
from datetime import timedelta

from django.utils import timezone

from people_domain.models import Employee

from . import access, services
from .models import FLOWS, ApprovalPosition, OfficialRequest, PurchaseCategory
from .tests import Base

R = OfficialRequest
KINDS = OrderedDict([('purchase', 'Duyệt chủ trương'), ('payment', 'Đề nghị thanh toán'), ('signature', 'Trình ký'), ('other', 'Khác')])
SHORT = {'leader': 'Leader', 'buyer': 'Mua', 'leader_quote': 'LeaderXN', 'purchase_head': 'TBP mua', 'ceo': 'CEO',
         'receive': 'KT nhận', 'payment_acc': 'KTTT', 'general_acc': 'KTTH', 'chief': 'KTT', 'assistant': 'Trợ lý',
         'cashier': 'Thủ quỹ', 'lock': 'KTT khoá', 'treasurer': 'Thủ quỹ'}


class RequestFlowSimulation(Base):
    def setUp(self):
        super().setUp()
        make = lambda username, code, job='': self._make(username, code, job)
        self.ktth = make('ktth', 'KTTH01', 'Kế toán')
        self.tbm = make('tbm', 'TBM01')
        self.mua = make('mua', 'MUA01')
        ApprovalPosition.objects.create(position='general_accountant', employee=self.ktth)
        ApprovalPosition.objects.create(position='purchase_head', employee=self.tbm)
        self.category = PurchaseCategory.objects.create(name='Vật tư', buyer=self.mua)
        self.roles = OrderedDict([
            ('CEO', self.e('ceo')), ('Admin', self.e('admin')), ('Trợ lý', self.e('kt')), ('Kế toán trưởng', self.e('ktt')),
            ('KT thanh toán', self.e('tl')), ('KT tổng hợp', self.ktth), ('Thủ quỹ', self.e('tq')), ('Trưởng BP mua', self.tbm),
            ('Người mua nhóm hàng', self.mua), ('Leader', self.e('leader')), ('Nhân viên (có Leader)', self.e('staff')),
            ('Nhân viên (Team chưa có Leader)', self.e('other')), ('Không thuộc Team', self.e('hr'))])

    def _make(self, username, code, job):
        from django.contrib.auth import get_user_model
        user = get_user_model().objects.create_user(username=username, password='x')
        return Employee.objects.create(identity_user=user, employee_code=code, display_name=code, employment_status='official', job_title=job)

    def e(self, name):
        return self.u(name).employee_profile

    def route(self, requester, kind, category):
        req = R(kind=kind, requester=requester, requester_team=requester.team, category=category if kind == 'purchase' else None,
                current_step=0, round=1, due_date=timezone.localdate() + timedelta(days=2))
        steps, signature = [], []
        for step in range(req.last_step + 1):
            key = req.key_at(step)
            reason = services._skip_reason(req, step)
            if reason:
                signature.append(f'({SHORT[key]})')
                continue
            actors = access.step_actor_ids(req, step)
            if actors:
                signature.append(SHORT[key])
            else:
                signature.append(f'{SHORT[key]}→CHỌN')
                steps.append(services.MISSING.get(key, 'Thiếu người duyệt.'))
        return ' › '.join(signature), steps

    def run_setup(self, out, title, category):
        out.append(f'\n=== {title} ===')
        routes, rows = Counter(), []
        for role, person in self.roles.items():
            for kind, label in KINDS.items():
                sig, missing = self.route(person, kind, category)
                routes[(kind, sig)] += 1
                rows.append((role, label, sig, missing))
        for kind, label in KINDS.items():
            out.append(f'\n— {label}: {len({s for k, s in routes if k == kind})} luồng khác nhau (trong ngoặc = tự bỏ qua; →CHỌN = chưa có người)')
            for (k, sig), count in sorted(routes.items(), key=lambda r: -r[1]):
                if k == kind:
                    who = [r for r, l, s, _ in rows if l == label and s == sig]
                    out.append(f'  [{count:>2} vai trò] {sig}')
                    out.append(f'             ← {", ".join(who)}')
        total = len(routes)
        blocked = sum(1 for _, _, s, m in rows if m)
        out.append(f'\nTỔNG: {total} luồng khác nhau cho {len(self.roles)} vai trò × {len(KINDS)} loại = {len(rows)} trường hợp; '
                   f'{blocked} trường hợp hôm nay bị chặn vì thiếu người.')
        return total

    def create_all(self):
        """Set-up B, sent for real through the API: each creator picks a person for every empty step."""
        import json
        from .services import missing_steps
        from .tests import BASE, png
        made, refused, picked = 0, [], 0
        for role, person in self.roles.items():
            for kind in ('purchase', 'signature', 'other'):
                probe = R(kind=kind, requester=person, requester_team=person.team, current_step=0, round=1)
                needed = [m['key'] for m in missing_steps(probe)]
                helper = next(e for e in self.roles.values() if e.pk != person.pk and e.identity_user.is_active)
                picks = {k: str(helper.pk) for k in needed}
                picked += len(picks)
                self.client.force_authenticate(person.identity_user)
                data = {'kind': kind, 'due_date': (timezone.localdate() + timedelta(days=2)).isoformat(), 'level': 'low',
                        'content': 'Mô phỏng', **({'stand_in': str(helper.pk)} if picks else {})}
                if kind != 'purchase':
                    data['files'] = [png()]
                r = self.client.post(f'{BASE}/requests/', data, format='multipart')
                if r.status_code == 201:
                    made += 1
                else:
                    refused.append(f'{role}/{kind}: {r.status_code} {r.data}')
        nl = chr(10)
        return (f'{nl}GỬI THẬT (cấu hình B, có ô chọn người): {made}/{len(self.roles) * 3} yêu cầu Duyệt chủ trương/Trình ký/Khác '
                f'gửi được, {picked} bước do 1 người được chọn xử lý thay.' + ((nl + '  Lỗi: ' + (nl + '  ').join(refused)) if refused else ''))

    def test_simulation(self):
        out = ['Luồng gốc trong Cài đặt:']
        for flow, steps in FLOWS.items():
            out.append(f"  {dict(legacy='Trình ký / Khác', purchase='Duyệt chủ trương', payment='Đề nghị thanh toán')[flow]}: "
                       + ' › '.join(SHORT[k] for k, _ in steps))
        a = self.run_setup(out, 'A. Đủ người ở mọi vị trí', self.category)
        ApprovalPosition.objects.filter(position__in=['purchase_head', 'payment_accountant']).delete()
        PurchaseCategory.objects.all().delete()
        b = self.run_setup(out, 'B. Như màn hình: chưa có Trưởng BP mua, Kế toán thanh toán, nhóm hàng', None)
        out.append(self.create_all())
        text = '\n'.join(out) + '\n'
        try:
            sys.stdout.write(text)
        except UnicodeEncodeError:
            sys.stdout.buffer.write(text.encode('utf-8'))
        sys.stdout.flush()
        self.assertGreater(a, 0)
        self.assertGreater(b, 0)
