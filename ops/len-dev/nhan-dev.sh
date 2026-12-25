#!/bin/bash
# Nhận bản mới của nhánh Staging và chạy nó trên dev.mrecom.vn. Chỉ đụng project mrerp-dev-moi, không đụng production.
# Khóa SSH của GitHub Actions chỉ chạy được đúng file này:
#   ban          xem dev đang chạy bản nào
#   len <sha>    nhận gói mã qua stdin (tar.gz), dựng, đổi bản, tự về bản cũ nếu hỏng
# Cài đặt: docs/guides/len-dev.md
set -euo pipefail
H=/home/admin/dev/len-dev
DEV=/home/admin/dev/ban-sao
SITE=https://dev.mrecom.vn/
export COMPOSE_ANSI=never BUILDKIT_PROGRESS=plain
cd "$H"
die() { echo "DỪNG: $*" >&2; exit 1; }
image_of() { docker inspect -f '{{.Config.Image}}' "mrerp-dev-moi-$1-1"; }

read -r CMD SHA EXTRA <<< "${SSH_ORIGINAL_COMMAND:-}" || true
if [[ $CMD == ban && -z ${SHA:-} ]]; then
  cat dang-chay 2>/dev/null || echo "chưa có bản nào từ GitHub"
  for s in backend crm-backend frontend; do echo "$s $(image_of $s)"; done
  exit 0
fi
[[ $CMD == len && ${SHA:-} =~ ^[0-9a-f]{40}$ && -z ${EXTRA:-} ]] || die "chỉ có hai lệnh: ban, len <mã commit>"

exec 9> khoa; flock -w 600 9 || die "đang có bản khác được đưa lên"
W=$(mktemp -d "$H/dung.XXXXXX"); trap 'rm -rf -- "$W"' EXIT
head -c 200000000 | tar xzf - -C "$W" --warning=no-timestamp --no-same-owner --no-same-permissions || die "gói mã hỏng"
[[ -z $(find "$W" ! -type f ! -type d -print -quit) ]] || die "gói mã có file lạ"
[[ -s $W/frontend/dist/index.html && -s $W/frontend/production-server.mjs && -s $W/node/package-lock.json && -d $W/node/packages/erp/src && -d $W/node/packages/crm/src ]] || die "gói mã thiếu phần"

# Thay đổi bảng dữ liệu phải có người chạy tay trước. erp.sql, crm.sql, erp-reference.sql là bản đầy đủ cho test, không tính.
cho=()
for f in "$W"/node/schema/*.sql; do
  n=$(basename "$f"); [[ $n =~ ^[a-z0-9-]+\.sql$ ]] || die "tên file SQL lạ"
  case $n in erp.sql|crm.sql|erp-reference.sql) continue ;; esac
  grep -qxF "$(sha256sum < "$f" | cut -d' ' -f1) $n" sql-da-chay || cho+=("$n")
done
rm -f cho-chay/*.sql
if ((${#cho[@]})); then
  for n in "${cho[@]}"; do cp "$W/node/schema/$n" cho-chay/; done
  echo "Dev chưa đổi gì. Có thay đổi bảng dữ liệu chưa chạy trên dev:"
  for n in "${cho[@]}"; do echo "  trên VPS: $H/chay-sql.sh $n"; done
  die "chạy các lệnh trên rồi bấm Re-run ở GitHub"
fi

TAG=dev-${SHA:0:12}
# Thư viện chỉ cài lại khi danh sách thư viện đổi.
LIB=$(cd "$W/node" && find . -name package.json -o -name package-lock.json | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -c1-12)
BASE=mrerp-node:dev-thu-vien-$LIB
if ! docker image inspect "$BASE" >/dev/null 2>&1; then
  echo "Cài thư viện mới"
  mkdir "$W/thu-vien"
  (cd "$W/node" && find . -name package.json -o -name package-lock.json | tar cf - -T -) | tar xf - --warning=no-timestamp -C "$W/thu-vien"
  docker build -q -t "$BASE" -f thu-vien.Dockerfile "$W/thu-vien" >/dev/null || die "không cài được thư viện, dev chưa đổi gì"
fi
echo "Dựng máy chủ"
# thu-vien.Dockerfile đã có node_modules; ở đây chỉ chép mã, mỗi lần đều từ nền sạch.
docker build -q -t "mrerp-node:$TAG" -f - "$W/node" >/dev/null <<< "FROM $BASE
COPY . /srv/
RUN chmod -R a+rX /srv/packages /srv/services" || die "không dựng được máy chủ, dev chưa đổi gì"
echo "Dựng giao diện"
docker build -q -t "mrerp-frontend:$TAG" -f - "$W/frontend" >/dev/null <<< "FROM node:24-alpine
WORKDIR /app
COPY . /app/
RUN chmod -R a+rX /app
USER node
EXPOSE 4173
CMD [\"node\", \"production-server.mjs\"]" || die "không dựng được giao diện, dev chưa đổi gì"
for p in erp crm; do
  docker run --rm --network none --memory 512m --tmpfs /tmp --entrypoint node "mrerp-node:$TAG" --import tsx --input-type=module \
    -e "await import('/srv/packages/$p/src/index.ts'); process.exit(0)" || die "mã $p không mở được, dev chưa đổi gì"
done

switch() { # <backend> <crm> <frontend>
  printf 'ANH_BACKEND=%s\nANH_CRM=%s\nANH_FRONTEND=%s\nCADDY=Caddyfile.dev\n' "$1" "$2" "$3" > "$DEV/anh.env.moi"
  mv "$DEV/anh.env.moi" "$DEV/anh.env"
  (cd "$DEV" && docker compose -p mrerp-dev-moi --env-file .env --env-file anh.env -f compose.yaml -f rieng-dev.yaml \
    up -d --no-deps --no-build backend crm-backend frontend erp-worker erp-beat </dev/null >"$H/compose.log" 2>&1) || { tail -5 "$H/compose.log"; return 1; }
  local s i
  for s in backend crm-backend frontend; do
    for ((i = 0; i < 120; i++)); do
      [[ $(docker inspect -f '{{.State.Health.Status}}' "mrerp-dev-moi-$s-1") == healthy ]] && continue 2
      sleep 1
    done
    echo "$s không khỏe sau 120 giây"; docker logs --tail 15 "mrerp-dev-moi-$s-1" 2>&1 | cut -c1-300
    return 1
  done
  for s in erp-worker erp-beat; do
    [[ $(docker inspect -f '{{.State.Status}}' "mrerp-dev-moi-$s-1" 2>/dev/null) == running ]] && continue
    echo "$s không chạy"; docker logs --tail 15 "mrerp-dev-moi-$s-1" 2>&1 | cut -c1-300
    return 1
  done
  # Báo cáo tính sẵn không biết mã đã đổi.
  docker exec mrerp-dev-moi-report-cache-1 redis-cli flushall >/dev/null || true
}
B0=$(image_of backend) C0=$(image_of crm-backend) F0=$(image_of frontend)
echo "Đổi bản trên dev"
code=000
if switch "mrerp-node:$TAG" "mrerp-node:$TAG" "mrerp-frontend:$TAG"; then
  # Trang có cổng mật khẩu chung nên 401 cũng là đang sống.
  code=$(curl -s -o /dev/null -m 20 -w '%{http_code}' "$SITE") || true
fi
if [[ $code == 200 || $code == 401 ]]; then
  echo "commit $SHA" > dang-chay
  echo "$(date '+%F %T') len $SHA (thay $B0 $C0 $F0)" >> nhat-ky.log
  # Giữ 3 bản gần nhất, chỉ xóa bản do file này dựng và không còn chạy.
  for r in mrerp-node mrerp-frontend; do
    docker images "$r" --format '{{.CreatedAt}}|{{.Repository}}:{{.Tag}}' | grep -E ':dev-[0-9a-f]{12}$' | sort -r | tail -n +4 | cut -d'|' -f2 | xargs -r docker rmi >/dev/null 2>&1 || true
  done
  echo "XONG: dev đang chạy $SHA"
else
  echo "Bản mới hỏng (trang trả $code), đang về bản cũ"
  echo "$(date '+%F %T') HỎNG $SHA" >> nhat-ky.log
  switch "$B0" "$C0" "$F0" || die "không về được bản cũ, cần người xem dev"
  die "bản mới không chạy được, dev đã về bản cũ"
fi
