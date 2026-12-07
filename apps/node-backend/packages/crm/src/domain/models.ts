// crm_domain/models.py: every CRM model as an interface (columns exactly as in schema/crm.sql, prod),
// its table name, the Django-side defaults (not in the database) and the choices constants.
// Numeric/date/timestamp columns arrive as Postgres text (see core db.ts); jsonb as parsed JSON.
// Generated from models.py + schema/crm.sql (scratchpad gen.py) then hand-checked; keep column order.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, now } from '@mrerp/core'

export interface SalesExchangeRate {
  id: number
  team_uuid: string
  month: string
  rate: string // numeric(12,4)
  version: number
  updated_at: string // timestamptz
  unit: string
  usd_rate: string | null // numeric(12,4)
  rates: any
}
export const SalesExchangeRate_table = 'crm_domain_salesexchangerate'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const SalesExchangeRate_defaults = (): Partial<SalesExchangeRate> => ({ month: '', rate: '398', version: 0, updated_at: now(), unit: '', rates: {} }) as any

/** Header notice only (target and ADS %); never used in any report calculation. */
export interface SalesMonthTarget {
  id: number
  team_uuid: string
  month: string
  target: string // numeric(16,0)
  ads_percent: string // numeric(5,2)
  version: number
  updated_at: string // timestamptz
}
export const SalesMonthTarget_table = 'crm_domain_salesmonthtarget'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const SalesMonthTarget_defaults = (): Partial<SalesMonthTarget> => ({ month: '', target: '0', ads_percent: '0', version: 0, updated_at: now() }) as any

export interface ReportPublication {
  id: number
  key: string
  month: string
  created_at: string // timestamptz
}
export const ReportPublication_table = 'crm_domain_reportpublication'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const ReportPublication_defaults = (): Partial<ReportPublication> => ({ key: '', month: '', created_at: now() }) as any

export interface CampaignConnection {
  uuid: string
  team_uuid: string
  revision: number
  updated_at: string // timestamptz
  source_id: string
  source_revision: string
  listed: any | null
}
export const CampaignConnection_table = 'crm_domain_campaignconnection'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CampaignConnection_defaults = (): Partial<CampaignConnection> => ({ uuid: randomUUID(), revision: 1, updated_at: now(), source_id: 'legacy', source_revision: '' }) as any

/** ADR-0124 (user 02/12/2026): a Team with its own token (Token 1 = the connection's source) may add more
 * tokens, one per Business Manager. Each is its own reader source file; CRM keeps only its revision. */
export interface CampaignToken {
  uuid: string
  source_id: string
  source_revision: string
  listed: any | null
  created_at: string // timestamptz
  created_by: string | null
  connection_id: string
}
export const CampaignToken_table = 'crm_domain_campaigntoken'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CampaignToken_defaults = (): Partial<CampaignToken> => ({ uuid: randomUUID(), source_id: '', source_revision: '', created_at: now() }) as any

export interface CampaignAccount {
  uuid: string
  account_id: string
  name: string
  currency: string
  timezone: string
  available: boolean
  connection_id: string
  token_id: string | null
}
export const CampaignAccount_table = 'crm_domain_campaignaccount'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CampaignAccount_defaults = (): Partial<CampaignAccount> => ({ uuid: randomUUID(), account_id: '', name: '', currency: '', timezone: '', available: true }) as any

export interface CampaignReset {
  uuid: string
  revision: number
  actor_uuid: string
  date_from: string // date
  date_to: string // date
  created_at: string // timestamptz
  fetched_at: string | null // timestamptz
  finished_at: string | null // timestamptz
  status: string
  error_code: string
  payload: any
  resolved: any
  currency: string
  timezone: string
  account_id: string
  source_revision: string
  retry_at: string | null // timestamptz
  insights_only: boolean
  lead_query: any
}
export const CampaignReset_table = 'crm_domain_campaignreset'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CampaignReset_defaults = (): Partial<CampaignReset> => ({ uuid: randomUUID(), created_at: now(), status: 'queued', error_code: '', payload: {}, resolved: [], currency: '', timezone: '', source_revision: '', insights_only: false, lead_query: {} }) as any

export interface CampaignCollection {
  uuid: string
  actor_uuid: string
  revision: number
  source_revision: string
  date_from: string // date
  date_to: string // date
  status: string
  created_at: string // timestamptz
  updated_at: string // timestamptz
  retry_at: string | null // timestamptz
  lease_until: string | null // timestamptz
  lease_id: string | null
  error_code: string
  connection_id: string
  selective: boolean
  telemetry: any
}
export const CampaignCollection_table = 'crm_domain_campaigncollection'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CampaignCollection_defaults = (): Partial<CampaignCollection> => ({ uuid: randomUUID(), source_revision: '', status: 'collecting', created_at: now(), updated_at: now(), error_code: '', selective: false, telemetry: {} }) as any

export interface CampaignCollectionItem {
  id: number
  date_to: string // date
  attempts: number
  account_id: string
  collection_id: string
  job_id: string | null
  date_from: string | null // date
  priority: number
  evidence: any
}
export const CampaignCollectionItem_table = 'crm_domain_campaigncollectionitem'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CampaignCollectionItem_defaults = (): Partial<CampaignCollectionItem> => ({ attempts: 0, priority: 0, evidence: {} }) as any

export interface CampaignSchedule {
  connection_id: string
  enabled: boolean
  run_at: string // time
  actor_uuid: string
  next_run_at: string | null // timestamptz
  last_run_at: string | null // timestamptz
  state: string
  version: number
  collection_id: string | null
  mode: string
  last_success_at: string | null // timestamptz
  last_fetched_at: string | null // timestamptz
  error_code: string
  collection_kind: string
  priority_from: string | null // date
  priority_to: string | null // date
  deferred_collection_id: string | null
}
export const CampaignSchedule_table = 'crm_domain_campaignschedule'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CampaignSchedule_defaults = (): Partial<CampaignSchedule> => ({ enabled: false, run_at: '02:00', state: 'disabled', version: 1, mode: 'daily', error_code: '', collection_kind: 'recent' }) as any
export const CampaignSchedule_MODE_CHOICES = { daily: 'Daily', interval: 'Every 30 minutes', selective: 'Five daily slots' } as const

export interface CampaignRecognition {
  id: number
  account_id: string
  campaign_id: string
  history: any
  observations: any
}
export const CampaignRecognition_table = 'crm_domain_campaignrecognition'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CampaignRecognition_defaults = (): Partial<CampaignRecognition> => ({ account_id: '', campaign_id: '', history: [], observations: [] }) as any

export interface CampaignCoverage {
  id: number
  date: string // date
  account_id: string
  reset_id: string
}
export const CampaignCoverage_table = 'crm_domain_campaigncoverage'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CampaignCoverage_defaults = (): Partial<CampaignCoverage> => ({  }) as any

/** A complete account/day read, published for only one employee. */
export interface EmployeeCampaignCoverage {
  id: number
  date: string // date
  employee_uuid: string
  account_id: string
  reset_id: string
}
export const EmployeeCampaignCoverage_table = 'crm_domain_employeecampaigncoverage'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const EmployeeCampaignCoverage_defaults = (): Partial<EmployeeCampaignCoverage> => ({  }) as any

export interface CampaignDay {
  id: number
  campaign_id: string
  name: string
  source_status: string
  date: string // date
  spend: string // numeric(24,6)
  employee_uuid: string | null
  team_uuid: string | null
  employee_name: string
  employee_code: string
  basis: string
  reset_id: string
  website_leads: string | null // numeric(24,6)
}
export const CampaignDay_table = 'crm_domain_campaignday'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CampaignDay_defaults = (): Partial<CampaignDay> => ({ campaign_id: '', name: '', source_status: '', employee_name: '', employee_code: '', basis: '' }) as any

export interface Order {
  uuid: string
  code: string
  team_uuid: string
  team_name: string
  employee_uuid: string | null
  employee_name: string
  date: string // date
  version: number
  updated_at: string // timestamptz
  source: string
  customer_name: string
  customer_phone: string
  customer_address: string
  processing: string
  delivery: string
  payment: string
  waybill: string
  carrier: string
  cod_due: string | null // numeric(18,2)
  value: string | null // numeric(18,2)
}
export const Order_table = 'crm_domain_order'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const Order_defaults = (): Partial<Order> => ({ uuid: randomUUID(), code: '', team_name: '', employee_name: '', version: 1, updated_at: now(), source: '', customer_name: '', customer_phone: '', customer_address: '', processing: '', delivery: '', payment: '', waybill: '', carrier: '' }) as any

export interface OrderLine {
  id: number
  code: string
  product: string
  quantity: string | null // numeric(12,2)
  unit_price: string | null // numeric(18,2)
  order_id: string
}
export const OrderLine_table = 'crm_domain_orderline'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const OrderLine_defaults = (): Partial<OrderLine> => ({ code: '', product: '' }) as any

export interface PerformanceSummary {
  uuid: string
  code: string
  team_uuid: string
  team_name: string
  employee_uuid: string | null
  employee_name: string
  date: string // date
  version: number
  updated_at: string // timestamptz
  employee_code: string
  personal_sales: string | null // numeric(18,2)
  clearance_target: string | null // numeric(18,2)
  clearance_sales: string | null // numeric(18,2)
  clearance_profit: string | null // numeric(18,2)
  clearance_cost: string | null // numeric(18,2)
  confirmed_at: string | null // timestamptz
  confirmed_by: string | null
  confirmed_name: string
  source_batch_id: string | null
}
export const PerformanceSummary_table = 'crm_domain_performancesummary'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const PerformanceSummary_defaults = (): Partial<PerformanceSummary> => ({ uuid: randomUUID(), code: '', team_name: '', employee_name: '', version: 1, updated_at: now(), employee_code: '', confirmed_name: '' }) as any

export interface AdCost {
  uuid: string
  code: string
  team_uuid: string
  team_name: string
  employee_uuid: string | null
  employee_name: string
  date: string // date
  version: number
  updated_at: string // timestamptz
  platform: string
  account: string
  amount: string // numeric(18,2)
  note: string
}
export const AdCost_table = 'crm_domain_adcost'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const AdCost_defaults = (): Partial<AdCost> => ({ uuid: randomUUID(), code: '', team_name: '', employee_name: '', version: 1, updated_at: now(), platform: '', account: '', note: '' }) as any

export interface Settlement {
  uuid: string
  code: string
  period: string
  carrier: string
  waybill: string
  date: string | null // date
  collected: string | null // numeric(18,2)
  shipping_fee: string | null // numeric(18,2)
  storage_fee: string | null // numeric(18,2)
  return_fee: string | null // numeric(18,2)
  other_fee: string | null // numeric(18,2)
  received: string | null // numeric(18,2)
  confirmed_at: string | null // timestamptz
  confirmed_by: string | null
  version: number
  updated_at: string // timestamptz
  order_id: string | null
}
export const Settlement_table = 'crm_domain_settlement'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const Settlement_defaults = (): Partial<Settlement> => ({ uuid: randomUUID(), code: '', period: '', carrier: '', waybill: '', version: 1, updated_at: now() }) as any

export interface ImportBatch {
  uuid: string
  kind: string
  actor_uuid: string
  filename: string
  storage_key: string
  sha256: string
  created_at: string // timestamptz
  expires_at: string // timestamptz
  purged_at: string | null // timestamptz
  rows: any
  errors: any
  baseline: any
  team_uuids: any
  committed_at: string | null // timestamptz
  version: number
  result: any
}
export const ImportBatch_table = 'crm_domain_importbatch'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const ImportBatch_defaults = (): Partial<ImportBatch> => ({ uuid: randomUUID(), kind: '', filename: '', storage_key: '', sha256: '', created_at: now(), rows: [], errors: [], baseline: {}, team_uuids: [], version: 1, result: {} }) as any

export interface CompanyOrderSource {
  uuid: string
  fingerprint: string
  duplicate_key: string
  row_number: number
  team_uuid: string
  employee_uuid: string
  date: string // date
  row: any
  state: string
  version: number
  resolved_by: string | null
  resolved_at: string | null // timestamptz
  reason: string
  batch_id: string
  order_id: string | null
  pricing: any
}
export const CompanyOrderSource_table = 'crm_domain_companyordersource'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CompanyOrderSource_defaults = (): Partial<CompanyOrderSource> => ({ uuid: randomUUID(), fingerprint: '', duplicate_key: '', row: {}, state: 'pending', version: 1, reason: '', pricing: {} }) as any

export interface Audit {
  uuid: string
  actor_uuid: string
  action: string
  kind: string
  object_uuid: string
  before: any
  after: any
  reason: string
  created_at: string // timestamptz
}
export const Audit_table = 'crm_domain_audit'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const Audit_defaults = (): Partial<Audit> => ({ uuid: randomUUID(), action: '', kind: '', before: {}, after: {}, reason: '', created_at: now() }) as any

/** One atomic published aggregate per business Team/day. No customer records. */
export interface SheetDay {
  id: number
  team_uuid: string
  date: string // date
  people: any
  batch_id: string
}
export const SheetDay_table = 'crm_domain_sheetday'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const SheetDay_defaults = (): Partial<SheetDay> => ({ people: [] }) as any

/** Read-only imported CHI PHÍ detail; never replaces confirmed SheetDay totals. */
export interface SheetCostSnapshot {
  uuid: string
  team_uuid: string
  source: string
  sha256: string
  observed_at: string // timestamptz
  created_at: string // timestamptz
  rows: any
}
export const SheetCostSnapshot_table = 'crm_domain_sheetcostsnapshot'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const SheetCostSnapshot_defaults = (): Partial<SheetCostSnapshot> => ({ uuid: randomUUID(), source: '', sha256: '', created_at: now(), rows: [] }) as any

export interface WriteLock {
  id: number
}
export const WriteLock_table = 'crm_domain_writelock'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WriteLock_defaults = (): Partial<WriteLock> => ({ id: 1 }) as any

export interface FacebookAccount {
  id: string
  name: string
  currency: string
  timezone: string
  available: boolean
  checked_at: string // timestamptz
}
export const FacebookAccount_table = 'crm_domain_facebookaccount'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const FacebookAccount_defaults = (): Partial<FacebookAccount> => ({ name: '', currency: '', timezone: '', available: true, checked_at: now() }) as any

export interface FacebookFetch {
  uuid: string
  account_name: string
  currency: string
  timezone: string
  date_from: string // date
  date_to: string // date
  actor_uuid: string
  status: string
  created_at: string // timestamptz
  finished_at: string | null // timestamptz
  error_code: string
  total: string | null // numeric(24,6)
  row_count: number
  api_version: string
  account_id: string
  source_revision: string
}
export const FacebookFetch_table = 'crm_domain_facebookfetch'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const FacebookFetch_defaults = (): Partial<FacebookFetch> => ({ uuid: randomUUID(), account_name: '', currency: '', timezone: '', status: 'queued', created_at: now(), error_code: '', row_count: 0, api_version: 'v26.0', source_revision: '' }) as any

export interface FacebookRow {
  id: number
  campaign_id: string
  campaign_name: string
  date: string // date
  spend: string // numeric(24,6)
  fetch_id: string
}
export const FacebookRow_table = 'crm_domain_facebookrow'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const FacebookRow_defaults = (): Partial<FacebookRow> => ({ campaign_id: '', campaign_name: '' }) as any

export interface CpqcPolicy {
  uuid: string
  team_uuid: string
  actor_uuid: string
  date_from: string // date
  date_to: string // date
  rules: any
  evidence: string
  inventory_complete: boolean
  baseline: string
  preview: any
  created_at: string // timestamptz
  committed_at: string | null // timestamptz
}
export const CpqcPolicy_table = 'crm_domain_cpqcpolicy'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const CpqcPolicy_defaults = (): Partial<CpqcPolicy> => ({ uuid: randomUUID(), evidence: '', inventory_complete: false, baseline: '', preview: {}, created_at: now() }) as any

/** Isolated test ledger. Never counted as a business Order or SheetDay. */
export interface WebcakeTestReceipt {
  uuid: string
  page_id: string
  source_id: string
  payload_hash: string
  phone_hash: string
  employee_uuid: string
  team_uuid: string
  date: string // date
  state: string
  amount: string // numeric(18,2)
  received_at: string // timestamptz
  attempts: number
  business_hash: string
  evidence: any
  last_received_at: string | null // timestamptz
  last_trace_id: string
  next_attempt_at: string | null // timestamptz
  reason: string
  receive_count: number
  rule_version: number
  source_status: string
}
export const WebcakeTestReceipt_table = 'crm_domain_webcaketestreceipt'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeTestReceipt_defaults = (): Partial<WebcakeTestReceipt> => ({ uuid: randomUUID(), page_id: '', source_id: '', payload_hash: '', phone_hash: '', state: '', received_at: now(), attempts: 0, business_hash: '', evidence: {}, last_trace_id: '', reason: 'legacy_evidence_missing', receive_count: 1, rule_version: 0, source_status: '' }) as any

/** Explicit, resumable history reconciliation; rows are private staging. */
export interface WebcakeHistoryRun {
  uuid: string
  team_uuid: string
  actor_uuid: string
  organization_id: string
  date_from: string // date
  until: string // timestamptz
  state: string
  error_code: string
  credential_revision: string
  next_page: number
  expected: number | null
  rows: any
  results: any
  import_cursor: number
  created_at: string // timestamptz
  updated_at: string // timestamptz
  display_ids: any
  page_counts: any | null
  page_cursor: number
  page_ids: any
  page_seen: any
}
export const WebcakeHistoryRun_table = 'crm_domain_webcakehistoryrun'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeHistoryRun_defaults = (): Partial<WebcakeHistoryRun> => ({ uuid: randomUUID(), organization_id: '', state: 'queued', error_code: '', credential_revision: '', next_page: 1, rows: [], results: [], import_cursor: 0, created_at: now(), updated_at: now(), display_ids: [], page_cursor: 0, page_ids: [], page_seen: {} }) as any

/** ADR-0111 (28/11): a Team reads its LadiPage orders from Pancake POS. The account key lives in a private file
 * (POS_KEYS_DIR), never in the database. Orders created from the day the key is saved count (user 28/11). */
export interface PosConnection {
  team_uuid: string
  key_hint: string
  key_revision: string
  key_saved_at: string | null // timestamptz
  shops_revision: string
  shops_seen: any
  only_ladipage: boolean
  field_map: any
  confirmed_at: string | null // timestamptz
  preview: any
  note_fields: any
  last_error: string
  updated_by: string | null
  updated_at: string // timestamptz
}
export const PosConnection_table = 'crm_domain_posconnection'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const PosConnection_defaults = (): Partial<PosConnection> => ({ key_hint: '', key_revision: '', shops_revision: '', shops_seen: [], only_ladipage: true, field_map: {}, preview: [], note_fields: [], last_error: '', updated_at: now() }) as any

/** One Pancake POS shop; it belongs to one Team at most (ADR-0111). */
export interface PosShop {
  shop_id: string
  team_uuid: string | null
  name: string
  currency: string
  enabled: boolean
  cursor_until: string | null // timestamptz
  last_started_at: string | null // timestamptz
  last_ok_at: string | null // timestamptz
  last_error: string
  orders_seen: number
  updated_at: string // timestamptz
  key_id: string | null
}
export const PosShop_table = 'crm_domain_posshop'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const PosShop_defaults = (): Partial<PosShop> => ({ name: '', currency: '', enabled: false, last_error: '', orders_seen: 0, updated_at: now() }) as any

/** User 01/12/2026: a Team may paste several Pancake POS account keys ("Thái 1", "Thái 2"); none overwrites
 * another. The key itself is a private file named after `uuid` (POS_KEYS_DIR), never in the database. The first
 * key of a Team keeps uuid = team_uuid, so the key saved before 01/12 (file <team>.json) needs no move. */
export interface PosKey {
  uuid: string
  team_uuid: string
  key_hint: string
  key_revision: string
  key_saved_at: string | null // timestamptz
  shops_revision: string
  shops_seen: any
  counts_from: string | null // timestamptz
  last_error: string
  created_at: string // timestamptz
}
export const PosKey_table = 'crm_domain_poskey'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const PosKey_defaults = (): Partial<PosKey> => ({ key_hint: '', key_revision: '', shops_revision: '', shops_seen: [], last_error: '', created_at: now() }) as any

/** ADR-0107 (26/11): a Team's real Webcake workspace and the switch for reading orders of every page.
 * The read key lives in a private file (WEBCAKE_SWEEP_KEYS_DIR), never in the database. */
export interface WebcakeWorkspaceSweep {
  team_uuid: string
  webcake_org_id: string
  enabled: boolean
  key_hint: string
  key_revision: string
  key_saved_at: string | null // timestamptz
  page_counts: any
  last_until: string | null // timestamptz
  last_ok_at: string | null // timestamptz
  last_error: string
  pages_seen: number
  orders_added_on: string | null // date
  orders_added: number
  updated_by: string | null
  updated_at: string // timestamptz
}
export const WebcakeWorkspaceSweep_table = 'crm_domain_webcakeworkspacesweep'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeWorkspaceSweep_defaults = (): Partial<WebcakeWorkspaceSweep> => ({ webcake_org_id: '', enabled: false, key_hint: '', key_revision: '', page_counts: {}, last_error: '', pages_seen: 0, orders_added: 0, updated_at: now() }) as any

/** Read-only source manifests and scoped completeness evidence, never money. */
export interface WebcakeSalesReconciliation {
  uuid: string
  team_uuid: string
  actor_uuid: string
  organization_id: string
  date_from: string // date
  until: string // timestamptz
  credential_revision: string
  scope: any
  state: string
  error_code: string
  next_page: number
  expected: number | null
  rows: any
  verification: any
  evidence: any
  created_at: string // timestamptz
  updated_at: string // timestamptz
}
export const WebcakeSalesReconciliation_table = 'crm_domain_webcakesalesreconciliation'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeSalesReconciliation_defaults = (): Partial<WebcakeSalesReconciliation> => ({ uuid: randomUUID(), organization_id: '', credential_revision: '', scope: [], state: 'queued', error_code: '', next_page: 1, rows: [], verification: [], evidence: {}, created_at: now(), updated_at: now() }) as any

export interface WebcakeSyncState {
  organization_id: string
  credential_revision: string
  state: string
  error_code: string
  last_success_at: string | null // timestamptz
  next_run_at: string | null // timestamptz
  failures: number
  source_count: number
}
export const WebcakeSyncState_table = 'crm_domain_webcakesyncstate'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeSyncState_defaults = (): Partial<WebcakeSyncState> => ({ credential_revision: '', state: 'pending', error_code: '', failures: 0, source_count: 0 }) as any

export interface WebcakeSourceOrder {
  id: number
  organization_id: string
  source_id: string
  display_id: string
  page_name: string
  source_created_at: string // timestamptz
  source_updated_at: string // timestamptz
  amount: string | null // numeric(24,6)
  currency: string
  known_test: boolean
  details: any
  last_seen_at: string // timestamptz
  platform: string
}
export const WebcakeSourceOrder_table = 'crm_domain_webcakesourceorder'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeSourceOrder_defaults = (): Partial<WebcakeSourceOrder> => ({ organization_id: '', display_id: '', page_name: '', currency: '', known_test: false, details: {}, platform: '' }) as any

export interface WebcakeReportBinding {
  id: number
  organization_id: string
  page_id: string
  employee_uuid: string
  team_uuid: string
  employee_code: string
  date_from: string // date
  new_orders_from: string // timestamptz
  price_mode: string
  amount: string | null // numeric(18,2)
  currency: string
  reporting_enabled: boolean
  attribution_key: string
}
export const WebcakeReportBinding_table = 'crm_domain_webcakereportbinding'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeReportBinding_defaults = (): Partial<WebcakeReportBinding> => ({ organization_id: '', employee_code: '', price_mode: '', currency: '', reporting_enabled: true, attribution_key: '' }) as any

export interface WebcakeReportOrder {
  id: number
  date: string // date
  state: string
  reason: string
  amount: string | null // numeric(18,2)
  currency: string
  business_hash: string
  revision: number
  updated_at: string // timestamptz
  binding_id: number
  source_id: number
  order_id: string | null
}
export const WebcakeReportOrder_table = 'crm_domain_webcakereportorder'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeReportOrder_defaults = (): Partial<WebcakeReportOrder> => ({ state: '', reason: '', currency: '', business_hash: '', revision: 1, updated_at: now() }) as any

/** Durable page-scoped delivery; retries never increment report totals. */
export interface WebcakeWebhookInbox {
  uuid: string
  organization_id: string
  page_id: string
  display_id: string
  payload: any
  payload_hash: string
  config_hash: string
  state: string
  reason: string
  receive_count: number
  attempts: number
  next_attempt_at: string | null // timestamptz
  received_at: string // timestamptz
  last_received_at: string // timestamptz
  processed_at: string | null // timestamptz
  last_trace_id: string
  blacklist_version: number | null
  duplicate_group: string
  employee_uuid: string | null
  normalized_phone: string
  product: string
  review_decision: string
  review_version: number
  source_day: string | null // date
  team_uuid: string | null
  normalized: any
  attribution: any
  attribution_decision: any
  platform: string
}
export const WebcakeWebhookInbox_table = 'crm_domain_webcakewebhookinbox'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeWebhookInbox_defaults = (): Partial<WebcakeWebhookInbox> => ({ uuid: randomUUID(), organization_id: '', display_id: '', payload: {}, payload_hash: '', config_hash: '', state: 'pending', reason: 'received', receive_count: 1, attempts: 0, received_at: now(), last_trace_id: '', duplicate_group: '', normalized_phone: '', product: '', review_decision: '', review_version: 1, normalized: {}, attribution: {}, attribution_decision: {}, platform: '' }) as any

/** ADR-0105: one Webcake delivery the CRM refused (too large, bad key, invalid). Summary only, no customer data. */
export interface WebcakeDeliveryRejection {
  uuid: string
  reason: string
  http_status: number
  code: string
  size: number
  page_id: string | null
  display_id: string
  placed_at: string
  organization_id: string
  team_uuid: string | null
  trace_id: string
  source: string
  attempts: number
  first_seen_at: string // timestamptz
  last_seen_at: string // timestamptz
  ads_code: string
  location: string
  ad_id: string
  campaign_id: string
  key_hint: string
  key_config: string
  fields: any
}
export const WebcakeDeliveryRejection_table = 'crm_domain_webcakedeliveryrejection'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeDeliveryRejection_defaults = (): Partial<WebcakeDeliveryRejection> => ({ uuid: randomUUID(), reason: '', code: '', size: 0, display_id: '', placed_at: '', organization_id: '', trace_id: '', source: '', attempts: 1, ads_code: '', location: '', ad_id: '', campaign_id: '', key_hint: '', key_config: '', fields: [] }) as any

/** ADR-0105 (23/11): display name of a Webcake workspace (Webcake only sends its numeric ID). Set by the CEO. */
export interface WebcakeWorkspace {
  organization_id: string
  name: string
  updated_by: string | null
  updated_at: string // timestamptz
}
export const WebcakeWorkspace_table = 'crm_domain_webcakeworkspace'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeWorkspace_defaults = (): Partial<WebcakeWorkspace> => ({ name: '', updated_at: now() }) as any

export interface WebcakeDeliveryEvidence {
  id: number
  payload_hash: string
  payload: any
  received_at: string // timestamptz
  receipt_id: string
}
export const WebcakeDeliveryEvidence_table = 'crm_domain_webcakedeliveryevidence'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeDeliveryEvidence_defaults = (): Partial<WebcakeDeliveryEvidence> => ({ payload_hash: '', payload: {}, received_at: now() }) as any

export interface WebcakeAdsIdentity {
  key: string
  evidence: any
  expires_at: string // timestamptz
}
export const WebcakeAdsIdentity_table = 'crm_domain_webcakeadsidentity'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeAdsIdentity_defaults = (): Partial<WebcakeAdsIdentity> => ({ evidence: {} }) as any

export interface WebcakeReviewBatch {
  uuid: string
  actor_uuid: string
  request_hash: string
  result: any
  created_at: string // timestamptz
}
export const WebcakeReviewBatch_table = 'crm_domain_webcakereviewbatch'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeReviewBatch_defaults = (): Partial<WebcakeReviewBatch> => ({ request_hash: '', result: {}, created_at: now() }) as any

/** Namespaced order/group locks; unrelated deliveries never share a lock. */
export interface WebcakeLock {
  key: string
}
export const WebcakeLock_table = 'crm_domain_webcakelock'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeLock_defaults = (): Partial<WebcakeLock> => ({  }) as any

/** An employee-owned transport, independent of its secret and pages. */
export interface WebcakeEmployeeConnection {
  uuid: string
  key_digest: string
  enabled: boolean
  organization_id: string
  employee_uuid: string | null
  team_uuid: string
  policy: any
  created_at: string // timestamptz
}
export const WebcakeEmployeeConnection_table = 'crm_domain_webcakeemployeeconnection'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeEmployeeConnection_defaults = (): Partial<WebcakeEmployeeConnection> => ({ uuid: randomUUID(), key_digest: '', enabled: true, organization_id: '', policy: {}, created_at: now() }) as any

export interface WebcakeConnectedPage {
  page_id: string
  config: any
  name: string
  location: string
  created_at: string // timestamptz
  last_received_at: string // timestamptz
  connection_id: string
}
export const WebcakeConnectedPage_table = 'crm_domain_webcakeconnectedpage'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeConnectedPage_defaults = (): Partial<WebcakeConnectedPage> => ({ config: {}, name: '', location: '', created_at: now(), last_received_at: now() }) as any

/** Credential independent of employee ownership and historical report bindings. */
export interface WebcakeApiConfiguration {
  uuid: string
  scope: string
  name: string
  key_digest: string
  version: number
  request_id: string
  created_by: string
  date_from: string // date
  deleted_at: string | null // timestamptz
  created_at: string // timestamptz
  anchor_id: string
}
export const WebcakeApiConfiguration_table = 'crm_domain_webcakeapiconfiguration'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeApiConfiguration_defaults = (): Partial<WebcakeApiConfiguration> => ({ uuid: randomUUID(), scope: '', name: '', key_digest: '', version: 1, created_at: now() }) as any
export const WebcakeApiConfiguration_SCOPE_CHOICES = { personal: 'Personal', team: 'Team' } as const

export interface WebcakePageApiEvidence {
  id: number
  configuration_id: string
  first_received_at: string // timestamptz
  last_received_at: string // timestamptz
  receipt_count: number
  page_id: string
}
export const WebcakePageApiEvidence_table = 'crm_domain_webcakepageapievidence'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakePageApiEvidence_defaults = (): Partial<WebcakePageApiEvidence> => ({ configuration_id: '', receipt_count: 1 }) as any

export interface WebcakeUnresolvedDelivery {
  uuid: string
  fingerprint: string
  payload: any
  reason: string
  receive_count: number
  received_at: string // timestamptz
  last_received_at: string // timestamptz
  connection_id: string
}
export const WebcakeUnresolvedDelivery_table = 'crm_domain_webcakeunresolveddelivery'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeUnresolvedDelivery_defaults = (): Partial<WebcakeUnresolvedDelivery> => ({ uuid: randomUUID(), fingerprint: '', payload: {}, reason: '', receive_count: 1, received_at: now(), last_received_at: now() }) as any

/** Reporting identity only; does not own pricing or order acceptance. */
export interface ProductReference {
  uuid: string
  team_uuid: string
  name: string
  name_key: string
  aliases: any
  version: number
  evidence: any
  updated_at: string // timestamptz
}
export const ProductReference_table = 'crm_domain_productreference'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const ProductReference_defaults = (): Partial<ProductReference> => ({ uuid: randomUUID(), name: '', name_key: '', aliases: [], version: 1, evidence: {}, updated_at: now() }) as any

export interface GoogleAdsConnection {
  uuid: string
  team_uuid: string
  source_id: string
  source_revision: string
  mcc_id: string
  identity: string
  version: number
  updated_at: string // timestamptz
  rate: string // numeric(18,6)
}
export const GoogleAdsConnection_table = 'crm_domain_googleadsconnection'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const GoogleAdsConnection_defaults = (): Partial<GoogleAdsConnection> => ({ uuid: randomUUID(), source_id: '', source_revision: '', mcc_id: '', identity: '', version: 1, updated_at: now(), rate: '400' }) as any

/** ADR-0096 (user 20/11/2026, direction A): a Team reads several MCCs with its one key. An MCC belongs to at
 * most one Team (unique), so no cost is counted twice; a removed MCC keeps its row (and its read history). */
export interface GoogleAdsMcc {
  uuid: string
  mcc_id: string
  name: string
  state: string
  checked_at: string | null // timestamptz
  added_at: string // timestamptz
  removed_at: string | null // timestamptz
  connection_id: string
}
export const GoogleAdsMcc_table = 'crm_domain_googleadsmcc'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const GoogleAdsMcc_defaults = (): Partial<GoogleAdsMcc> => ({ uuid: randomUUID(), mcc_id: '', name: '', state: 'ok', added_at: now() }) as any

/** ADR-0096 (user 20/11/2026): the Ads code a campaign name starts with (TULT, DONGNT…) -> an ERP employee of the
 * Team. User 26/11/2026 ("Đồng ý, làm đi"): each Team has its own code table, so two Teams may both use GIANG
 * for two different people; inside one Team a code belongs to one person. Used by GG and FB. */
export interface AdsCodeAlias {
  uuid: string
  team_uuid: string
  code: string
  employee_uuid: string
  created_by: string
  created_at: string // timestamptz
}
export const AdsCodeAlias_table = 'crm_domain_adscodealias'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const AdsCodeAlias_defaults = (): Partial<AdsCodeAlias> => ({ uuid: randomUUID(), code: '', created_at: now() }) as any

/** ADR-0118 (user 28/11/2026): a typo'd Ads code (THANHTT) counts as the right code (THANHNN) in its Team: GG/FB
 * costs and form orders, past and future. Matched on the code only, never on a name. One level: `right` is never
 * itself a corrected code. */
export interface AdsCodeFix {
  uuid: string
  team_uuid: string
  wrong: string
  right: string
  created_by: string
  created_at: string // timestamptz
}
export const AdsCodeFix_table = 'crm_domain_adscodefix'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const AdsCodeFix_defaults = (): Partial<AdsCodeFix> => ({ uuid: randomUUID(), wrong: '', right: '', created_at: now() }) as any

export interface GoogleAdsAccount {
  uuid: string
  customer_id: string
  name: string
  currency: string
  timezone: string
  manager: boolean
  status: string
  available: boolean
  connection_id: string
  mcc_id: string | null
}
export const GoogleAdsAccount_table = 'crm_domain_googleadsaccount'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const GoogleAdsAccount_defaults = (): Partial<GoogleAdsAccount> => ({ uuid: randomUUID(), customer_id: '', name: '', currency: '', timezone: '', manager: false, status: '', available: true }) as any

/** Preview snapshot: the last read of one account and day replaces the earlier one. */
export interface GoogleAdsCampaignDay {
  id: number
  campaign_id: string
  name: string
  status: string
  date: string // date
  cost_micros: number
  currency: string
  source_revision: string
  fetched_at: string // timestamptz
  account_id: string
}
export const GoogleAdsCampaignDay_table = 'crm_domain_googleadscampaignday'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const GoogleAdsCampaignDay_defaults = (): Partial<GoogleAdsCampaignDay> => ({ campaign_id: '', name: '', status: '', currency: '', source_revision: '' }) as any

/** ADR-0096: one read of one Google account over a date range (scheduled slot or manual preview).
 * A successful read replaces that account's days in the range; a failed one changes no cost row, so
 * missing data never becomes zero. Reports treat a day as observed only when an `ok` read covered it. */
export interface GoogleAdsSync {
  id: number
  kind: string
  slot: string | null // timestamptz
  date_from: string // date
  date_to: string // date
  state: string
  error_code: string
  operations: number
  rows: number
  started_at: string // timestamptz
  finished_at: string // timestamptz
  account_id: string
}
export const GoogleAdsSync_table = 'crm_domain_googleadssync'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const GoogleAdsSync_defaults = (): Partial<GoogleAdsSync> => ({ kind: '', state: '', error_code: '', operations: 0, rows: 0 }) as any

/** ADR-0112 (user 28/11/2026): an ad cost typed on the Quảng cáo table (agency, TikTok…). Counted in the person's
 * CPQC like a synced row. A foreign amount keeps the month rate used when it was saved. Soft delete keeps history. */
export interface ManualAdCost {
  uuid: string
  team_uuid: string
  employee_uuid: string
  date: string // date
  product: string
  amount: string // numeric(18,2)
  currency: string
  rate: string // numeric(18,6)
  amount_vnd: string // numeric(20,2)
  account_label: string
  note: string
  created_by: string
  created_at: string // timestamptz
  updated_by: string | null
  updated_at: string // timestamptz
  deleted_at: string | null // timestamptz
  version: number
}
export const ManualAdCost_table = 'crm_domain_manualadcost'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const ManualAdCost_defaults = (): Partial<ManualAdCost> => ({ uuid: randomUUID(), product: '', currency: 'VND', rate: '1', account_label: '', note: 'AGENCY', created_at: now(), updated_at: now(), version: 1 }) as any
export const ManualAdCost_NOTES = ['AGENCY', 'TIKTOK', 'GOOGLE', 'KHÁC'] as const

/** ADR-0119 (user 01/12/2026): the Team's company order Sheet (one tab per month), read only, to add orders that
 * Webcake made but never sent to the CRM (page without webhook, refused delivery). Webcake stays the main source. */
export interface WebcakeSheetSource {
  uuid: string
  team_uuid: string
  spreadsheet_id: string
  gid: string
  title: string
  enabled: boolean
  created_by: string
  created_at: string // timestamptz
  last_read_at: string | null // timestamptz
  last_ok_at: string | null // timestamptz
  last_error: string
  rows_seen: number
  added_on: string | null // date
  added_today: number
  kind: string
}
export const WebcakeSheetSource_table = 'crm_domain_webcakesheetsource'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const WebcakeSheetSource_defaults = (): Partial<WebcakeSheetSource> => ({ uuid: randomUUID(), spreadsheet_id: '', gid: '0', title: '', enabled: true, created_at: now(), last_error: '', rows_seen: 0, added_today: 0, kind: 'orders' }) as any
export const WebcakeSheetSource_KIND_CHOICES = { orders: 'Đơn hàng', costs: 'Chi phí', blacklist: 'Danh sách đen' } as const

/** ADR-0125 (user 03/12/2026): one blocked phone of one Team, mirrored from the Team's "Danh sách đen" Sheet.
 * Only the match key is kept (webcake_blacklist.phone_key), never the number as typed. Applies to that Team only. */
export interface TeamPhoneBlock {
  id: number
  team_uuid: string
  key: string
  first_seen_at: string // timestamptz
  source_id: string | null
}
export const TeamPhoneBlock_table = 'crm_domain_teamphoneblock'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const TeamPhoneBlock_defaults = (): Partial<TeamPhoneBlock> => ({ key: '', first_seen_at: now() }) as any

/** ADR-0122 (user 02/12/2026): a report tab a Leader/CEO added by hand for a Team, beside the tabs made from ERP Ads
 * staff: an Ads code (counted orders and cost of that code) or an ERP person of the Team of any job title. */
export interface ReportTab {
  uuid: string
  team_uuid: string
  kind: string
  value: string
  created_by: string
  created_at: string // timestamptz
}
export const ReportTab_table = 'crm_domain_reporttab'
/** Django field defaults (default=, auto_now, auto_now_add) for an INSERT. */
export const ReportTab_defaults = (): Partial<ReportTab> => ({ uuid: randomUUID(), kind: '', value: '', created_at: now() }) as any

/** Model name -> table. */
export const TABLES = {
  SalesExchangeRate: 'crm_domain_salesexchangerate',
  SalesMonthTarget: 'crm_domain_salesmonthtarget',
  ReportPublication: 'crm_domain_reportpublication',
  CampaignConnection: 'crm_domain_campaignconnection',
  CampaignToken: 'crm_domain_campaigntoken',
  CampaignAccount: 'crm_domain_campaignaccount',
  CampaignReset: 'crm_domain_campaignreset',
  CampaignCollection: 'crm_domain_campaigncollection',
  CampaignCollectionItem: 'crm_domain_campaigncollectionitem',
  CampaignSchedule: 'crm_domain_campaignschedule',
  CampaignRecognition: 'crm_domain_campaignrecognition',
  CampaignCoverage: 'crm_domain_campaigncoverage',
  EmployeeCampaignCoverage: 'crm_domain_employeecampaigncoverage',
  CampaignDay: 'crm_domain_campaignday',
  Order: 'crm_domain_order',
  OrderLine: 'crm_domain_orderline',
  PerformanceSummary: 'crm_domain_performancesummary',
  AdCost: 'crm_domain_adcost',
  Settlement: 'crm_domain_settlement',
  ImportBatch: 'crm_domain_importbatch',
  CompanyOrderSource: 'crm_domain_companyordersource',
  Audit: 'crm_domain_audit',
  SheetDay: 'crm_domain_sheetday',
  SheetCostSnapshot: 'crm_domain_sheetcostsnapshot',
  WriteLock: 'crm_domain_writelock',
  FacebookAccount: 'crm_domain_facebookaccount',
  FacebookFetch: 'crm_domain_facebookfetch',
  FacebookRow: 'crm_domain_facebookrow',
  CpqcPolicy: 'crm_domain_cpqcpolicy',
  WebcakeTestReceipt: 'crm_domain_webcaketestreceipt',
  WebcakeHistoryRun: 'crm_domain_webcakehistoryrun',
  PosConnection: 'crm_domain_posconnection',
  PosShop: 'crm_domain_posshop',
  PosKey: 'crm_domain_poskey',
  WebcakeWorkspaceSweep: 'crm_domain_webcakeworkspacesweep',
  WebcakeSalesReconciliation: 'crm_domain_webcakesalesreconciliation',
  WebcakeSyncState: 'crm_domain_webcakesyncstate',
  WebcakeSourceOrder: 'crm_domain_webcakesourceorder',
  WebcakeReportBinding: 'crm_domain_webcakereportbinding',
  WebcakeReportOrder: 'crm_domain_webcakereportorder',
  WebcakeWebhookInbox: 'crm_domain_webcakewebhookinbox',
  WebcakeDeliveryRejection: 'crm_domain_webcakedeliveryrejection',
  WebcakeWorkspace: 'crm_domain_webcakeworkspace',
  WebcakeDeliveryEvidence: 'crm_domain_webcakedeliveryevidence',
  WebcakeAdsIdentity: 'crm_domain_webcakeadsidentity',
  WebcakeReviewBatch: 'crm_domain_webcakereviewbatch',
  WebcakeLock: 'crm_domain_webcakelock',
  WebcakeEmployeeConnection: 'crm_domain_webcakeemployeeconnection',
  WebcakeConnectedPage: 'crm_domain_webcakeconnectedpage',
  WebcakeApiConfiguration: 'crm_domain_webcakeapiconfiguration',
  WebcakePageApiEvidence: 'crm_domain_webcakepageapievidence',
  WebcakeUnresolvedDelivery: 'crm_domain_webcakeunresolveddelivery',
  ProductReference: 'crm_domain_productreference',
  GoogleAdsConnection: 'crm_domain_googleadsconnection',
  GoogleAdsMcc: 'crm_domain_googleadsmcc',
  AdsCodeAlias: 'crm_domain_adscodealias',
  AdsCodeFix: 'crm_domain_adscodefix',
  GoogleAdsAccount: 'crm_domain_googleadsaccount',
  GoogleAdsCampaignDay: 'crm_domain_googleadscampaignday',
  GoogleAdsSync: 'crm_domain_googleadssync',
  ManualAdCost: 'crm_domain_manualadcost',
  WebcakeSheetSource: 'crm_domain_webcakesheetsource',
  TeamPhoneBlock: 'crm_domain_teamphoneblock',
  ReportTab: 'crm_domain_reporttab',
} as const
export type ModelName = keyof typeof TABLES

/** Fields with auto_now=True: Model.save() refreshes them on every save. */
export const AUTO_NOW: Record<ModelName, readonly string[]> = {
  SalesExchangeRate: ['updated_at'],
  SalesMonthTarget: ['updated_at'],
  ReportPublication: [],
  CampaignConnection: ['updated_at'],
  CampaignToken: [],
  CampaignAccount: [],
  CampaignReset: [],
  CampaignCollection: ['updated_at'],
  CampaignCollectionItem: [],
  CampaignSchedule: [],
  CampaignRecognition: [],
  CampaignCoverage: [],
  EmployeeCampaignCoverage: [],
  CampaignDay: [],
  Order: ['updated_at'],
  OrderLine: [],
  PerformanceSummary: ['updated_at'],
  AdCost: ['updated_at'],
  Settlement: ['updated_at'],
  ImportBatch: [],
  CompanyOrderSource: [],
  Audit: [],
  SheetDay: [],
  SheetCostSnapshot: [],
  WriteLock: [],
  FacebookAccount: ['checked_at'],
  FacebookFetch: [],
  FacebookRow: [],
  CpqcPolicy: [],
  WebcakeTestReceipt: [],
  WebcakeHistoryRun: ['updated_at'],
  PosConnection: ['updated_at'],
  PosShop: ['updated_at'],
  PosKey: [],
  WebcakeWorkspaceSweep: ['updated_at'],
  WebcakeSalesReconciliation: ['updated_at'],
  WebcakeSyncState: [],
  WebcakeSourceOrder: [],
  WebcakeReportBinding: [],
  WebcakeReportOrder: ['updated_at'],
  WebcakeWebhookInbox: [],
  WebcakeDeliveryRejection: [],
  WebcakeWorkspace: ['updated_at'],
  WebcakeDeliveryEvidence: [],
  WebcakeAdsIdentity: [],
  WebcakeReviewBatch: [],
  WebcakeLock: [],
  WebcakeEmployeeConnection: [],
  WebcakeConnectedPage: ['last_received_at'],
  WebcakeApiConfiguration: [],
  WebcakePageApiEvidence: [],
  WebcakeUnresolvedDelivery: ['last_received_at'],
  ProductReference: ['updated_at'],
  GoogleAdsConnection: ['updated_at'],
  GoogleAdsMcc: [],
  AdsCodeAlias: [],
  AdsCodeFix: [],
  GoogleAdsAccount: [],
  GoogleAdsCampaignDay: [],
  GoogleAdsSync: [],
  ManualAdCost: ['updated_at'],
  WebcakeSheetSource: [],
  TeamPhoneBlock: [],
  ReportTab: [],
}

/** Model name -> its Django-side defaults. */
export const DEFAULTS: Record<ModelName, () => Record<string, unknown>> = {
  SalesExchangeRate: SalesExchangeRate_defaults,
  SalesMonthTarget: SalesMonthTarget_defaults,
  ReportPublication: ReportPublication_defaults,
  CampaignConnection: CampaignConnection_defaults,
  CampaignToken: CampaignToken_defaults,
  CampaignAccount: CampaignAccount_defaults,
  CampaignReset: CampaignReset_defaults,
  CampaignCollection: CampaignCollection_defaults,
  CampaignCollectionItem: CampaignCollectionItem_defaults,
  CampaignSchedule: CampaignSchedule_defaults,
  CampaignRecognition: CampaignRecognition_defaults,
  CampaignCoverage: CampaignCoverage_defaults,
  EmployeeCampaignCoverage: EmployeeCampaignCoverage_defaults,
  CampaignDay: CampaignDay_defaults,
  Order: Order_defaults,
  OrderLine: OrderLine_defaults,
  PerformanceSummary: PerformanceSummary_defaults,
  AdCost: AdCost_defaults,
  Settlement: Settlement_defaults,
  ImportBatch: ImportBatch_defaults,
  CompanyOrderSource: CompanyOrderSource_defaults,
  Audit: Audit_defaults,
  SheetDay: SheetDay_defaults,
  SheetCostSnapshot: SheetCostSnapshot_defaults,
  WriteLock: WriteLock_defaults,
  FacebookAccount: FacebookAccount_defaults,
  FacebookFetch: FacebookFetch_defaults,
  FacebookRow: FacebookRow_defaults,
  CpqcPolicy: CpqcPolicy_defaults,
  WebcakeTestReceipt: WebcakeTestReceipt_defaults,
  WebcakeHistoryRun: WebcakeHistoryRun_defaults,
  PosConnection: PosConnection_defaults,
  PosShop: PosShop_defaults,
  PosKey: PosKey_defaults,
  WebcakeWorkspaceSweep: WebcakeWorkspaceSweep_defaults,
  WebcakeSalesReconciliation: WebcakeSalesReconciliation_defaults,
  WebcakeSyncState: WebcakeSyncState_defaults,
  WebcakeSourceOrder: WebcakeSourceOrder_defaults,
  WebcakeReportBinding: WebcakeReportBinding_defaults,
  WebcakeReportOrder: WebcakeReportOrder_defaults,
  WebcakeWebhookInbox: WebcakeWebhookInbox_defaults,
  WebcakeDeliveryRejection: WebcakeDeliveryRejection_defaults,
  WebcakeWorkspace: WebcakeWorkspace_defaults,
  WebcakeDeliveryEvidence: WebcakeDeliveryEvidence_defaults,
  WebcakeAdsIdentity: WebcakeAdsIdentity_defaults,
  WebcakeReviewBatch: WebcakeReviewBatch_defaults,
  WebcakeLock: WebcakeLock_defaults,
  WebcakeEmployeeConnection: WebcakeEmployeeConnection_defaults,
  WebcakeConnectedPage: WebcakeConnectedPage_defaults,
  WebcakeApiConfiguration: WebcakeApiConfiguration_defaults,
  WebcakePageApiEvidence: WebcakePageApiEvidence_defaults,
  WebcakeUnresolvedDelivery: WebcakeUnresolvedDelivery_defaults,
  ProductReference: ProductReference_defaults,
  GoogleAdsConnection: GoogleAdsConnection_defaults,
  GoogleAdsMcc: GoogleAdsMcc_defaults,
  AdsCodeAlias: AdsCodeAlias_defaults,
  AdsCodeFix: AdsCodeFix_defaults,
  GoogleAdsAccount: GoogleAdsAccount_defaults,
  GoogleAdsCampaignDay: GoogleAdsCampaignDay_defaults,
  GoogleAdsSync: GoogleAdsSync_defaults,
  ManualAdCost: ManualAdCost_defaults,
  WebcakeSheetSource: WebcakeSheetSource_defaults,
  TeamPhoneBlock: TeamPhoneBlock_defaults,
  ReportTab: ReportTab_defaults,
}

// ---- Small ORM stand-ins used by every CRM module (Model.objects.create / get_or_create, Model.save) ----

const ident = (col: string) => `"${col.replace(/"/g, '""')}"`
const jsonCols = new Map<string, Set<string>>()

function encode(model: ModelName, values: Record<string, unknown>): Record<string, unknown> {
  // jsonb columns: pass JSON text so arrays/strings are not read as Postgres arrays/text.
  const cols = jsonCols.get(model) ?? new Set(JSON_COLUMNS[model])
  jsonCols.set(model, cols)
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(values)) out[k] = cols.has(k) && v !== null && v !== undefined ? JSON.stringify(v) : v
  return out
}

/** Model.objects.create(**values): fills Django defaults, INSERT ... RETURNING *. */
export async function create<M extends ModelName>(model: M, values: Record<string, unknown>): Promise<any> {
  const row = encode(model, { ...DEFAULTS[model](), ...values })
  const cols = Object.keys(row).filter(k => row[k] !== undefined)
  const sql = cols.length
    ? `INSERT INTO ${TABLES[model]} (${cols.map(ident).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`
    : `INSERT INTO ${TABLES[model]} DEFAULT VALUES RETURNING *`
  return (await currentDb().query(sql, cols.map(k => row[k]))).rows[0]
}

/** WHERE clause for an equality lookup ({field: value}; null -> IS NULL). Parameters start at $<offset+1>. */
export function lookup_sql(model: ModelName, lookup: Record<string, unknown>, offset = 0): { sql: string; params: unknown[] } {
  const enc = encode(model, lookup)
  const params: unknown[] = []
  const parts = Object.keys(enc).map(k => {
    if (enc[k] === null) return `${ident(k)} IS NULL`
    params.push(enc[k])
    return `${ident(k)} = $${offset + params.length}`
  })
  return { sql: parts.length ? parts.join(' AND ') : 'TRUE', params }
}

/** Model.objects.filter(**lookup).first() (no ordering: the primary key, like Django's first()). */
export async function get<M extends ModelName>(model: M, lookup: Record<string, unknown>, { forUpdate = false } = {}): Promise<any | null> {
  const w = lookup_sql(model, lookup)
  const pk = PRIMARY_KEYS[model]
  const sql = `SELECT * FROM ${TABLES[model]} WHERE ${w.sql} ORDER BY ${ident(pk)} LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`
  return (await currentDb().query(sql, w.params)).rows[0] ?? null
}

/** Model.objects.get_or_create(**lookup, defaults=...): returns [row, created]. */
export async function get_or_create<M extends ModelName>(model: M, lookup: Record<string, unknown>, { defaults = {} as Record<string, unknown> } = {}): Promise<[any, boolean]> {
  const found = await get(model, lookup)
  if (found) return [found, false]
  try {
    return [await atomic(() => create(model, { ...lookup, ...defaults })), true]
  } catch (e: any) {
    if (e?.code !== '23505') throw e
    const again = await get(model, lookup)
    if (!again) throw e
    return [again, false]
  }
}

/** obj.save(update_fields=...): UPDATE by primary key, refreshing auto_now fields (always, like Django). */
export async function save<M extends ModelName>(model: M, obj: Record<string, any>, { update_fields }: { update_fields?: string[] } = {}): Promise<void> {
  const pk = PRIMARY_KEYS[model]
  const stamp = now()
  for (const f of AUTO_NOW[model]) obj[f] = stamp
  const fields = (update_fields ? [...update_fields, ...AUTO_NOW[model].filter(f => !update_fields.includes(f))] : Object.keys(obj)).filter(f => f !== pk)
  if (!fields.length) return
  const enc = encode(model, Object.fromEntries(fields.map(f => [f, obj[f]])))
  await currentDb().query(`UPDATE ${TABLES[model]} SET ${fields.map((f, i) => `${ident(f)} = $${i + 1}`).join(', ')} WHERE ${ident(pk)} = $${fields.length + 1}`, [...fields.map(f => enc[f]), obj[pk]])
}

export const PRIMARY_KEYS: Record<ModelName, string> = {
  SalesExchangeRate: 'id',
  SalesMonthTarget: 'id',
  ReportPublication: 'id',
  CampaignConnection: 'uuid',
  CampaignToken: 'uuid',
  CampaignAccount: 'uuid',
  CampaignReset: 'uuid',
  CampaignCollection: 'uuid',
  CampaignCollectionItem: 'id',
  CampaignSchedule: 'connection_id',
  CampaignRecognition: 'id',
  CampaignCoverage: 'id',
  EmployeeCampaignCoverage: 'id',
  CampaignDay: 'id',
  Order: 'uuid',
  OrderLine: 'id',
  PerformanceSummary: 'uuid',
  AdCost: 'uuid',
  Settlement: 'uuid',
  ImportBatch: 'uuid',
  CompanyOrderSource: 'uuid',
  Audit: 'uuid',
  SheetDay: 'id',
  SheetCostSnapshot: 'uuid',
  WriteLock: 'id',
  FacebookAccount: 'id',
  FacebookFetch: 'uuid',
  FacebookRow: 'id',
  CpqcPolicy: 'uuid',
  WebcakeTestReceipt: 'uuid',
  WebcakeHistoryRun: 'uuid',
  PosConnection: 'team_uuid',
  PosShop: 'shop_id',
  PosKey: 'uuid',
  WebcakeWorkspaceSweep: 'team_uuid',
  WebcakeSalesReconciliation: 'uuid',
  WebcakeSyncState: 'organization_id',
  WebcakeSourceOrder: 'id',
  WebcakeReportBinding: 'id',
  WebcakeReportOrder: 'id',
  WebcakeWebhookInbox: 'uuid',
  WebcakeDeliveryRejection: 'uuid',
  WebcakeWorkspace: 'organization_id',
  WebcakeDeliveryEvidence: 'id',
  WebcakeAdsIdentity: 'key',
  WebcakeReviewBatch: 'uuid',
  WebcakeLock: 'key',
  WebcakeEmployeeConnection: 'uuid',
  WebcakeConnectedPage: 'page_id',
  WebcakeApiConfiguration: 'uuid',
  WebcakePageApiEvidence: 'id',
  WebcakeUnresolvedDelivery: 'uuid',
  ProductReference: 'uuid',
  GoogleAdsConnection: 'uuid',
  GoogleAdsMcc: 'uuid',
  AdsCodeAlias: 'uuid',
  AdsCodeFix: 'uuid',
  GoogleAdsAccount: 'uuid',
  GoogleAdsCampaignDay: 'id',
  GoogleAdsSync: 'id',
  ManualAdCost: 'uuid',
  WebcakeSheetSource: 'uuid',
  TeamPhoneBlock: 'id',
  ReportTab: 'uuid',
}

export const JSON_COLUMNS: Record<ModelName, readonly string[]> = {
  SalesExchangeRate: ['rates'],
  SalesMonthTarget: [],
  ReportPublication: [],
  CampaignConnection: ['listed'],
  CampaignToken: ['listed'],
  CampaignAccount: [],
  CampaignReset: ['payload', 'resolved', 'lead_query'],
  CampaignCollection: ['telemetry'],
  CampaignCollectionItem: ['evidence'],
  CampaignSchedule: [],
  CampaignRecognition: ['history', 'observations'],
  CampaignCoverage: [],
  EmployeeCampaignCoverage: [],
  CampaignDay: [],
  Order: [],
  OrderLine: [],
  PerformanceSummary: [],
  AdCost: [],
  Settlement: [],
  ImportBatch: ['rows', 'errors', 'baseline', 'team_uuids', 'result'],
  CompanyOrderSource: ['row', 'pricing'],
  Audit: ['before', 'after'],
  SheetDay: ['people'],
  SheetCostSnapshot: ['rows'],
  WriteLock: [],
  FacebookAccount: [],
  FacebookFetch: [],
  FacebookRow: [],
  CpqcPolicy: ['rules', 'preview'],
  WebcakeTestReceipt: ['evidence'],
  WebcakeHistoryRun: ['rows', 'results', 'display_ids', 'page_counts', 'page_ids', 'page_seen'],
  PosConnection: ['shops_seen', 'field_map', 'preview', 'note_fields'],
  PosShop: [],
  PosKey: ['shops_seen'],
  WebcakeWorkspaceSweep: ['page_counts'],
  WebcakeSalesReconciliation: ['scope', 'rows', 'verification', 'evidence'],
  WebcakeSyncState: [],
  WebcakeSourceOrder: ['details'],
  WebcakeReportBinding: [],
  WebcakeReportOrder: [],
  WebcakeWebhookInbox: ['payload', 'normalized', 'attribution', 'attribution_decision'],
  WebcakeDeliveryRejection: ['fields'],
  WebcakeWorkspace: [],
  WebcakeDeliveryEvidence: ['payload'],
  WebcakeAdsIdentity: ['evidence'],
  WebcakeReviewBatch: ['result'],
  WebcakeLock: [],
  WebcakeEmployeeConnection: ['policy'],
  WebcakeConnectedPage: ['config'],
  WebcakeApiConfiguration: [],
  WebcakePageApiEvidence: [],
  WebcakeUnresolvedDelivery: ['payload'],
  ProductReference: ['aliases', 'evidence'],
  GoogleAdsConnection: [],
  GoogleAdsMcc: [],
  AdsCodeAlias: [],
  AdsCodeFix: [],
  GoogleAdsAccount: [],
  GoogleAdsCampaignDay: [],
  GoogleAdsSync: [],
  ManualAdCost: [],
  WebcakeSheetSource: [],
  TeamPhoneBlock: [],
  ReportTab: [],
}
