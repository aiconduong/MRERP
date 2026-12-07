# Dùng bởi rehearse.sh STAGE=compare (chạy trên VPS bằng python3).
# So GET chưa đăng nhập giữa Django prod và Node nháp. Chỉ in mã trạng thái, tên khóa JSON, code/detail lỗi; không in dữ liệu.
import json, re, subprocess, sys, urllib.request, urllib.error
def ip(c):
    return subprocess.check_output(['docker','inspect',c,'--format','{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}']).decode().split()[0]
def paths(f):
    out, stack = [], []
    for line in open(f, encoding='utf-8'):
        m = re.match(r'^([│ ]*)[├└]── (\S+) \(', line)
        if not m: continue
        depth = len(m.group(1)) // 4
        stack = stack[:depth] + [m.group(2)]
        out.append(''.join(stack))
    return [p for p in out if ':' not in p and '*' not in p]
def get(host, p):
    req = urllib.request.Request(f'http://{host}:8000{p}', headers={'Host': 'localhost', 'Accept': 'application/json'})
    try:
        r = urllib.request.urlopen(req, timeout=20); s, b = r.status, r.read()
    except urllib.error.HTTPError as e: s, b = e.code, e.read()
    except Exception as e: return ('ERR', type(e).__name__)
    try:
        j = json.loads(b)
        if isinstance(j, dict): return (s, sorted(j.keys()) if s < 400 else [j.get('code'), j.get('detail')])
        return (s, type(j).__name__)
    except Exception: return (s, 'nonjson')
for product, prod, node in [('erp','mrerp-prod-backend-1','node-rehearse-erp'), ('crm','mrerp-prod-crm-backend-1','node-rehearse-crm')]:
    ps = paths(f'/tmp/routes-{product}.txt'); a, b = ip(prod), ip(node); same = diff = 0
    for p in ps:
        x, y = get(a, p), get(b, p)
        if x == y: same += 1
        else:
            diff += 1; print(f'  KHÁC {product} {p}\n     django={x}\n     node  ={y}')
    print(f'{product}: {len(ps)} đường dẫn, giống {same}, khác {diff}')
