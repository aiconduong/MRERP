# In bảng so thời gian (trung vị theo người) từ dj.out và node.out của bench/run.sh.
import json,re,statistics
def load(fn):
    for l in open(fn,encoding='utf-8'):
        if l.startswith('@@S3CMP@@'): return json.loads(l[9:])
dj,nd=load('dj.out'),load('node.out'); dj.pop('_meta'); nd.pop('_meta')
rows={}
for k in dj:
    if k not in nd: continue
    p=re.sub(r'[0-9a-f]{8}-[0-9a-f-]{27}','<id>',k.split('|',1)[1])
    rows.setdefault(p,[]).append((dj[k]['ms'],nd[k]['ms'],dj[k]['s'],nd[k]['s']))
print(f"{'API':48} {'Django ms':>9} {'Node ms':>8} {'x':>5}  status")
for p,v in rows.items():
    a=statistics.median(x[0] for x in v); b=statistics.median(x[1] for x in v)
    print(f"{p:48} {a:9.1f} {b:8.1f} {a/b if b else 0:5.1f}  {sorted(set((x[2],x[3]) for x in v))}")
