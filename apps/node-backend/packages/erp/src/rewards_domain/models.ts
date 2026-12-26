// Port of rewards_domain/models.py: row shapes of the rewards_domain_* tables and the TextChoices.
import type { TimeStampedModel } from '../people_domain/models.js'

/** rewards_domain_recognition (Meta.ordering = ["-created_at"]); recipients in rewards_domain_recognition_recipients. */
export interface Recognition extends TimeStampedModel {
  uuid: string
  sender_id: string
  category: string
  message: string
  moderated_at: string | null
  moderated_by_id: number | null
}

/** StarLedgerEntry.EntryType */
export const StarLedgerEntry_EntryType = {
  grant: 'Cấp sao',
  adjustment: 'Điều chỉnh',
  hold: 'Giữ sao đổi quà',
  refund: 'Hoàn sao đổi quà',
  gift: 'Được tặng sao',
  gift_sent: 'Tặng sao',
  opening: 'Sao mở ví',
  allowance: 'Sao hằng tháng',
} as const
export const EntryType = StarLedgerEntry_EntryType

/** rewards_domain_starledgerentry (Meta.ordering = ["-created_at"]) */
export interface StarLedgerEntry {
  uuid: string
  employee_id: string
  amount: number
  entry_type: string
  reason: string
  actor_id: number
  idempotency_key: string | null
  created_at: string
  allowance_id: number | null
}

/** rewards_domain_teamstarallowance (unique team + month) */
export interface TeamStarAllowance {
  id: number
  team_id: string
  month: string
  limit: number
}

/** rewards_domain_rankingsyncstate */
export interface RankingSyncState {
  id: number
  cursor: number
  lease_until: string | null
  error: boolean
}

/** rewards_domain_rankingsnapshot */
export interface RankingSnapshot {
  id: number
  month: string
  generation: number
  ads_generation: number
  test_generation: number
  ads_data: any
  test_data: any
  ads_updated_at: string | null
  test_updated_at: string | null
  ads_failed: boolean
  test_failed: boolean
  ads_attempts: number
  test_attempts: number
  ads_retry_at: string | null
  test_retry_at: string | null
}

/** rewards_domain_rewardgift (Meta.ordering = ['cost', 'title']) */
export interface RewardGift extends TimeStampedModel {
  uuid: string
  title: string
  description: string
  category: string
  cost: number
  stock: number
  active: boolean
}

/** RewardRedemption.status choices */
export const RewardRedemption_Status = {
  pending: 'Chờ gửi bill',
  approved: 'Đã duyệt',
  bill_submitted: 'Chờ chuyển tiền',
  paid: 'Đã chuyển tiền',
  fulfilled: 'Đã trao quà',
  rejected: 'Từ chối',
  cancelled: 'Đã hủy',
} as const

/** rewards_domain_rewardredemption (Meta.ordering = ['-created_at']) */
export interface RewardRedemption extends TimeStampedModel {
  uuid: string
  employee_id: string
  gift_id: string
  gift_title: string
  cost: number
  status: string
  request_key: string
  note: string
  processed_by_id: number | null
  // ADR-0151: bill and bank details sent by the employee, money sent by the payment accountant.
  bank_name: string
  bank_account: string
  beneficiary: string
  bill_amount_vnd: string | number | null
  bill_file: string
  bill_name: string
  bill_type: string
  qr_file: string
  qr_name: string
  qr_type: string
  bill_submitted_at: string | null
  paid_by_id: number | null
  paid_at: string | null
  pay_note: string
}

/** rewards_domain_starsettings (one row, ADR-0151) */
export interface StarSettings {
  id: number
  monthly_give: number
  max_per_gift: number
  vnd_per_star: number
  opening_stars: number
  updated_at: string
  updated_by_id: number | null
}

/** rewards_domain_stargift: one star gift from one employee's give wallet (ADR-0151) */
export interface StarGift {
  uuid: string
  created_at: string
  month: string
  amount: number
  message: string
  request_key: string
  sender_id: string
  recipient_id: string
  ledger_id: string
  /** User 26/12/2026: the name everybody sees for the giver: their own, `nickname`, or none. */
  show_as: 'name' | 'nick' | 'anon'
  nickname: string
  reason: string
}

/** get_FOO_display(): the label, or the raw value when it is not a known choice. */
export const choice_display = (choices: Record<string, string>, value: string): string =>
  Object.prototype.hasOwnProperty.call(choices, value) ? choices[value] : value
