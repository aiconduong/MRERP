// Port of approval_domain/models.py (ADR-0093 / ADR-0100 / ADR-0104 / ADR-0110 / ADR-0120).
// Model classes -> row interfaces (columns as in schema/erp.sql) + a same-named const holding the choices and the
// model properties/methods as plain functions (OfficialRequest.key_at(r, step) for request.key_at(step)).
// Each method is also exported as `OfficialRequest_<name>` per PORTING.md.
import { currentDb } from '@mrerp/core'
import type { Employee } from '../platform/identity.js'

// ---------------------------------------------------------------- Python str helpers (strip / splitlines / [:n])
const PY_WS = ' \\t\\n\\r\\x0b\\x0c\\x1c\\x1d\\x1e\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000'
const STRIP_RE = new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, 'g')
/** str.strip() */
export const py_strip = (s: string) => s.replace(STRIP_RE, '')
/** str.splitlines()[0] for a non-empty string. */
const LINE_RE = new RegExp('\r\n|[\n\r\x0b\x0c\x1c\x1d\x1e\x85\u2028\u2029]')
export const py_first_line = (s: string) => s.split(LINE_RE)[0]
/** s[:n] by code points. */
export const py_slice = (s: string, n: number) => { const cps = Array.from(s); return cps.length <= n ? s : cps.slice(0, n).join('') }

// ---------------------------------------------------------------- ApprovalPosition
export interface ApprovalPosition {
  created_at: string
  updated_at: string
  uuid: string
  position: string
  employee_id: string
  /** select_related("employee") */
  employee?: Employee
}
const Position = {
  payment_accountant: 'Kế toán thanh toán',
  chief_accountant: 'Kế toán trưởng',
  ceo_assistant: 'Trợ lý',
  director: 'Sếp duyệt',
  hr_buyer: 'HCNS mua hàng',
} as const
export const ApprovalPosition = {
  Position,
  /** Position.values in declaration order. */
  POSITION_VALUES: Object.keys(Position) as (keyof typeof Position)[],
  // One person each; any number of assistants (user-confirmed 19/11/2026).
  SINGLE: ['payment_accountant', 'chief_accountant', 'director', 'hr_buyer'] as const,
  // Used by Đổi thưởng only. Both require the ERP job title "Kế toán".
  ACCOUNTING: ['payment_accountant', 'chief_accountant'] as const,
  /** Meta.ordering */
  ORDERING: 'position, created_at',
  TABLE: 'approval_domain_approvalposition',
}

// ---------------------------------------------------------------- CeoDelegation
export interface CeoDelegation {
  created_at: string
  updated_at: string
  uuid: string
  day: string
  revoked_at: string | null
  created_by_id: string
  delegate_id: string
  /** select_related("delegate") */
  delegate?: Employee
}
export const CeoDelegation = { ORDERING: 'day DESC, created_at DESC', TABLE: 'approval_domain_ceodelegation' }

// ---------------------------------------------------------------- flows
// ADR-0100: steps of each flow as (key, label). The index of a step is OfficialRequest.current_step.
export const FLOWS = {
  // ADR-0203: hr_pay is done by the keeper of the request's fund (access.payer_ids); the key keeps its old name.
  // ADR-0205: one flow per kind; who created it only decides which steps are skipped (services._skip_reason).
  buy_material: [['leader', 'Leader duyệt'], ['boss', 'Sếp duyệt'], ['hr_pay', 'Người giữ quỹ chuyển khoản, up bill']],
  buy_device: [['hr_check', 'HCNS kiểm tra'], ['boss', 'Sếp duyệt'], ['hr_pay', 'HCNS mua, up bill']],
  buy_admin: [['boss', 'Sếp duyệt'], ['hr_pay', 'Người giữ quỹ mua, up bill']],
  buy_other: [['leader', 'Leader duyệt'], ['hr_check', 'HCNS kiểm tra'], ['boss', 'Sếp duyệt'], ['hr_pay', 'Người giữ quỹ chuyển khoản, up bill']],
  advance: [['boss', 'Sếp duyệt']],
  // ADR 20261225-bo-quy-trinh-yeu-cau-cu: a signing request names its two approvers; purchases and tạm ứng keep "Sếp duyệt".
  internal: [['ceo', 'Anh Quý duyệt'], ['boss', 'Chị Hương duyệt']],
} as const
export type Flow = keyof typeof FLOWS
export const BUY_KINDS = ['buy_material', 'buy_device', 'buy_admin', 'buy_other'] as const
export type BuyKind = typeof BUY_KINDS[number]
export const is_buy_kind = (kind: string): kind is BuyKind => (BUY_KINDS as readonly string[]).includes(kind)
/** Label of hr_pay when the creator already paid (already_paid). Thiết bị is paid by HCNS, the rest by the keeper of the fund (ADR-0203). */
export const pay_back_label = (kind: string): string => `${kind === 'buy_device' ? 'HCNS' : 'Người giữ quỹ'} trả lại tiền, up bill`
// ---------------------------------------------------------------- OfficialRequest
export interface OfficialRequest {
  created_at: string
  updated_at: string
  uuid: string
  number: number
  kind: string
  amount: number | null
  due_date: string | null
  content: string
  status: string
  current_step: number
  furthest_step: number
  round: number
  rejected_step: number | null
  sent_at: string
  step_started_at: string
  rejected_at: string | null
  paused_minutes: number
  closed_at: string | null
  version: number
  requester_id: string
  requester_team_id: string | null
  paid_amount: number | null
  fund_id: string | null
  /** BUY_KINDS: the creator already paid, hr_pay pays them back. */
  already_paid: boolean
  /** doc_sign, proposal, general: the one approver the creator chose. */
  signer: Signer | null
  /** ADR-0204: set on a tạm ứng the app made itself, to the purchase whose fund is short. */
  advance_for_id: string | null
  /** ADR-0207, BUY_KINDS only: who receives the item, and the Team (or the whole company) it is for. Null on older requests. */
  recipient_id: string | null
  beneficiary_team_id: string | null
  beneficiary_company: boolean
  has_vat: boolean | null
  /** ADR-0208: the payer paid another amount than the approved one. While pending, the request stays at hr_pay and Sếp duyệt decides. */
  mismatch_pending: boolean
  mismatch_reason: string | null
  mismatch_by_id: string | null
  /** Why Sếp duyệt sent the last differing amount back; until the payer sends again, pays, or returns the request to its creator. */
  mismatch_return_note: string | null
  /** ADR-0210: the khoản định kỳ this request started, or was made for. */
  recurring_id: string | null
  // Optional preloaded relations (select_related / cached attributes).
  requester?: Employee
  requester_team?: { uuid: string; name: string } | null
  /** _state.adding: an unsaved instance (route preview), which nobody decides yet. */
  _adding?: boolean
  /** Annotated file count (views: n_files). */
  n_files?: number
}

/** ADR-0210: a purchase approved once, then made again every period (approval_domain_recurring). */
export const REPEAT_PERIODS = ['month', 'year'] as const
export type RepeatPeriod = (typeof REPEAT_PERIODS)[number]
export const REPEATABLE_KINDS = ['buy_material', 'buy_other']
export interface Recurring {
  uuid: string
  source_request_id: string
  period: RepeatPeriod
  /** The due date of the first request; its day of the month is kept where the month has it. */
  anchor_date: string
  next_due: string
  stopped_by_id: string | null
  stopped_at: string | null
}

/** The first due date after `due`: whole periods from the anchor, so 31/01 -> 28/02 -> 31/03. */
export function next_period(anchor: string, due: string, period: RepeatPeriod): string {
  const months = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1
  const month = months(due) + (period === 'year' ? 12 : 1), year = Math.floor(month / 12), of_year = month % 12
  const day = Math.min(Number(anchor.slice(8, 10)), new Date(Date.UTC(year, of_year + 1, 0)).getUTCDate())
  return `${year}-${String(of_year + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Values of OfficialRequest.signer -> the step of the internal flow each one decides. */
export const SIGNER_STEPS = { ceo: 'ceo', director: 'boss' } as const
export type Signer = keyof typeof SIGNER_STEPS
export const SIGNERS = Object.keys(SIGNER_STEPS) as Signer[]

const Kind = {
  buy_material: 'Nguyên liệu',
  buy_device: 'Thiết bị',
  buy_admin: 'Đồ dùng hành chính',
  buy_other: 'Khoản khác',
  advance: 'Đề nghị tạm ứng',
  doc_sign: 'Ký văn bản',
  proposal: 'Đề xuất chủ trương',
  general: 'Khác',
} as const
const Status = {
  in_review: 'Đang duyệt',
  rejected: 'Trả về · chờ bổ sung',
  approved: 'Đã duyệt',
  cancelled: 'Đã huỷ',
  refused: 'Không duyệt',
} as const

export function OfficialRequest_code(r: Pick<OfficialRequest, 'number'>): string {
  return `YC-${String(r.number).padStart(4, '0')}`
}
export const MONEY_KINDS = new Set<string>([...BUY_KINDS, 'advance'])
export const is_money_kind = (kind: string): boolean => MONEY_KINDS.has(kind)

export function OfficialRequest_flow(r: Pick<OfficialRequest, 'kind'>): Flow {
  return is_buy_kind(r.kind) ? r.kind : r.kind === 'advance' ? 'advance' : 'internal'
}
export function OfficialRequest_step_keys(r: Pick<OfficialRequest, 'kind'>): string[] {
  return FLOWS[OfficialRequest_flow(r)].map(([key]) => key)
}
type Labelled = Pick<OfficialRequest, 'kind'> & Partial<Pick<OfficialRequest, 'already_paid'>>
export function OfficialRequest_step_labels(r: Labelled): string[] {
  return FLOWS[OfficialRequest_flow(r)].map((_, step) => OfficialRequest_step_label_at(r, step))
}
export function OfficialRequest_last_step(r: Pick<OfficialRequest, 'kind'>): number {
  return FLOWS[OfficialRequest_flow(r)].length - 1
}
export function OfficialRequest_key_at(r: Pick<OfficialRequest, 'kind'>, step: number): string {
  return FLOWS[OfficialRequest_flow(r)][Math.min(step, OfficialRequest_last_step(r))][0]
}
export function OfficialRequest_step_label_at(r: Labelled, step: number): string {
  if (r.already_paid && OfficialRequest_key_at(r, step) === 'hr_pay') return pay_back_label(r.kind)
  return FLOWS[OfficialRequest_flow(r)][Math.min(step, OfficialRequest_last_step(r))][1]
}
/** What the request waits for now: its step, or Sếp duyệt when the paid amount differs (ADR-0208). */
export function OfficialRequest_current_label(r: Labelled & Pick<OfficialRequest, 'current_step' | 'mismatch_pending'>): string {
  return r.mismatch_pending ? 'Chờ Sếp duyệt xử bill lệch' : OfficialRequest_step_label_at(r, r.current_step)
}
export function OfficialRequest_current_key(r: Pick<OfficialRequest, 'kind' | 'current_step'>): string {
  return OfficialRequest_key_at(r, r.current_step)
}
/** Every step may send the request back to its creator; only paying cannot turn it down for good. */
export function OfficialRequest_refusable_at(r: Pick<OfficialRequest, 'kind'>, step: number): boolean {
  return OfficialRequest_key_at(r, step) !== 'hr_pay'
}
export const OfficialRequest_get_kind_display = (r: Pick<OfficialRequest, 'kind'>): string => (Kind as Record<string, string>)[r.kind] ?? r.kind
export const OfficialRequest_get_status_display = (r: Pick<OfficialRequest, 'status'>): string => (Status as Record<string, string>)[r.status] ?? r.status
export function OfficialRequest_status_text(r: Pick<OfficialRequest, 'kind' | 'status'>): string {
  return r.status === 'approved' && is_buy_kind(r.kind) ? 'Đã hoàn tất' : OfficialRequest_get_status_display(r)
}

/** request.requester (cached on the row). */
export async function OfficialRequest_requester(r: OfficialRequest): Promise<Employee> {
  if (r.requester && r.requester.uuid === r.requester_id) return r.requester
  const row = (await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1', [r.requester_id])).rows[0]
  r.requester = row
  return row
}

/** request.requester_team (cached on the row). */
export async function OfficialRequest_requester_team(r: OfficialRequest): Promise<{ uuid: string; name: string } | null> {
  if (!r.requester_team_id) return null
  if (r.requester_team && r.requester_team.uuid === r.requester_team_id) return r.requester_team
  const row = (await currentDb().query<{ uuid: string; name: string }>('SELECT * FROM people_domain_team WHERE uuid = $1', [r.requester_team_id])).rows[0] ?? null
  r.requester_team = row
  return row
}

/** The first line of the content. */
export function OfficialRequest_title(r: Pick<OfficialRequest, 'kind' | 'content'>): string {
  const content = py_strip(r.content ?? '')
  return py_slice(content ? py_first_line(content) : OfficialRequest_get_kind_display(r), 160)
}

export const OfficialRequest = {
  Kind,
  Status,
  // ADR-0205: the creatable kinds.
  CREATABLE: [...BUY_KINDS, 'advance', 'doc_sign', 'proposal', 'general'] as const,
  /** Meta.ordering */
  ORDERING: 'sent_at DESC, number DESC',
  TABLE: 'approval_domain_officialrequest',
  code: OfficialRequest_code,
  flow: OfficialRequest_flow,
  step_keys: OfficialRequest_step_keys,
  step_labels: OfficialRequest_step_labels,
  last_step: OfficialRequest_last_step,
  key_at: OfficialRequest_key_at,
  step_label_at: OfficialRequest_step_label_at,
  current_key: OfficialRequest_current_key,
  status_text: OfficialRequest_status_text,
  title: OfficialRequest_title,
  get_kind_display: OfficialRequest_get_kind_display,
  get_status_display: OfficialRequest_get_status_display,
  requester: OfficialRequest_requester,
  requester_team: OfficialRequest_requester_team,
}

// ---------------------------------------------------------------- RequestFile
export interface RequestFile {
  created_at: string
  updated_at: string
  uuid: string
  round: number
  original_name: string
  storage_key: string
  content_type: string
  size: number
  request_id: string
  uploaded_by_id: string
  is_bill?: boolean
  /** Of the content of a bill; null on other files and on bills from before ADR-0208. */
  bill_sha256?: string | null
}
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
export const RequestFile_is_image = (f: Pick<RequestFile, 'content_type'>) => IMAGE_TYPES.has(f.content_type)
export const RequestFile = { ORDERING: 'round, created_at', TABLE: 'approval_domain_requestfile', is_image: RequestFile_is_image }

// ---------------------------------------------------------------- RequestDecision
export interface RequestDecision {
  uuid: string
  round: number
  step: number
  action: string
  via: string
  delegation_day: string | null
  note: string
  created_at: string
  actor_id: string | null
  actor_user_id: number | null
  request_id: string
  /** select_related("actor") */
  actor?: Employee | null
}
const Action = {
  approve: 'Đồng ý',
  reject: 'Từ chối',
  skip: 'Bỏ qua',
  resubmit: 'Bổ sung và trình lại',
  cancel: 'Huỷ yêu cầu',
  refuse: 'Không duyệt',
} as const
const Via = {
  direct: 'Trực tiếp',
  ceo_assistant: 'Trợ lý duyệt thay CEO',
  delegation: 'Theo uỷ quyền của CEO',
} as const
export const RequestDecision = { Action, Via, ORDERING: 'created_at', TABLE: 'approval_domain_requestdecision' }
