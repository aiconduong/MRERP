#!/usr/bin/env bash
# So số CRM tháng 12 (01/12 → hôm qua) giữa prod (Django) và nháp Node. Chỉ SELECT, chỉ in uuid Team, ngày và số.
set -euo pipefail
LAST=${LAST:-$(date -d yesterday +%F)}
q() { # $1 container
  local u d
  u=$(docker exec "$1" printenv POSTGRES_USER); d=$(docker exec "$1" printenv POSTGRES_DB)
  docker exec -i "$1" psql -U "$u" -d "$d" -At -F $'\t' -v ON_ERROR_STOP=1 <<SQL
BEGIN READ ONLY;
SELECT 'orders', b.team_uuid, o.date, o.state, count(*), coalesce(sum(o.amount),0)
  FROM crm_domain_webcakereportorder o JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
  WHERE o.date BETWEEN '2026-12-01' AND '$LAST' GROUP BY 2,3,4;
SELECT 'fb', team_uuid, date, '', count(*), coalesce(sum(spend),0) FROM crm_domain_campaignday
  WHERE date BETWEEN '2026-12-01' AND '$LAST' GROUP BY 2,3;
SELECT 'gg', account_id::text, date, '', count(*), coalesce(sum(cost_micros),0) FROM crm_domain_googleadscampaignday
  WHERE date BETWEEN '2026-12-01' AND '$LAST' GROUP BY 2,3;
SELECT 'adcost', team_uuid, date, platform, count(*), coalesce(sum(amount),0) FROM crm_domain_adcost
  WHERE date BETWEEN '2026-12-01' AND '$LAST' GROUP BY 2,3,4;
SELECT 'source', organization_id::text, (source_created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, platform, count(*), coalesce(sum(amount),0)
  FROM crm_domain_webcakesourceorder WHERE source_created_at >= '2026-12-01' AND source_created_at < '$LAST'::date + 1 GROUP BY 2,3,4;
COMMIT;
SQL
}
q mrerp-prod-crm-db-1 > /tmp/dec-prod.tsv
q node-rehearse-crm-db > /tmp/dec-node.tsv
wc -l /tmp/dec-prod.tsv /tmp/dec-node.tsv
