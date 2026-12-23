#!/bin/bash
# Chạy trên VPS bằng tài khoản quản trị: áp một file SQL đang chờ vào cơ sở dữ liệu của dev rồi ghi là đã chạy.
#   ./chay-sql.sh <tên file>            chạy
#   ./chay-sql.sh --da-co <tên file>    dev đã có sẵn thay đổi này, chỉ ghi nhận
set -euo pipefail
cd /home/admin/dev/len-dev
GHI=; if [[ ${1:-} == --da-co ]]; then GHI=1; shift; fi
n=${1:?thiếu tên file}; [[ $n =~ ^[a-z0-9-]+\.sql$ && -f cho-chay/$n ]] || { echo "Không có $n trong cho-chay/"; exit 1; }
case $n in
  erp-*) db=db u=mrerp d=mrerp_node ;;
  crm-*) db=crm-db u=mrecrm d=mrecrm_node ;;
  *) echo "Tên file phải bắt đầu bằng erp- hoặc crm-"; exit 1 ;;
esac
if [[ -z $GHI ]]; then docker exec -i "mrerp-dev-moi-$db-1" psql -v ON_ERROR_STOP=1 -q -U "$u" -d "$d" < "cho-chay/$n"; fi
echo "$(sha256sum < "cho-chay/$n" | cut -d' ' -f1) $n" >> sql-da-chay
rm "cho-chay/$n"; echo "XONG: $n"
