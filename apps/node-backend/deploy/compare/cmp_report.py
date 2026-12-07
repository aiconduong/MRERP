# So báo cáo report_cpqc Django vs Node theo Team: tổng và số khóa lệch (không in tên).
import json, sys
a = json.load(open(sys.argv[1])); b = json.load(open(sys.argv[2]))
def diff(x, y, path, out, limit=12):
    if len(out) >= limit: return
    if isinstance(x, dict) and isinstance(y, dict):
        for k in sorted(set(x) | set(y)):
            if k not in x or k not in y: out.append(f'{path}.{k} chỉ có ở {"django" if k in x else "node"}')
            else: diff(x[k], y[k], f'{path}.{k}', out, limit)
    elif isinstance(x, list) and isinstance(y, list):
        if len(x) != len(y): out.append(f'{path} độ dài {len(x)} vs {len(y)}')
        for i, (p, q) in enumerate(zip(x, y)): diff(p, q, f'{path}[{i}]', out, limit)
    elif x != y and not (isinstance(x, (int, float)) and isinstance(y, (int, float)) and abs(x - y) < 1e-6):
        out.append(f'{path}: {str(x)[:40]} vs {str(y)[:40]}')
for t in a:
    x, y = a[t], b.get(t, {})
    if 'error' in x or 'error' in y: print(t[:8], 'LỖI', x.get('error'), '|', y.get('error'), y.get('detail')); continue
    print(t[:8], 'totals django', json.dumps(x.get('totals'), sort_keys=True)[:220])
    print('         totals node  ', json.dumps(y.get('totals'), sort_keys=True)[:220])
    out = []; diff(x, y, '', out)
    print('         lệch:', len(out)); [print('          ', o) for o in out[:12]]
