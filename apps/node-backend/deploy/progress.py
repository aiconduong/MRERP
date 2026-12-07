# check.sh: so số CSDL mới (Node) với snapshot của CSDL cũ; in phần trăm đã tải lại theo loại, rồi các khóa lệch nhiều.
# python3 progress.py old.tsv new.tsv  (TSV 6 cột: loại, khóa, ngày, nhóm, số dòng, tổng)
import sys
from collections import defaultdict
from decimal import Decimal

NAMES = {'orders': 'Đơn (theo state)', 'fb': 'CPQC Facebook', 'gg': 'CPQC Google (micros)', 'adcost': 'Chi phí nhập tay',
         'source': 'Đơn nguồn (theo nền tảng)', 'adsalias': 'Mã Ads CRM', 'staff': 'Nhân sự (cột tổng = có mã Ads)'}


def load(path):
    rows = {}
    for line in open(path, encoding='utf-8'):
        parts = line.rstrip('\n').split('\t')
        if len(parts) == 6:
            kind, key, day, sub, n, s = parts
            rows[(kind, key, day, sub)] = (int(n), Decimal(s))
    return rows


def pct(new, old):
    return '—' if not old else f'{new * 100 / old:.1f}%'


old, new = load(sys.argv[1]), load(sys.argv[2])
tot = defaultdict(lambda: [0, Decimal(0), 0, Decimal(0)])
per_key = defaultdict(lambda: [0, 0])
for k in set(old) | set(new):
    a, b = old.get(k, (0, Decimal(0))), new.get(k, (0, Decimal(0)))
    sub = k[3] if k[0] in ('orders', 'adcost', 'source', 'staff') else ''
    t = tot[(k[0], sub)]
    t[0] += a[0]; t[1] += a[1]; t[2] += b[0]; t[3] += b[1]
    if k[0] in ('orders', 'fb', 'gg'):
        pk = per_key[(k[0], k[1])]
        pk[0] += a[0]; pk[1] += b[0]

print(f'{"loại":<32}{"nhóm":<16}{"cũ số":>9}{"mới số":>9}{"%số":>8}{"%tổng":>8}')
for (kind, sub), (on, os_, nn, ns) in sorted(tot.items()):
    print(f'{NAMES.get(kind, kind):<32}{sub[:15]:<16}{on:>9}{nn:>9}{pct(nn, on):>8}{pct(ns, os_):>8}')

print('\nTeam/tài khoản lệch số dòng nhiều nhất (đơn, fb, gg):')
worst = sorted(((abs(o - n), kind, key, o, n) for (kind, key), (o, n) in per_key.items() if o != n), reverse=True)[:10]
for _, kind, key, o, n in worst:
    print(f'  {kind:<7}{key[:8]}  cũ {o}  mới {n}')
if not worst:
    print('  không có')
