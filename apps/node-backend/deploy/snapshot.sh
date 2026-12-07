#!/usr/bin/env bash
# RUNBOOK mốc T−0:15: ghi số tháng 12 từ CSDL CŨ (Django) ra thư mục, để check.sh so sau khi đổi sang Node.
# Chỉ đọc: SELECT trong giao dịch READ ONLY và docker inspect. Không dừng, không sửa gì. Cần người dùng duyệt khi chạy.
#   OUT=/home/admin/cutover-YYYYMMDD ./deploy/snapshot.sh
# Biến: PROD_PROJECT (mrerp-prod), ERP_DB_CONTAINER, CRM_DB_CONTAINER, ERP_DB (mrerp), CRM_DB (mrecrm),
#       LAST (ngày cuối tính, mặc định hôm qua: hôm nay còn đang chạy nên không so được).
set -euo pipefail
cd "$(dirname "$0")"
. ./dec-counts.sh
P=${PROD_PROJECT:-mrerp-prod}
ERP_C=${ERP_DB_CONTAINER:-$P-db-1}
CRM_C=${CRM_DB_CONTAINER:-$P-crm-db-1}
LAST=${LAST:-$(date -d yesterday +%F)}
OUT=${OUT:?Set OUT, ví dụ /home/admin/cutover-$(date +%Y%m%d)}
[[ -e $OUT/old.tsv ]] && { echo "Đã có $OUT/old.tsv, không ghi đè"; exit 1; }
mkdir -p "$OUT"; chmod 700 "$OUT"

echo "$LAST" > "$OUT/last.txt"
date -Is > "$OUT/taken-at.txt"
{ crm_counts "$CRM_C" "${CRM_DB:-mrecrm}" "$LAST"; erp_counts "$ERP_C" "${ERP_DB:-mrerp}"; } > "$OUT/old.tsv"

# Container nào gắn chứng chỉ cấu hình bộ đọc Facebook (đường duy nhất đổi token, ADR-0115) và image đang chạy:
# check.sh so để chắc bản Node không gắn thêm ở chỗ khác.
for c in $(docker ps --filter "label=com.docker.compose.project=$P" --format '{{.Names}}' | sort); do
  docker inspect --format '{{.Name}}{{range .Mounts}} {{.Source}}{{end}}' "$c" | grep -q facebook-config-tls \
    && echo "${c#$P-}" || true
done > "$OUT/config-tls.txt"
docker ps --filter "label=com.docker.compose.project=$P" --format '{{.Names}} {{.Image}}' | sort > "$OUT/images-before.txt"

echo "Đã ghi $OUT (ngày cuối $LAST):"
cut -f1 "$OUT/old.tsv" | sort | uniq -c
echo "Gắn facebook-config-tls: $(tr '\n' ' ' < "$OUT/config-tls.txt")"
