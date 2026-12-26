#!/bin/bash
# Nhận bản mới của nhánh main và chạy nó trên mrecom.vn. Khóa SSH của GitHub Actions chỉ chạy được đúng file này:
#   ban                               xem từng nhóm đang chạy commit nào
#   len <commit> <nhóm=commit cũ,…>   nhận gói mã qua stdin (tar.gz), dựng, đổi bản, tự về bản cũ nếu hỏng
#   lui                               về bản ngay trước (chỉ mã, không hoàn lại dữ liệu)
# Cài đặt: docs/guides/len-prod.md
set -euo pipefail
. "${LEN_PROD_HOME:-/home/admin/prod/len-prod}/chung.sh"

read -r CMD SHA PARTS EXTRA <<< "${SSH_ORIGINAL_COMMAND:-}" || true
NO_STATE="chưa ghi nhận bản đang chạy, quản trị chạy ghi-nhan.sh"
if [[ $CMD == ban && -z $SHA ]]; then
  load trang-thai "$NO_STATE"
  for g in "${GROUPS_[@]}" reader; do echo "$g=${CM[$g]}"; done
  d=$(drift); echo "lech=$(echo $d)"
  exit 0
fi
[[ ($CMD == lui && -z $SHA) || ($CMD == len && $SHA =~ ^[0-9a-f]{40}$ && -z $EXTRA) ]] || die "chỉ có ba lệnh: ban, len, lui"

# Mất kết nối giữa chừng vẫn phải đổi xong hoặc quay lui xong.
trap '' HUP PIPE
exec > >(exec tee -p -a xuat.log) 2>&1

exec 9> khoa; flock -w 900 9 || die "đang có bản khác được đưa lên"
load trang-thai "$NO_STATE"
need_same() { local d; d=$(drift); [[ -z $d ]] || die "có người đổi bản bằng tay mà chưa ghi nhận: $(echo $d). Quản trị xem lại rồi chạy ghi-nhan.sh"; }
need_same

declare -A FILES=() OLD=()
DONE=()
dc() { # <dịch vụ> <image> <lệnh compose…>: dùng đúng các file compose mà container đang dùng
  local s=$1 i=$2 fe=${IMG[frontend]} no=$2 f x a=(); shift 2
  if [[ $s == frontend ]]; then fe=$i no=${IMG[erp]}; fi
  IFS=, read -ra f <<< "${FILES[$s]}"; for x in "${f[@]}"; do a+=(-f "$x"); done
  (cd "$REL" && NODE_VPS_IMAGE=$no SHOPEE_VPS_IMAGE=$no FRONTEND_VPS_IMAGE=$fe \
    docker compose --profile '*' --env-file deploy.env -p mrerp-prod "${a[@]}" "$@" </dev/null)
}
precheck() { # <image mới> <dịch vụ…>: đổi bản chỉ được khác đúng cái image
  local new=$1 s want have; shift
  for s; do
    FILES[$s]=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$(box "$s")") || die "không thấy $s"
    OLD[$s]=$(image_of "$s")
    have=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.config-hash"}}' "$(box "$s")")
    want=$(dc "$s" "${OLD[$s]}" config --hash "$s" 2>/dev/null | awk '{print $2}') || true
    [[ -n $have && $want == "$have" ]] || die "cấu hình compose của $s đã khác bản đang chạy, web thật chưa đổi gì"
    dc "$s" "$new" config --images 2>/dev/null | grep -qxF "$new" || die "compose không nhận image mới cho $s, web thật chưa đổi gì"
  done
}
up() { # <dịch vụ> <image>
  echo "Đổi $1 → $2"
  dc "$1" "$2" up -d --no-deps --no-build "$1" > compose.log 2>&1 || { tail -5 compose.log; return 1; }
  [[ $(image_of "$1") == "$2" ]] || { echo "$1 không nhận image mới"; return 1; }
}
state_of() { docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}/{{.RestartCount}}' "$(box "$1")"; }
ready() { # <dịch vụ…>: chờ khỏe, việc nền không có phép kiểm sức khỏe thì phải chạy mà không tự khởi động lại
  local s st n
  for s; do
    for ((n = 0; ; n++)); do
      st=$(state_of "$s") || st=không-có
      case $st in running/healthy/0|running/none/0) break ;; esac
      if ((n >= WAIT)) || [[ $st != */0 ]]; then echo "$s không khỏe ($st)"; docker logs --tail 15 "$(box "$s")" 2>&1 | cut -c1-300; return 1; fi
      sleep 1
    done
  done
}
switch_to() { # <nhóm> <image>
  local s list first
  read -ra list <<< "${SVC[$1]}"; first=${list[0]}
  for s in "${list[@]}"; do
    DONE=("$s" "${DONE[@]}"); up "$s" "$2" || return 1
    if [[ $s == "$first" ]]; then ready "$s" || return 1; fi
  done
  ready "${list[@]}" || return 1
  if ((${#list[@]} > 1)); then sleep "$SETTLE"; ready "${list[@]}" || return 1; fi
  if [[ $1 == crm ]]; then clear_reports; fi
}
clear_reports() { # Báo cáo tính sẵn không biết mã đã đổi.
  docker exec mrerp-prod-report-cache-1 sh -c "redis-cli --scan --pattern 'mrecrm-reports:1:published-report*' | xargs -r redis-cli del" >/dev/null || echo "Chưa xóa được báo cáo tính sẵn"
}
site_ok() { local n; for n in 1 2 3; do [[ $(curl -s -o /dev/null -m 20 -w '%{http_code}' "$SITE") == 200 ]] && return 0; sleep 2; done; echo "Trang chủ không trả 200"; return 1; }
back() { # trả mọi dịch vụ đã đụng về image cũ, giao diện trước
  local s bad=0
  for s in "${DONE[@]}"; do up "$s" "${OLD[$s]}" || bad=1; done
  ready "${DONE[@]}" || bad=1
  if [[ " ${DONE[*]} " == *" crm-backend "* ]]; then clear_reports; fi
  return $bad
}
declare -A NEW=()
apply() { # đổi các nhóm có trong NEW: máy chủ trước, giao diện sau
  local g
  for g in "${GROUPS_[@]}"; do if [[ -n ${NEW[$g]:-} ]]; then precheck "${NEW[$g]}" ${SVC[$g]}; fi; done
  for g in "${GROUPS_[@]}"; do if [[ -n ${NEW[$g]:-} ]]; then switch_to "$g" "${NEW[$g]}" || return 1; fi; done
  site_ok
}
undo() { # <lệnh đang làm>
  echo "Bản mới hỏng, đang về bản cũ"; log "$1 HỎNG"
  back || { log "QUAY LUI HỎNG"; die "không về được bản cũ, gọi quản trị ngay"; }
  die "bản mới không chạy được, web thật đã về bản cũ"
}

if [[ $CMD == lui ]]; then
  declare -A NOW=(); for g in "${GROUPS_[@]}"; do NOW[$g]=${IMG[$g]}; done
  FE_NOW=${IMG[frontend]}; READER=${CM[reader]}
  load trang-thai.truoc "không có bản trước để về"
  declare -A CM_T=() IMG_T=()
  for g in "${GROUPS_[@]}"; do CM_T[$g]=${CM[$g]}; IMG_T[$g]=${IMG[$g]}; if [[ ${IMG[$g]} != "${NOW[$g]}" ]]; then NEW[$g]=${IMG[$g]}; fi; done
  IMG[frontend]=$FE_NOW
  ((${#NEW[@]})) || die "đang ở bản trước rồi"
  apply || undo lui
  for g in "${GROUPS_[@]}"; do CM[$g]=${CM_T[$g]}; IMG[$g]=${IMG_T[$g]}; done; CM[reader]=$READER
  save trang-thai; rm -f trang-thai.truoc
  log "lui: ${!NEW[*]}"; echo "XONG: đã về bản trước (${!NEW[*]}). Nhớ git revert commit lỗi trên main."
  exit 0
fi

[[ $PARTS =~ ^(erp|crm|frontend)=[0-9a-f]{40}(,(erp|crm|frontend)=[0-9a-f]{40})*$ ]] || die "danh sách nhóm sai"
IFS=, read -ra LIST <<< "$PARTS"
for p in "${LIST[@]}"; do [[ ${CM[${p%%=*}]} == "${p#*=}" ]] || die "nhóm ${p%%=*} vừa đổi sang ${CM[${p%%=*}]:0:7}, bấm Re-run để so lại"; done

W=$(mktemp -d "$H/dung.XXXXXX"); trap 'rm -rf -- "$W"' EXIT
head -c 300000000 | tar xzf - -C "$W" --warning=no-timestamp --no-same-owner --no-same-permissions || die "gói mã hỏng"
[[ -z $(find "$W" ! -type f ! -type d -print -quit) ]] || die "gói mã có file lạ"
[[ -s $W/frontend/dist/index.html && -s $W/frontend/production-server.mjs && -s $W/node/package-lock.json && -d $W/node/packages/erp/src && -d $W/node/packages/crm/src && -d $W/node/services/workers/src ]] || die "gói mã thiếu phần"

# Thay đổi bảng dữ liệu phải có người chạy tay trước. erp.sql, crm.sql, erp-reference.sql là bản đầy đủ cho test, không tính.
cho=()
for f in "$W"/node/schema/*.sql; do
  n=$(basename "$f"); [[ $n =~ ^[a-z0-9-]+\.sql$ ]] || die "tên file SQL lạ"
  case $n in erp.sql|crm.sql|erp-reference.sql) continue ;; esac
  grep -qxF "$(sha256sum < "$f" | cut -d' ' -f1) $n" sql-da-chay || cho+=("$n")
done
mkdir -p cho-chay; rm -f cho-chay/*.sql
if ((${#cho[@]})); then
  echo "Web thật chưa đổi gì. Có thay đổi bảng dữ liệu chưa chạy:"
  for n in "${cho[@]}"; do cp "$W/node/schema/$n" cho-chay/; echo "  trên VPS: $H/chay-sql.sh $n"; done
  die "chạy các lệnh trên rồi bấm Re-run ở GitHub"
fi
(($(df -Pk "$H" | awk 'NR==2{print $4}') > 5000000)) || die "ổ đĩa còn dưới 5 GB"

TAG=gh-${SHA:0:12}
for p in "${LIST[@]}"; do g=${p%%=*}; case $g in frontend) NEW[$g]=mrerp-frontend:$TAG ;; *) NEW[$g]=mrerp-node:$TAG ;; esac; done
if [[ -n ${NEW[erp]:-}${NEW[crm]:-} ]]; then
  # Thư viện chỉ cài lại khi danh sách thư viện đổi.
  LIB=$(cd "$W/node" && find . -name package.json -o -name package-lock.json | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -c1-12)
  BASE=mrerp-node:prod-thu-vien-$LIB
  if ! docker image inspect "$BASE" >/dev/null 2>&1; then
    echo "Cài thư viện mới"; mkdir "$W/thu-vien"
    (cd "$W/node" && find . -name package.json -o -name package-lock.json | tar cf - -T -) | tar xf - --warning=no-timestamp -C "$W/thu-vien"
    docker build -q -t "$BASE" -f thu-vien.Dockerfile "$W/thu-vien" >/dev/null || die "không cài được thư viện, web thật chưa đổi gì"
  fi
  echo "Dựng máy chủ"
  docker build -q -t "mrerp-node:$TAG" -f - "$W/node" >/dev/null <<< "FROM $BASE
COPY . /srv/
RUN chmod -R a+rX /srv/packages /srv/services /srv/schema" || die "không dựng được máy chủ, web thật chưa đổi gì"
  for p in erp crm; do
    docker run --rm --network none --memory 512m --tmpfs /tmp --entrypoint node "mrerp-node:$TAG" --import tsx --input-type=module \
      -e "await import('/srv/packages/$p/src/index.ts'); process.exit(0)" || die "mã $p không mở được, web thật chưa đổi gì"
  done
fi
if [[ -n ${NEW[frontend]:-} ]]; then
  echo "Dựng giao diện"
  # Giữ file cũ trong 14 ngày để tab đang mở vẫn tải được phần còn lại của bản cũ.
  docker build -q -t "mrerp-frontend:$TAG" -f - "$W/frontend" >/dev/null <<< "FROM ${IMG[frontend]} AS cu
USER root
RUN mkdir /giu && cp -pR /app/dist/assets/. /giu/ && find /giu -type f -mtime +14 -delete
FROM node:24-alpine
WORKDIR /app
COPY --from=cu /giu/ /app/dist/assets/
COPY . /app/
RUN chmod -R a+rX /app
USER node
EXPOSE 4173
CMD [\"node\", \"production-server.mjs\"]" || die "không dựng được giao diện, web thật chưa đổi gì"
fi

need_same # có thể vừa có người đổi tay trong lúc dựng
apply || undo "len $SHA (${!NEW[*]})"
cp trang-thai trang-thai.truoc
for g in "${!NEW[@]}"; do CM[$g]=$SHA; IMG[$g]=${NEW[$g]}; done
save trang-thai
log "len $SHA (${!NEW[*]})"
# Giữ 4 bản gần nhất và bản dùng để quay lui; chỉ xóa bản do file này dựng.
for r in mrerp-node mrerp-frontend; do
  docker images "$r" --format '{{.CreatedAt}}|{{.Repository}}:{{.Tag}}' | grep -E ':gh-[0-9a-f]{12}$' | sort -r | tail -n +5 | cut -d'|' -f2 \
    | grep -vxFf <(cut -d' ' -f3 trang-thai trang-thai.truoc) | xargs -r docker rmi >/dev/null 2>&1 || true
done
echo "XONG: ${!NEW[*]} đang chạy $SHA"
