#!/bin/bash
# Quản trị chạy trên VPS: sao lưu, áp một file SQL đang chờ vào cơ sở dữ liệu của web thật rồi ghi là đã chạy.
#   ./chay-sql.sh <tên file>            sao lưu rồi chạy
#   ./chay-sql.sh --da-co <tên file>    web thật đã có sẵn thay đổi này, chỉ ghi nhận
set -euo pipefail
. "${LEN_PROD_HOME:-/home/admin/prod/len-prod}/chung.sh"
GHI=; if [[ ${1:-} == --da-co ]]; then GHI=1; shift; fi
n=${1:?thiếu tên file}; [[ $n =~ ^[a-z0-9-]+\.sql$ && -f cho-chay/$n ]] || die "không có $n trong cho-chay/"
case $n in
  erp-*) db=mrerp-prod-db-1 d=mrerp_node ;;
  crm-*) db=mrerp-prod-crm-db-1 d=mrecrm_node ;;
  *) die "tên file phải bắt đầu bằng erp- hoặc crm-" ;;
esac
exec 9> khoa; flock -n 9 || die "đang có bản khác được đưa lên"
if [[ -z $GHI ]]; then
  umask 077; mkdir -p sao-luu; b=sao-luu/$(date +%Y%m%d-%H%M%S)-${n%.sql}.dump
  echo "Sao lưu $d"
  docker exec "$db" sh -c "pg_dump -U \"\$POSTGRES_USER\" -d $d -Fc" > "$b" || { rm -f "$b"; die "sao lưu hỏng, chưa chạy gì"; }
  [[ -s $b ]] || die "bản sao lưu rỗng, chưa chạy gì"
  docker exec -i "$db" sh -c "psql -v ON_ERROR_STOP=1 -q -U \"\$POSTGRES_USER\" -d $d" < "cho-chay/$n" || die "SQL lỗi, chưa ghi nhận. Bản sao lưu: $H/$b"
  echo "Bản sao lưu: $H/$b"
fi
echo "$(sha256sum < "cho-chay/$n" | cut -d' ' -f1) $n" >> sql-da-chay
rm "cho-chay/$n"; log "sql ${GHI:+(đã có) }$n"; echo "XONG: $n"
