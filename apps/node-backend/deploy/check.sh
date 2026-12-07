#!/usr/bin/env bash
# RUNBOOK "Điểm kiểm tra sau đổi bản": 8 điểm, chạy lặp lại trong lúc chờ tải lại tháng 12.
# Chỉ đọc: SELECT READ ONLY, docker ps/inspect/logs/stats, GET healthz trong container. Cần người dùng duyệt khi chạy.
#   OUT=/home/admin/cutover-YYYYMMDD ./deploy/check.sh        (OUT là thư mục snapshot.sh đã ghi)
# Biến: PROD_PROJECT (mrerp-prod), ERP_DB (mrerp_node), CRM_DB (mrecrm_node), SINCE (1h, cho log).
set -uo pipefail
cd "$(dirname "$0")"
. ./dec-counts.sh
P=${PROD_PROJECT:-mrerp-prod}
ERP_C=${ERP_DB_CONTAINER:-$P-db-1}
CRM_C=${CRM_DB_CONTAINER:-$P-crm-db-1}
ERP_DB=${ERP_DB:-mrerp_node}
CRM_DB=${CRM_DB:-mrecrm_node}
SINCE=${SINCE:-1h}
OUT=${OUT:?Set OUT: thư mục snapshot}
[[ -s $OUT/old.tsv ]] || { echo "Chưa có $OUT/old.tsv (chạy snapshot.sh trước khi đổi)"; exit 1; }
LAST=$(cat "$OUT/last.txt")
# Prod tắt worker/beat ERP (profiles), nên không có trong danh sách phải chạy.
RUN=(backend crm-backend crm-worker crm-beat webcake-webhook-worker webcake-history-worker google-sync-worker report-warmer facebook-reader google-ads-reader)
WORKERS=(crm-worker crm-beat webcake-webhook-worker webcake-history-worker google-sync-worker report-warmer)
FAIL=0
bad() { echo "  ✗ $*"; FAIL=1; }
ok() { echo "  ✓ $*"; }

echo "== 1. Healthz"
probe() { # container đường-dẫn
  docker exec "$P-$1-1" node -e "fetch('http://127.0.0.1:8000$2').then(r=>{console.log(r.status);process.exit(r.ok?0:1)}).catch(()=>{console.log('lỗi');process.exit(1)})" 2>/dev/null
}
s=$(probe backend /api/v1/auth/session/) && ok "ERP session $s" || bad "ERP session $s"
s=$(probe crm-backend /healthz/) && ok "CRM healthz $s" || bad "CRM healthz $s"

echo "== 2. Container, image, RAM, khởi động lại"
for svc in "${RUN[@]}"; do
  c=$P-$svc-1
  read -r state image restarts < <(docker inspect --format '{{.State.Status}} {{.Config.Image}} {{.RestartCount}}' "$c" 2>/dev/null || echo "thiếu - -")
  mem=$(docker stats --no-stream --format '{{.MemPerc}} {{.MemUsage}}' "$c" 2>/dev/null)
  line="$svc $state $image restart=$restarts RAM $mem"
  [[ $state == running && $image == mrerp-node:* && $restarts == 0 ]] && ok "$line" || bad "$line"
  p=${mem%%%*}; [[ ${p%%.*} =~ ^[0-9]+$ && ${p%%.*} -ge 90 ]] && bad "$svc RAM gần giới hạn"
done

echo "== 3. crm-beat chỉ 2 lịch"
sched=$(docker logs "$P-crm-beat-1" 2>&1 | grep -m1 'schedule' || true)
[[ $sched == *crm-continue-insights* && $sched == *crm-daily-schedules* && $(grep -o ',' <<<"$sched" | wc -l) -eq 1 ]] \
  && ok "$sched" || bad "beat: ${sched:-không thấy dòng schedule}"

echo "== 4. Log lỗi $SINCE qua (bỏ google_sync_failed rate_limit, permission: có từ thời Django)"
for svc in backend crm-backend "${WORKERS[@]}"; do
  n=$(docker logs --since "$SINCE" "$P-$svc-1" 2>&1 | grep -iE 'error|fail|exception|retry_required' | grep -v 'webcake_inbox_checked=' | grep -vEc "google_sync_failed.*code: '(rate_limit|permission)'")
  rl=$(docker logs --since "$SINCE" "$P-$svc-1" 2>&1 | grep -c 'rate_limit')
  [[ $n -eq 0 ]] && ok "$svc 0 lỗi (rate_limit $rl)" || bad "$svc $n dòng lỗi: docker logs --since $SINCE $P-$svc-1"
done

echo "== 5. Hộp đến Webcake"
psql_ro "$CRM_C" "$CRM_DB" <<'SQL' | sed 's/^/  /'
BEGIN READ ONLY;
SELECT state, reason, count(*) FROM crm_domain_webcakewebhookinbox GROUP BY 1,2 ORDER BY 3 DESC LIMIT 12;
COMMIT;
SQL

echo "== 6. Số tháng 12 (01/12 → $LAST) so với CSDL cũ lúc $(cat "$OUT/taken-at.txt")"
{ crm_counts "$CRM_C" "$CRM_DB" "$LAST"; erp_counts "$ERP_C" "$ERP_DB"; } > "$OUT/new.tsv" || bad "không đọc được CSDL mới"
python3 progress.py "$OUT/old.tsv" "$OUT/new.tsv" | sed 's/^/  /'

echo "== 7. Mã Ads không bị gỡ lặp (1 giờ qua, đếm trong Audit CRM)"
# Sync chạy ở worker và cả crm-backend khi đăng nhập, nên đếm Audit thay vì log. Lần sync đầu được gỡ 1 lần/mã;
# cùng một (Team, mã) bị gỡ từ 2 lần trở lên trong 1 giờ là lỗi gỡ/gắn lặp.
rep=$(psql_ro "$CRM_C" "$CRM_DB" <<'SQL'
BEGIN READ ONLY;
SELECT count(*) FILTER (WHERE n >= 2), coalesce(sum(n), 0) FROM (
  SELECT count(*) n FROM crm_domain_audit WHERE action = 'ads_code_erp_removed' AND created_at > now() - interval '1 hour'
  GROUP BY before->>'team', before->>'code') s;
COMMIT;
SQL
)
IFS=$'	' read -r repeated removed <<<"$(grep -v '^BEGIN\|^COMMIT' <<<"$rep")"
[[ ${repeated:-x} == 0 ]] && ok "gỡ $removed lần, không mã nào bị gỡ lặp"   || bad "${repeated:-?} mã bị gỡ từ 2 lần trở lên trong 1 giờ (tổng gỡ ${removed:-?})"

echo "== 8. Chứng chỉ cấu hình Facebook chỉ ở chỗ như trước khi đổi"
for c in $(docker ps --filter "label=com.docker.compose.project=$P" --format '{{.Names}}' | sort); do
  docker inspect --format '{{.Name}}{{range .Mounts}} {{.Source}}{{end}}' "$c" | grep -q facebook-config-tls && echo "${c#$P-}" || true
done > "$OUT/config-tls-after.txt"
if diff -q "$OUT/config-tls.txt" "$OUT/config-tls-after.txt" >/dev/null; then
  ok "giống trước khi đổi: $(tr '\n' ' ' < "$OUT/config-tls-after.txt")"
else
  bad "khác trước khi đổi: trước [$(tr '\n' ' ' < "$OUT/config-tls.txt")] sau [$(tr '\n' ' ' < "$OUT/config-tls-after.txt")]"
fi

echo; [[ $FAIL == 0 ]] && echo "Kết quả: không có điểm hỏng" || echo "Kết quả: CÓ điểm hỏng (✗), xem ở trên"
exit $FAIL
