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
