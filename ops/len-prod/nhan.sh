#!/bin/bash
# Nơi nhận bản mới trên VPS. Khóa SSH của người được cấp chỉ chạy được đúng file này (không vào được máy chủ).
#   ban                     xem bản đang chạy
#   len <cũ> <mới> <phần>   nhận mã qua stdin (tar.gz), dựng, đổi bản, tự quay lui nếu hỏng
#   lui                     về bản ngay trước
set -euo pipefail
WHO=${1:?thiếu tên}
H=${LEN_PROD_HOME:-/home/admin/prod/len-prod}
REL=${LEN_PROD_RELEASE:-/home/admin/prod/release}
SITE=${LEN_PROD_SITE:-https://mrecom.vn/}
WAIT=${LEN_PROD_WAIT:-90}
export COMPOSE_ANSI=never BUILDKIT_PROGRESS=plain
cd "$H"
die() { echo "DỪNG: $*" >&2; exit 1; }
image_of() { docker inspect -f '{{.Config.Image}}' "mrerp-prod-$1-1"; }
save() { printf 'COMMIT=%s\nFRONTEND=%s\nBACKEND=%s\nCRM=%s\n' "$1" "$2" "$3" "$4" > "$5.moi" && mv "$5.moi" "$5"; }
load() { COMMIT= FRONTEND= BACKEND= CRM=; [[ -f $1 ]] || die "chưa cài đặt xong trên máy chủ"; . "$1"; }
same() { [[ $(image_of frontend) == "$FRONTEND" && $(image_of backend) == "$BACKEND" && $(image_of crm-backend) == "$CRM" ]]; }
need_same() { same || die "prod vừa được đưa lên bằng cách khác, mã đó chưa có trên GitHub. Báo chủ dự án."; }
log() { echo "$(date '+%F %T') $WHO $*" >> nhat-ky.log; }

switch() { # <dịch vụ> <image>
  echo "Đổi $1 → $2"
  if [[ $1 == frontend ]]; then sed -i "s#^FRONTEND_VPS_IMAGE=.*#FRONTEND_VPS_IMAGE=$2#" "$REL/deploy.env"; fi
  # up.sh đọc NODE_VPS_IMAGE cho dịch vụ Node; với frontend giá trị này không dùng tới.
  ./up.sh "$2" "$1" </dev/null >/dev/null 2>&1 || return 1
  local i
  for ((i = 0; i < WAIT; i++)); do
    [[ $(docker inspect -f '{{.State.Health.Status}}' "mrerp-prod-$1-1") == healthy ]] && return 0
    sleep 1
  done
  echo "$1 không khỏe sau ${WAIT} giây"; docker logs --tail 15 "mrerp-prod-$1-1" 2>&1 | cut -c1-300
  return 1
}
switch_all() { # <frontend> <backend> <crm>: chỉ đổi phần khác bản đang chạy; máy chủ trước, giao diện sau
  if [[ $(image_of crm-backend) != "$3" ]]; then
    switch crm-backend "$3" || return 1
    # Báo cáo tính sẵn không biết mã đã đổi, phải xóa để tính lại.
    docker exec mrerp-prod-report-cache-1 sh -c "redis-cli --scan --pattern 'mrecrm-reports:1:published-report*' | xargs -r redis-cli del" >/dev/null || true
  fi
  if [[ $(image_of backend) != "$2" ]]; then switch backend "$2" || return 1; fi
  if [[ $(image_of frontend) != "$1" ]]; then switch frontend "$1" || return 1; fi
}

read -r CMD OLD NEW PARTS EXTRA <<< "${SSH_ORIGINAL_COMMAND:-}" || true
case $CMD in ban|len|lui) ;; *) die "chỉ có ba lệnh: ban, len, lui" ;; esac

if [[ $CMD == ban ]]; then
  load trang-thai
  echo "commit=$COMMIT"
  if same; then echo "khop=co"; else echo "khop=khong"; fi
  exit 0
fi

exec 9> khoa; flock -n 9 || die "đang có người khác đưa lên, thử lại sau vài phút"
load trang-thai; need_same

if [[ $CMD == lui ]]; then
  F0=$FRONTEND B0=$BACKEND C0=$CRM CM0=$COMMIT
  load trang-thai.truoc
  [[ $COMMIT != "$CM0" ]] || die "đang ở bản trước rồi"
  if ! switch_all "$FRONTEND" "$BACKEND" "$CRM"; then
    log "lui HỎNG $CM0"; switch_all "$F0" "$B0" "$C0" || die "quay lui hỏng, gọi chủ dự án ngay"
    die "quay lui không được, đã giữ bản đang chạy"
  fi
  cp trang-thai.truoc trang-thai.moi && mv trang-thai.moi trang-thai
  log "lui $CM0 → $COMMIT"; echo "XONG: đã về bản $COMMIT"; exit 0
fi

[[ $OLD =~ ^[0-9a-f]{40}$ && $NEW =~ ^[0-9a-f]{40}$ && -z $EXTRA ]] || die "lệnh sai"
[[ $PARTS =~ ^(frontend|backend|crm)(,(frontend|backend|crm))*$ ]] || die "phần cần đổi sai"
[[ $OLD == "$COMMIT" ]] || die "prod đã có bản mới hơn ($COMMIT). Chạy git pull rồi đưa lên lại."
TAG=gh-$(date +%Y%m%d-%H%M%S)-${NEW:0:7}
W=$(mktemp -d "$H/dung.XXXXXX"); trap 'rm -rf -- "$W"' EXIT
head -c 300000000 | tar xzf - -C "$W" --no-same-owner --no-same-permissions || die "gói mã hỏng, đưa lại"
[[ -z $(find "$W" ! -type f ! -type d -print -quit) ]] || die "gói mã có file lạ"
F=$FRONTEND B=$BACKEND C=$CRM

if [[ ,$PARTS, == *,frontend,* ]]; then
  [[ -s $W/frontend/dist/index.html ]] || die "thiếu bản dựng giao diện"
  F=mrerp-frontend:$TAG; echo "Dựng giao diện"
  docker build -q -t "$F" -f - "$W/frontend" >/dev/null <<< "FROM mrerp-frontend:len-prod-nen
USER root
RUN rm -rf /app/dist
COPY . /app/
RUN chmod -R a+rX /app
USER node" || die "không dựng được giao diện"
fi
node_image() { # <gói> <dịch vụ> <file thử> <nền>
  [[ -d $W/node/packages/$1/src && -d $W/node/packages/core/src && -d $W/node/services/$2/src ]] || die "thiếu mã $1"
  echo "Dựng máy chủ $1"
  docker build -q -t "mrerp-node:$TAG-$1" -f - "$W/node" >/dev/null <<< "FROM mrerp-node:$4
RUN rm -rf packages/core/src packages/$1/src services/$2/src
COPY packages/core/src packages/core/src
COPY packages/$1/src packages/$1/src
COPY services/$2/src services/$2/src
RUN chmod -R a+rX packages services" || die "không dựng được máy chủ $1"
  docker run --rm --network none --tmpfs /tmp --entrypoint node "mrerp-node:$TAG-$1" --import tsx --input-type=module \
    -e "await import('/srv/$3'); process.exit(0)" || die "mã $1 không chạy được, prod chưa đổi gì"
}
if [[ ,$PARTS, == *,backend,* ]]; then
  node_image erp erp-api packages/erp/src/index.ts len-prod-nen-erp; B=mrerp-node:$TAG-erp
fi
if [[ ,$PARTS, == *,crm,* ]]; then
  node_image crm crm-api packages/crm/src/index.ts len-prod-nen-crm; C=mrerp-node:$TAG-crm
fi

need_same # phiên khác có thể đã đổi bản trong lúc dựng
if switch_all "$F" "$B" "$C" && [[ $(curl -s -o /dev/null -m 20 -w '%{http_code}' "$SITE") == 200 ]]; then
  cp trang-thai trang-thai.truoc
  save "$NEW" "$F" "$B" "$C" trang-thai
  log "len $OLD → $NEW ($PARTS)"; echo "XONG: $NEW đang chạy trên prod"
else
  echo "Bản mới hỏng, đang quay lui"; log "len HỎNG $NEW ($PARTS)"
  switch_all "$FRONTEND" "$BACKEND" "$CRM" || die "quay lui hỏng, gọi chủ dự án ngay"
  die "bản mới không chạy được, prod đã về bản cũ"
fi
