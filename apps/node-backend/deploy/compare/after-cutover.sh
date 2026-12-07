# Theo dõi sau đổi bản: CSDL CRM Node trên prod. Chỉ SELECT. Dùng: C=mrerp-prod-crm-db-1 DB=mrecrm_node bash after.sh
C=${C:-mrerp-prod-crm-db-1}; DB=${DB:-mrecrm_node}; u=$(docker exec $C printenv POSTGRES_USER)
docker exec -i $C psql -U $u -d $DB -At -F ' ' <<'SQL' | sed "s/^/$(date +%H:%M) /"
SELECT 'inbox chờ/nhận:', (SELECT count(*) FROM crm_domain_webcakewebhookinbox WHERE state='pending'), (SELECT count(*) FROM crm_domain_webcakewebhookinbox WHERE state='accepted'),
 '| đơn T12/nguồn:', (SELECT count(*) FROM crm_domain_webcakereportorder WHERE date >= '2026-12-01'), (SELECT count(*) FROM crm_domain_webcakesourceorder),
 '| FB ngày/dòng:', (SELECT count(DISTINCT date) FROM crm_domain_campaignday WHERE date >= '2026-12-01'), (SELECT count(*) FROM crm_domain_campaignday WHERE date >= '2026-12-01'),
 '| GG ngày/dòng:', (SELECT count(DISTINCT date) FROM crm_domain_googleadscampaignday WHERE date >= '2026-12-01'), (SELECT count(*) FROM crm_domain_googleadscampaignday WHERE date >= '2026-12-01'),
 '| mã Ads/gỡ 10p:', (SELECT count(*) FROM crm_domain_adscodealias), (SELECT count(*) FROM crm_domain_audit WHERE action='ads_code_erp_removed' AND created_at > now() - interval '10 minutes');
SQL
