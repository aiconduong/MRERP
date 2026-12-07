# In bảng so Báo cáo chi phí (report_cpqc theo Team) từ crm_dj.out và crm_node.out (bench/run.sh).
import json


def load(path):
    for line in open(path, encoding='utf-8'):
        if line.startswith('@@S3CMP@@'):
            return json.loads(line[len('@@S3CMP@@'):])
    return {}


dj, nd = load('crm_dj.out'), load('crm_node.out')
print(f"{'Team':<24}{'Django ms':>11}{'Node ms':>10}{'x':>6}")
tot_d = tot_n = 0.0
for team in dj:
    a, b = dj[team], nd.get(team, {})
    if 'ms' not in a or 'ms' not in b:
        print(f"{team:<24}{str(a.get('err', '')):>11}{str(b.get('err', '')):>10}")
        continue
    tot_d += a['ms']; tot_n += b['ms']
    print(f"{team:<24}{a['ms']:>11.1f}{b['ms']:>10.1f}{a['ms'] / b['ms']:>6.1f}")
if tot_n:
    print(f"{'Tổng mọi Team':<24}{tot_d:>11.1f}{tot_n:>10.1f}{tot_d / tot_n:>6.1f}")
