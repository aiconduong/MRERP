# So 2 file TSV (kind, key, date, sub, count, sum) của prod và nháp; in tổng theo loại và các dòng lệch.
import sys
from collections import defaultdict
from decimal import Decimal


def load(path):
    rows = {}
    for line in open(path, encoding='utf-8'):
        parts = line.rstrip('\n').split('\t')
        if len(parts) != 6:
            continue
        kind, key, day, sub, n, s = parts
        rows[(kind, key, day, sub)] = (int(n), Decimal(s))
    return rows


prod, node = load(sys.argv[1]), load(sys.argv[2])
tot = defaultdict(lambda: [0, Decimal(0), 0, Decimal(0)])
diffs = defaultdict(list)
for k in sorted(set(prod) | set(node)):
    a, b = prod.get(k, (0, Decimal(0))), node.get(k, (0, Decimal(0)))
    t = tot[(k[0], k[3] if k[0] in ('orders', 'adcost', 'source') else '')]
    t[0] += a[0]; t[1] += a[1]; t[2] += b[0]; t[3] += b[1]
    if a != b:
        diffs[k[0]].append((k, a, b))
print('loại\tnhóm\tprod số\tprod tiền\tnode số\tnode tiền')
for (kind, sub), (pn, ps, nn, ns) in sorted(tot.items()):
    print(f'{kind}\t{sub}\t{pn}\t{ps}\t{nn}\t{ns}')
for kind, items in diffs.items():
    print(f'\n== {kind}: {len(items)} dòng lệch (10 đầu)')
    for k, a, b in items[:10]:
        print(f'  {k[1][:8]} {k[2]} {k[3]}: prod {a[0]}/{a[1]}  node {b[0]}/{b[1]}')
