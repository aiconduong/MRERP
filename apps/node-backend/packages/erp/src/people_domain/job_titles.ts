// Port of people_domain/job_titles.py: business positions are independent of rank and access grants.
// User-confirmed 18/11/2026: positions name the advertising platform directly; Leader and CEO have no position.
import { currentDb } from '@mrerp/core'
import { type Employee, employee_team } from './models.js'

export const ADS_FACEBOOK = 'Ads Facebook'
export const ADS_SHOPEE = 'Ads Shopee'
export const ADS_GOOGLE = 'Ads Google'
export const ADS_TIKTOK = 'Ads TikTok'
export const ACCOUNTANT = 'Kế toán'
export const HR = 'HCNS'
export const SALE = 'Sale'
export const OPERATIONS = 'Vận hành'
export const PURCHASING = 'Mua hàng'
export const TEST = 'Test'
export const TECH = 'Tech'
// Old label kept until HR re-assigns each person to a platform-specific Ads position.
export const LEGACY_ADS = 'Nhân sự chạy Ads'
export const ADS_TITLES = new Set([ADS_FACEBOOK, ADS_SHOPEE, ADS_GOOGLE, ADS_TIKTOK, LEGACY_ADS])
export const NO_POSITION_RANKS = new Set(['leader', 'ceo'])
export const ADS = ADS_FACEBOOK // default Ads position for callers that need one

/** employee.team_id and employee.team.code.upper() == 'BACKOFFICE' */
export async function is_backoffice(employee: Pick<Employee, 'team_id'>): Promise<boolean> {
  if (!employee.team_id) return false
  const team = await employee_team(employee)
  return !!team && team.code.toUpperCase() === 'BACKOFFICE'
}

export async function is_edu(employee: Pick<Employee, 'team_id'>): Promise<boolean> {
  if (!employee.team_id) return false
  const team = await employee_team(employee)
  return !!team && team.code.toUpperCase() === 'EDU'
}

export async function job_title_options(employee: Pick<Employee, 'rank' | 'team_id'>): Promise<string[]> {
  if (NO_POSITION_RANKS.has(employee.rank)) return []
  if (await is_backoffice(employee)) return [ACCOUNTANT, HR, SALE, OPERATIONS, PURCHASING]
  const base = [ADS_FACEBOOK, ADS_GOOGLE, ADS_TIKTOK, ADS_SHOPEE, TEST]
  return (await is_edu(employee)) ? [...base, TECH] : base
}

/** ADR-0168 (user 18/12/2026: "có người có thể làm cả ads và test"): the only pair is one Ads position + Test. */
export function valid_pair(first: string, second: string): boolean {
  return (first === TEST && ADS_TITLES.has(second)) || (second === TEST && ADS_TITLES.has(first))
}

type Titles = { job_title: string; second_job_title?: string }
export const titles_of = (e: Titles): string[] => [e.job_title, e.second_job_title ?? ''].filter(Boolean)
/** "Ads Facebook + Test", for lists that read the table directly. */
export const title_sql = (alias = 'e'): string => `CONCAT_WS(' + ', NULLIF(${alias}.job_title, ''), NULLIF(${alias}.second_job_title, ''))`
/** The one title CRM and the rankings are told: the Ads one of a pair. */
export const crm_title = (e: Titles): string => titles_of(e).find(t => ADS_TITLES.has(t)) ?? e.job_title

export async function ads_employee_ids(): Promise<Set<string>> {
  const r = await currentDb().query<{ uuid: string }>(
    `SELECT uuid FROM people_domain_employee WHERE (job_title = ANY($1::text[]) OR second_job_title = ANY($1::text[])) AND NOT (rank = ANY($2::text[]))`,
    [[...ADS_TITLES], ['leader', 'manager', 'ceo']])
  return new Set(r.rows.map(x => String(x.uuid)))
}
