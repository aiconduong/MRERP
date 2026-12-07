#!/usr/bin/env bash
# So từng đơn tháng 12 đã có trên CSDL Node với CSDL Django (theo organization_id + source_id của Webcake/POS).
# Chỉ SELECT. In số đơn khớp/lệch theo Team, theo loại lệch (Team, người, ngày, trạng thái, tiền); không in tên, SĐT hay mã đơn.
# Dùng: NODE=node-rehearse-crm-db PROD=mrerp-prod-crm-db-1 bash orders-by-key.sh
set -euo pipefail
NODE=${NODE:-node-rehearse-crm-db}; PROD=${PROD:-mrerp-prod-crm-db-1}
NODE_DB=${NODE_DB:-}; PROD_DB=${PROD_DB:-}
psql_in() { # $1 container $2 db (rỗng: POSTGRES_DB)
  local u d; u=$(docker exec "$1" printenv POSTGRES_USER); d=${2:-$(docker exec "$1" printenv POSTGRES_DB)}
  docker exec -i "$1" psql -U "$u" -d "$d" -At -F $'\t' -v ON_ERROR_STOP=1
}
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
Q="BEGIN READ ONLY;
-- Người = người của binding; binding theo mã (code:X, ADR-0122/0128) được quy về người đang giữ mã X trong bảng mã Ads,
-- như báo cáo vẫn làm. Đơn 01–03/12 trên prod nằm ở binding mã vì ERP chưa gửi mã Ads lúc nhận đơn.
SELECT s.organization_id, s.source_id, b.team_uuid,
       coalesce(CASE WHEN b.attribution_key LIKE 'code:%' THEN a.employee_uuid::text END, b.employee_uuid::text, ''), o.date, o.state, o.amount
  FROM crm_domain_webcakereportorder o JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id
  JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
  LEFT JOIN crm_domain_adscodealias a ON a.team_uuid = b.team_uuid AND a.code = substr(b.attribution_key, 6)
 WHERE o.date >= '2026-12-01';
COMMIT;"
psql_in "$NODE" "$NODE_DB" <<<"$Q" | grep -v -E '^(BEGIN|COMMIT)$' > "$TMP/node.tsv"
psql_in "$PROD" "$PROD_DB" <<<"$Q" | grep -v -E '^(BEGIN|COMMIT)$' > "$TMP/prod.tsv"
python3 - "$TMP/node.tsv" "$TMP/prod.tsv" <<'PY'
import sys
from collections import Counter
from decimal import Decimal
def load(p):
    d = {}
    for line in open(p, encoding='utf-8'):
        org, src, team, emp, day, state, amount = line.rstrip('\n').split('\t')
        d[(org, src)] = (team, emp, day, state, Decimal(amount))
    return d
node, prod = load(sys.argv[1]), load(sys.argv[2])
kinds, by_team, ok = Counter(), Counter(), 0
for k, n in node.items():
    p = prod.get(k)
    if p is None:
        kinds['chỉ có ở Node'] += 1; by_team[n[0][:8]] += 1; continue
    diff = [name for name, a, b in zip(('team', 'người', 'ngày', 'trạng thái', 'tiền'), n, p) if a != b]
    if diff:
        kinds['lệch ' + '+'.join(diff)] += 1; by_team[n[0][:8]] += 1
    else:
        ok += 1
print(f'Node có {len(node)} đơn, prod có {len(prod)} đơn. Khớp hoàn toàn: {ok} ({ok * 100 / max(len(node), 1):.1f}% số đơn Node).')
for k, v in kinds.most_common(): print(f'  {k}: {v}')
for k, v in by_team.most_common(): print(f'  Team {k}: {v} đơn lệch')
pairs = Counter((n[1][:8], prod[k][1][:8]) for k, n in node.items() if k in prod and n[1] != prod[k][1])
for (a, b), v in pairs.most_common(8): print(f"  người Node {a or "(trống)"} vs prod {b or "(trống)"}: {v}")
PY
