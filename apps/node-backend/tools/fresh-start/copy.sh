#!/usr/bin/env bash
# Chép nhân sự, Team và cấu hình CRM từ CSDL Django cũ sang CSDL mới của Node (ADR-0143).
# Chạy trên VPS. CSDL đích phải là CSDL mới, trống, tạo từ schema prod. Không bao giờ ghi vào CSDL nguồn.
# Biến môi trường (container:database:user):
#   SRC_ERP, DST_ERP, SRC_CRM, DST_CRM   ví dụ SRC_ERP=mrerp-prod-db-1:mrerp:mrerp
#   PASSWORD_MODE=keep|reset (mặc định keep: người dùng chốt 07/12 giữ mật khẩu cũ), KEEP_PASSWORD=user1,user2 (chỉ dùng khi reset)
#   WITH_ERP_SETTINGS=1 (mặc định, người dùng chốt 07/12) chép cài đặt ERP (erp-settings-tables.txt); =0 để bỏ
set -euo pipefail
cd "$(dirname "$0")"
PASSWORD_MODE=${PASSWORD_MODE:-keep}
[[ $PASSWORD_MODE == reset || $PASSWORD_MODE == keep ]] || { echo "PASSWORD_MODE sai"; exit 1; }

tables() { grep -v '^\s*#' "$1" | grep -v '^\s*$'; }
part() { IFS=: read -r C D U <<<"$1"; echo "$C $D $U"; }

copy_db() { # $1 nguồn, $2 đích, $3.. file danh sách bảng
  read -r SC SD SU <<<"$(part "$1")"; read -r DC DD DU <<<"$(part "$2")"; shift 2
  [[ "$SC/$SD" != "$DC/$DD" ]] || { echo "Nguồn và đích trùng nhau"; exit 1; }
  local n; n=$(docker exec "$DC" psql -U "$DU" -d "$DD" -Atc "SELECT count(*) FROM people_domain_employee" 2>/dev/null || docker exec "$DC" psql -U "$DU" -d "$DD" -Atc "SELECT count(*) FROM crm_domain_order")
  [[ "$n" == 0 ]] || { echo "CSDL đích $DC/$DD không trống ($n dòng)"; exit 1; }
  local args=(); for f in "$@"; do for t in $(tables "$f"); do args+=(-t "public.$t"); done; done
  # Đích có sẵn dữ liệu tham chiếu của schema (django_content_type, migrations; ERP còn auth_group từ
  # erp-reference.sql, không nối khóa với content_type nên CASCADE không xóa): xóa trước khi nạp, kẻo trùng khóa.
  docker exec "$DC" psql -U "$DU" -d "$DD" -v ON_ERROR_STOP=1 -qc "TRUNCATE django_migrations, django_content_type CASCADE;
    DO \$\$ BEGIN IF to_regclass('public.auth_group') IS NOT NULL THEN TRUNCATE public.auth_group CASCADE; END IF; END \$\$;"
  docker exec "$SC" pg_dump -U "$SU" -d "$SD" --data-only --disable-triggers "${args[@]}" \
    | docker exec -i "$DC" psql -U "$DU" -d "$DD" -v ON_ERROR_STOP=1 -q
  # Đặt lại sequence theo dữ liệu vừa nạp.
  docker exec "$DC" psql -U "$DU" -d "$DD" -v ON_ERROR_STOP=1 -qAt <<'SQL'
DO $$ DECLARE r record; m bigint; BEGIN
  FOR r IN SELECT c.relname AS seq, t.relname AS tbl, a.attname AS col FROM pg_class c
    JOIN pg_depend d ON d.objid = c.oid JOIN pg_class t ON t.oid = d.refobjid
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid WHERE c.relkind = 'S' LOOP
    EXECUTE format('SELECT max(%I) FROM %I', r.col, r.tbl) INTO m;
    PERFORM setval(quote_ident(r.seq)::regclass, COALESCE(m, 0) + 1, false);
  END LOOP; END $$;
SQL
}

echo "== ERP"
ERP_LISTS=(erp-tables.txt); [[ ${WITH_ERP_SETTINGS:-1} == 1 ]] && ERP_LISTS+=(erp-settings-tables.txt)
copy_db "$SRC_ERP" "$DST_ERP" "${ERP_LISTS[@]}"
read -r DC DD DU <<<"$(part "$DST_ERP")"
{ echo "CREATE TEMP TABLE keep_password(username text);"
  IFS=, read -ra K <<<"${KEEP_PASSWORD:-}"; for u in "${K[@]}"; do [[ -n $u ]] && echo "INSERT INTO keep_password VALUES (\$q\$$u\$q\$);"; done
  echo "\set password_mode $PASSWORD_MODE"; cat after-erp.sql; } \
  | docker exec -i "$DC" psql -U "$DU" -d "$DD" -v ON_ERROR_STOP=1 -q

echo "== CRM"
copy_db "$SRC_CRM" "$DST_CRM" crm-tables.txt
read -r DC DD DU <<<"$(part "$DST_CRM")"
docker exec -i "$DC" psql -U "$DU" -d "$DD" -v ON_ERROR_STOP=1 -q < after-crm.sql

echo "== Số dòng ở đích"
for pair in "$DST_ERP:erp-tables.txt" "$DST_CRM:crm-tables.txt"; do
  read -r DC DD DU <<<"$(part "${pair%:*}")"
  for t in $(tables "${pair##*:}"); do printf '%-45s %s\n' "$t" "$(docker exec "$DC" psql -U "$DU" -d "$DD" -Atc "SELECT count(*) FROM $t")"; done
done
