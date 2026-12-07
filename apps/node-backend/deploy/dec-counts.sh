# Dùng chung cho snapshot.sh và check.sh (source, không chạy riêng). Chỉ SELECT trong giao dịch READ ONLY.
# Mỗi dòng in ra 6 cột TSV: loại, khóa, ngày, nhóm, số dòng, tổng (cùng định dạng diff.py).
# Chỉ in uuid Team, ngày và số: không tên, không số điện thoại.

# psql_ro <container> <database> : chạy SQL từ stdin bằng user của container, chỉ đọc.
psql_ro() {
  local u; u=$(docker exec "$1" printenv POSTGRES_USER)
  docker exec -i "$1" psql -U "$u" -d "$2" -At -F $'\t' -v ON_ERROR_STOP=1
}

# crm_counts <container> <database> <ngày cuối YYYY-MM-DD>
crm_counts() {
  psql_ro "$1" "$2" <<SQL
BEGIN READ ONLY;
SELECT 'orders', b.team_uuid, o.date, o.state, count(*), coalesce(sum(o.amount),0)
  FROM crm_domain_webcakereportorder o JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
  WHERE o.date BETWEEN '2026-12-01' AND '$3' GROUP BY 2,3,4;
SELECT 'fb', team_uuid, date, '', count(*), coalesce(sum(spend),0) FROM crm_domain_campaignday
  WHERE date BETWEEN '2026-12-01' AND '$3' GROUP BY 2,3;
SELECT 'gg', account_id::text, date, '', count(*), coalesce(sum(cost_micros),0) FROM crm_domain_googleadscampaignday
  WHERE date BETWEEN '2026-12-01' AND '$3' GROUP BY 2,3;
SELECT 'adcost', team_uuid, date, platform, count(*), coalesce(sum(amount),0) FROM crm_domain_adcost
  WHERE date BETWEEN '2026-12-01' AND '$3' GROUP BY 2,3,4;
SELECT 'source', organization_id::text, (source_created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, platform, count(*), coalesce(sum(amount),0)
  FROM crm_domain_webcakesourceorder WHERE source_created_at >= '2026-12-01' AND source_created_at < '$3'::date + 1 GROUP BY 2,3,4;
SELECT 'adsalias', team_uuid, '', '', count(*), 0 FROM crm_domain_adscodealias GROUP BY 2;
COMMIT;
SQL
}

# erp_counts <container> <database> : nhân sự theo Team × trạng thái; cột tổng là số người có mã Ads.
erp_counts() {
  psql_ro "$1" "$2" <<SQL
BEGIN READ ONLY;
SELECT 'staff', coalesce(team_id::text, '-'), '', employment_status, count(*), count(*) FILTER (WHERE ads_code <> '')
  FROM people_domain_employee GROUP BY 2,4;
COMMIT;
SQL
}
