#!/usr/bin/env bash
# Chạy thử bản Node trên VPS với CSDL NHÁP (ADR-0143). Không đụng container, volume hay mạng của prod.
# Với prod chỉ có một thao tác: pg_dump (đọc) qua tools/fresh-start/copy.sh.
# Mọi thứ tạo ra mang tên/nhãn "node-rehearse"; STAGE=down xóa sạch chúng.
#
# Chạy từ thư mục chứa mã nguồn apps/node-backend đã chép lên VPS:
#   STAGE=db    ./deploy/rehearse.sh   # dựng 2 CSDL nháp từ schema, chép nhân sự/Team/cấu hình CRM từ prod
#   STAGE=image TAG=rehearse-20261207 ./deploy/rehearse.sh   # build image Node
#   STAGE=api   TAG=rehearse-20261207 ./deploy/rehearse.sh   # bật erp-api + crm-api trên CSDL nháp, kiểm sức khỏe
#   STAGE=compare ./deploy/rehearse.sh # so GET chưa đăng nhập: Django prod vs Node nháp (mã, tên khóa, code lỗi)
#   WITH_PROD_KEYS=1 STAGE=api TAG=... ./deploy/rehearse.sh, rồi STAGE=workers TAG=... ./deploy/rehearse.sh
#                                      # tải lại CRM tháng 12 trên nháp bằng nguồn thật, chỉ đọc (cần duyệt riêng)
#   STAGE=down  ./deploy/rehearse.sh   # xóa container, mạng, volume nháp
# STAGE=workers gọi Facebook/Google (qua bộ đọc prod), POS, Webcake, Sheet thật, chỉ đọc: cần người dùng duyệt riêng.
set -euo pipefail
cd "$(dirname "$0")/.."
STAGE=${STAGE:?Set STAGE=db|image|api|workers|compare|down}
NET=node-rehearse
LABEL=(--label mrerp.rehearse=node)
ERP_DB=node-rehearse-erp-db
CRM_DB=node-rehearse-crm-db
REDIS=node-rehearse-redis
SRC_ERP=${SRC_ERP:-mrerp-prod-db-1:mrerp:mrerp}
SRC_CRM=${SRC_CRM:-mrerp-prod-crm-db-1:mrecrm:mrecrm}

case "$SRC_ERP$SRC_CRM" in *rehearse*) echo "Nguồn không được là CSDL nháp"; exit 1;; esac

wait_pg() { for _ in $(seq 60); do docker exec "$1" pg_isready -q -U "$2" -d "$3" && return 0; sleep 1; done; echo "$1 không sẵn sàng"; exit 1; }

secret() { head -c 48 /dev/urandom | base64 | tr -d '/+=\n' | head -c 60; }

case $STAGE in
db)
  docker network inspect "$NET" >/dev/null 2>&1 || docker network create --internal "${LABEL[@]}" "$NET" >/dev/null
  for spec in "$ERP_DB:mrerp" "$CRM_DB:mrecrm"; do
    name=${spec%%:*}; db=${spec##*:}
    docker inspect "$name" >/dev/null 2>&1 && { echo "$name đã có; chạy STAGE=down trước"; exit 1; }
    # Mật khẩu ngẫu nhiên, chỉ nằm trong container nháp; psql trong container dùng socket nội bộ.
    docker run -d --name "$name" "${LABEL[@]}" --network "$NET" --memory 512m --cpus 0.5 \
      -e POSTGRES_DB="$db" -e POSTGRES_USER="$db" -e POSTGRES_PASSWORD="$(secret)" \
      -v "$name:/var/lib/postgresql/data" postgres:16-alpine >/dev/null
    wait_pg "$name" "$db" "$db"
  done
  docker exec -i "$ERP_DB" psql -q -U mrerp -d mrerp -v ON_ERROR_STOP=1 < schema/erp.sql
  docker exec -i "$CRM_DB" psql -q -U mrecrm -d mrecrm -v ON_ERROR_STOP=1 < schema/crm.sql
  SRC_ERP=$SRC_ERP DST_ERP="$ERP_DB:mrerp:mrerp" SRC_CRM=$SRC_CRM DST_CRM="$CRM_DB:mrecrm:mrecrm" \
    PASSWORD_MODE=${PASSWORD_MODE:-reset} KEEP_PASSWORD=${KEEP_PASSWORD:-} WITH_ERP_SETTINGS=${WITH_ERP_SETTINGS:-1} \
    tools/fresh-start/copy.sh
  echo "== So số dòng nguồn (prod) và nháp"
  for pair in "$SRC_ERP|$ERP_DB:mrerp:mrerp|tools/fresh-start/erp-tables.txt" "$SRC_ERP|$ERP_DB:mrerp:mrerp|tools/fresh-start/erp-settings-tables.txt" "$SRC_CRM|$CRM_DB:mrecrm:mrecrm|tools/fresh-start/crm-tables.txt"; do
    IFS='|' read -r src dst list <<<"$pair"
    IFS=: read -r SC SD SU <<<"$src"; IFS=: read -r DC DD DU <<<"$dst"
    for t in $(grep -v '^\s*#' "$list" | grep -v '^\s*$'); do
      a=$(docker exec "$SC" psql -U "$SU" -d "$SD" -Atc "SELECT count(*) FROM $t")
      b=$(docker exec "$DC" psql -U "$DU" -d "$DD" -Atc "SELECT count(*) FROM $t")
      flag=; [[ $a == "$b" ]] || flag="  <-- lệch"
      printf '%-45s prod=%-7s nháp=%-7s%s\n' "$t" "$a" "$b" "$flag"
    done
  done
  ;;
image)
  TAG=${TAG:?Set TAG}
  docker build -f deploy/Dockerfile -t "mrerp-node:$TAG" .
  # Kiểm mã đọc được với user không phải root như prod.
  docker run --rm --user 1001:1001 --entrypoint sh "mrerp-node:$TAG" -c 'test -r services/erp-api/src/main.ts && test -x node_modules/.bin/tsx && echo "đọc được với 1001"'
  ;;
api)
  TAG=${TAG:?Set TAG}
  docker inspect "$REDIS" >/dev/null 2>&1 || docker run -d --name "$REDIS" "${LABEL[@]}" --network "$NET" --memory 128m redis:7-alpine >/dev/null
  ERP_PW=$(docker exec "$ERP_DB" printenv POSTGRES_PASSWORD); CRM_PW=$(docker exec "$CRM_DB" printenv POSTGRES_PASSWORD)
  docker rm -f node-rehearse-erp node-rehearse-crm >/dev/null 2>&1 || true
  # WITH_PROD_KEYS=1 (cho STAGE=workers): ERP nháp nhận khóa automation và khóa phiên phía server như backend prod,
  # để worker CRM nháp gọi được ERP nháp. Chỉ 2 mount này, read-only.
  erp_keys=()
  if [[ ${WITH_PROD_KEYS:-} == 1 ]]; then
    while IFS='|' read -r type source dest; do
      [[ $type == bind && ( $dest == /run/crm-automation || $dest == /run/crm-session ) ]] && erp_keys+=(-v "$source:$dest:ro")
    done < <(docker inspect --format '{{range .Mounts}}{{.Type}}|{{.Source}}|{{.Destination}}{{println}}{{end}}' "${PROD_PROJECT:-mrerp-prod}-backend-1")
    [[ ${#erp_keys[@]} == 4 ]] || { echo "Không thấy đủ 2 mount khóa của backend prod"; exit 1; }
  fi
  # Team đọc toàn công ty của CRM (Backoffice): lấy đúng giá trị của backend prod (một UUID, không phải bí mật).
  # Thiếu biến này thì crm/context cho HR/Leader chỉ ra nhân sự Team mình (S3 so API có đăng nhập, 07/12).
  company=$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "${PROD_PROJECT:-mrerp-prod}-backend-1"     | sed -n 's/^MRERP_CRM_COMPANY_READ_TEAM_UUIDS=//p')
  [[ -n $company ]] || { echo "backend prod không có MRERP_CRM_COMPANY_READ_TEAM_UUIDS"; exit 1; }
  # Môi trường development: không cần khóa phiên CRM của prod; native identity như prod.
  docker run -d --name node-rehearse-erp "${LABEL[@]}" --network "$NET" --network-alias backend --memory 768m --cpus 1 \
    -e MRERP_ENV=development -e MRERP_IDENTITY_MODE=native -e MRERP_MOCK_IDENTITY=false -e MRERP_DB_ENGINE=postgres -e MRERP_SECRET_KEY="$(secret)" \
    -e MRERP_ALLOWED_HOSTS=localhost,127.0.0.1,backend -e MRERP_REDIS_URL=redis://$REDIS:6379/0 \
    -e POSTGRES_HOST=$ERP_DB -e POSTGRES_DB=mrerp -e POSTGRES_USER=mrerp -e POSTGRES_PASSWORD="$ERP_PW" \
    -e MRERP_CRM_TEAM_READ_ACCESS=true -e MRERP_CRM_COMPANY_READ_TEAM_UUIDS="$company" "${erp_keys[@]}" \
    "mrerp-node:$TAG" node_modules/.bin/tsx services/erp-api/src/main.ts >/dev/null
  docker run -d --name node-rehearse-crm "${LABEL[@]}" --network "$NET" --memory 1536m --cpus 1 \
    -e CRM_ENV=development -e CRM_SECRET_KEY="$(secret)" -e CRM_ALLOWED_HOSTS=localhost,127.0.0.1,crm-backend \
    -e CRM_DB_HOST=$CRM_DB -e CRM_DB_NAME=mrecrm -e CRM_DB_USER=mrecrm -e CRM_DB_PASSWORD="$CRM_PW" \
    -e CRM_REDIS_URL=redis://$REDIS:6379/1 -e MRERP_CONTEXT_URL=http://backend:8000/api/v1/integrations/crm/context/ \
    "mrerp-node:$TAG" node_modules/.bin/tsx services/crm-api/src/main.ts >/dev/null
  probe() { # $1 container, $2 đường dẫn
    for _ in $(seq 40); do
      out=$(docker exec "$1" node -e "fetch('http://127.0.0.1:8000$2').then(async r=>console.log(r.status, (await r.text()).slice(0,200))).catch(e=>console.log('ERR', e.cause?.code||e.message))" 2>&1) || true
      [[ $out == ERR* ]] || { echo "$1 $2 -> $out"; return 0; }
      sleep 2
    done
    echo "$1 $2 -> không trả lời"; docker logs --tail 40 "$1"; return 1
  }
  probe node-rehearse-erp /api/v1/auth/session/
  probe node-rehearse-crm /healthz/
  docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.CPUPerc}}' node-rehearse-erp node-rehearse-crm
  ;;
workers)
  # Tải lại CRM tháng 12 trên CSDL nháp: 5 container Node giống prod (lệnh theo compose.node.yaml).
  # - Env và mount lấy từ chính container prod cùng tên (docker inspect), KHÔNG in ra; mount nào cũng ép read-only.
  # - Bỏ: CSDL/redis/report-cache/ERP của prod (trỏ sang nháp), volume media của prod, chứng chỉ cấu hình bộ đọc
  #   Facebook (facebook-config-tls: đường duy nhất đổi token trên bộ đọc prod).
  # - webcake-webhook-worker chỉ xử lý hộp đến trong CSDL nháp (không cổng HTTP, không nhận webhook thật, không gắn
  #   volume buffer của prod); prefetch_ads đọc Facebook qua bộ đọc prod. Không chạy bộ đọc thứ hai: dùng bộ đọc prod
  #   qua mạng reader-private (chỉ đọc, chung giới hạn tốc độ với prod).
  # - ROLES="a b" chỉ bật lại các worker được nêu (mặc định: tất cả).
  # - Không nối crm-data, crm-bridge của prod.
  TAG=${TAG:?Set TAG}
  P=${PROD_PROJECT:-mrerp-prod}
  READER_NET=${P}_reader-private
  EGRESS_NET=${P}_webcake-history-egress
  docker network inspect "$READER_NET" >/dev/null && docker network inspect "$EGRESS_NET" >/dev/null
  CRM_PW=$(docker exec "$CRM_DB" printenv POSTGRES_PASSWORD)
  ENVDIR=$(mktemp -d); chmod 700 "$ENVDIR"; trap 'rm -rf "$ENVDIR"' EXIT
  # name|container prod|mạng thêm
  for spec in "crm-worker|$P-crm-worker-1|$READER_NET" "crm-beat|$P-crm-beat-1|" \
              "webcake-history-worker|$P-webcake-history-worker-1|$READER_NET,$EGRESS_NET" \
              "google-sync-worker|$P-google-sync-worker-1|$READER_NET" "report-warmer|$P-report-warmer-1|"               "webcake-webhook-worker|$P-webcake-webhook-worker-1|$READER_NET"; do
    IFS='|' read -r role src nets <<<"$spec"
    [[ -z ${ROLES:-} || " $ROLES " == *" $role "* ]] || continue
    name=node-rehearse-$role
    docker rm -f "$name" >/dev/null 2>&1 || true
    docker inspect "$src" >/dev/null
    # Env của prod trừ các biến trỏ vào CSDL, redis, cache, ERP và khóa phiên của prod.
    docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$src" \
      | grep -vE '^(CRM_DB_[A-Z_]*|POSTGRES_[A-Z_]*|CRM_REDIS_URL|CRM_REPORT_CACHE_URL|CRM_REPORT_CACHE_ENABLED|MRERP_CONTEXT_URL|CRM_SECRET_KEY|CRM_ALLOWED_HOSTS|PATH|HOME|HOSTNAME|LANG|GPG_KEY|PYTHON[A-Z_]*|DJANGO_[A-Z_]*|NODE_[A-Z_]*)=' \
      | grep -v '^$' > "$ENVDIR/$role.env"
    cat >> "$ENVDIR/$role.env" <<EOF
CRM_DB_HOST=$CRM_DB
CRM_DB_NAME=mrecrm
CRM_DB_USER=mrecrm
CRM_DB_PASSWORD=$CRM_PW
CRM_REDIS_URL=redis://$REDIS:6379/1
CRM_REPORT_CACHE_ENABLED=true
CRM_REPORT_CACHE_URL=redis://$REDIS:6379/2
MRERP_CONTEXT_URL=http://backend:8000/api/v1/integrations/crm/context/
CRM_SECRET_KEY=$(secret)
CRM_ALLOWED_HOSTS=localhost,127.0.0.1
EOF
    [[ $role == crm-worker ]] && echo WORKER_CONCURRENCY=1 >> "$ENVDIR/$role.env"
    # Mount bind của prod, ép :ro; bỏ chứng chỉ cấu hình bộ đọc Facebook. Volume có tên (media prod) thì bỏ.
    mounts=()
    while IFS='|' read -r type source dest; do
      [[ $type == bind ]] || continue
      [[ $source == *facebook-config-tls* ]] && continue
      mounts+=(-v "$source:$dest:ro")
    done < <(docker inspect --format '{{range .Mounts}}{{.Type}}|{{.Source}}|{{.Destination}}{{println}}{{end}}' "$src")
    mem=$(docker inspect --format '{{.HostConfig.Memory}}' "$src"); [[ $mem == 0 ]] && mem=512m
    user=$(docker inspect --format '{{.Config.User}}' "$src")
    docker create --name "$name" "${LABEL[@]}" --network "$NET" --memory "$mem" --cpus 1 ${user:+--user "$user"} \
      --env-file "$ENVDIR/$role.env" "${mounts[@]}" --tmpfs /tmp \
      "mrerp-node:$TAG" node_modules/.bin/tsx services/workers/src/main.ts "$role" >/dev/null
    IFS=, read -ra extra <<<"$nets"
    for n in "${extra[@]}"; do [[ -n $n ]] && docker network connect "$n" "$name"; done
    docker start "$name" >/dev/null
    echo "$name: mạng $(docker inspect --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$name")"
  done
  rm -rf "$ENVDIR"; trap - EXIT
  sleep 20
  docker ps --filter label=mrerp.rehearse=node --format '{{.Names}} {{.Status}}'
  for role in ${ROLES:-crm-worker crm-beat webcake-history-worker google-sync-worker report-warmer webcake-webhook-worker}; do
    echo "== log node-rehearse-$role"; docker logs --tail 15 "node-rehearse-$role" 2>&1 | cut -c1-200
  done
  ;;
compare)
  for p in erp crm; do
    docker cp deploy/list-routes.ts node-rehearse-$p:/srv/zz-routes.ts
    timeout 120 docker exec -w /srv node-rehearse-$p node_modules/.bin/tsx zz-routes.ts $p 2>/dev/null > /tmp/routes-$p.txt
    docker exec node-rehearse-$p rm -f /srv/zz-routes.ts
  done
  timeout 900 python3 deploy/compare-get.py
  ;;
down)
  docker ps -aq --filter label=mrerp.rehearse=node | xargs -r docker rm -f >/dev/null
  docker volume ls -q --filter label=mrerp.rehearse=node | xargs -r docker volume rm >/dev/null
  for v in "$ERP_DB" "$CRM_DB"; do docker volume rm "$v" >/dev/null 2>&1 || true; done
  docker network rm "$NET" >/dev/null 2>&1 || true
  echo "Đã xóa mọi thứ của node-rehearse"
  ;;
*) echo "STAGE sai"; exit 1;;
esac
