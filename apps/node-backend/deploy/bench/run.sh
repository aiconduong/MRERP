#!/bin/bash
# Đo hiệu năng ERP: Django (image cũ, CSDL cũ mrerp, chỉ đọc) và Node (container prod đang chạy, CSDL mrerp_node).
# Chạy trên VPS từ thư mục chứa các file này:  bash run.sh
# Không đổi gì trên prod: Django chạy một container tạm (--rm) với PGOPTIONS chỉ đọc; Node chỉ gọi các API GET trong spec.json.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
DJ_IMG=${DJ_IMG:-mrerp-vps:winter-20261204}
NET=${NET:-mrerp-prod_default}
BACKEND=${BACKEND:-mrerp-prod-backend-1}
env_file=$(mktemp); trap 'rm -f "$env_file"' EXIT
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$BACKEND" | grep -E '^(MRERP_|POSTGRES_|DJANGO_|REDIS_)' | grep -v '^POSTGRES_DB=' > "$env_file"
printf 'POSTGRES_DB=mrerp\nPGOPTIONS=-c default_transaction_read_only=on\n' >> "$env_file"
echo "Đo Django ($DJ_IMG, CSDL mrerp)..."
{ printf 'SPEC = '; tr -d '\n' < spec.json; echo; cat django_probe.py; } |
  docker run --rm -i --network "$NET" --volumes-from "$BACKEND:ro" --env-file "$env_file" --entrypoint python "$DJ_IMG" manage.py shell > dj.out 2> dj.err
echo "Đo Node ($BACKEND, CSDL $(docker exec "$BACKEND" printenv POSTGRES_DB))..."
docker cp spec.json "$BACKEND:/tmp/bench-spec.json"
docker cp node_probe.mts "$BACKEND:/tmp/bench-node.mts"
docker exec -w /srv "$BACKEND" node_modules/.bin/tsx /tmp/bench-node.mts > node.out 2> node.err
docker exec "$BACKEND" rm -f /tmp/bench-spec.json /tmp/bench-node.mts
python3 table.py
rm -f dj.out node.out dj.err node.err

# Báo cáo chi phí CRM (report_cpqc từng Team, kỳ CRM_FROM..CRM_TO). Cả hai bên đọc cùng CSDL mrecrm_node để số so được:
# Django CRM chạy container tạm (--rm) bằng image cũ, giao dịch chỉ đọc; Node chạy trong container crm-backend đang chạy.
CRM_IMG=${CRM_IMG:-mrecrm-vps:posfix-20261204}
CRM=${CRM:-mrerp-prod-crm-backend-1}
CRM_FROM=${CRM_FROM:-2026-12-01}; CRM_TO=${CRM_TO:-$(date +%F)}
crm_env=$(mktemp); ctx=$(mktemp); trap 'rm -f "$env_file" "$crm_env" "$ctx"' EXIT
{ grep -v '^POSTGRES_DB=' "$env_file"; echo POSTGRES_DB=mrerp_node; } > "$env_file.2" && mv "$env_file.2" "$env_file"
docker run --rm -i --network "$NET" --volumes-from "$BACKEND:ro" --env-file "$env_file" --entrypoint python "$DJ_IMG" manage.py shell < crm_ctx.py 2>/dev/null | grep "^{" | tail -1 > "$ctx"
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$CRM" | grep -E '^(CRM_|ADS_|WEBCAKE_|FACEBOOK_|DJANGO_|MRERP_CONTEXT_URL|TZ)' | grep -vE '^CRM_(DB_NAME|REPORT_CACHE_ENABLED)=' > "$crm_env"
printf 'CRM_DB_NAME=mrecrm_node\nCRM_REPORT_CACHE_ENABLED=false\nPGOPTIONS=-c default_transaction_read_only=on\n' >> "$crm_env"
echo
echo "Đo Báo cáo chi phí $CRM_FROM..$CRM_TO: Django ($CRM_IMG) và Node ($CRM), cùng CSDL mrecrm_node..."
{ python3 -c 'import json,sys; c=open(sys.argv[1]).read(); print("import json"); print("CTX = json.loads(" + repr(c) + ")"); print("FROM = %r; TO = %r" % (sys.argv[2], sys.argv[3]))' "$ctx" "$CRM_FROM" "$CRM_TO"
  cat crm_django.py; } |
  docker run --rm -i --network mrerp-prod_crm-data --volumes-from "$CRM:ro" --env-file "$crm_env" --entrypoint python "$CRM_IMG" manage.py shell > crm_dj.out 2> crm_dj.err
docker cp "$ctx" "$CRM:/tmp/bench-ctx.json"
docker cp crm_node.mts "$CRM:/tmp/bench-crm.mts"
docker exec -e FROM="$CRM_FROM" -e TO="$CRM_TO" -w /srv "$CRM" node_modules/.bin/tsx /tmp/bench-crm.mts > crm_node.out 2> crm_node.err
docker exec "$CRM" rm -f /tmp/bench-ctx.json /tmp/bench-crm.mts
python3 crm_table.py
[[ -n ${KEEP:-} ]] || rm -f crm_dj.out crm_node.out crm_dj.err crm_node.err
