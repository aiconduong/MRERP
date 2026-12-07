// crm_domain/manual_accounts.py — ADR-0113 (user 28/11/2026): the Leader adds the Team's Facebook ad accounts by ID,
// like the Sheet list.
//
// CPQC drifted from the Sheet because CRM only followed what the token listed (8 EDU accounts went silent on 18/11).
// Each ID is read once through the Facebook reader (name, currency, timezone). A readable account joins the Team's
// source (or comes back if CRM had switched it off), joins the month's CPQC rule (ADR-0097), and its costs since the
// 1st of the month are read again for those accounts only. An unreadable one is reported, never stored. CEO or the
// Team's Leader only; the token never reaches CRM. Read-only on Facebook: nothing is written to a Business Manager.
import { type Ctx, atomic, currentDb, defineView, localDate, now, permissionDenied, validationError } from '@mrerp/core'
import { createAudit, monotonic, validZone, zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { onCommit, withOnCommit } from '../../../core/src/extra/crm-cpqc-oncommit.js'
import { isDict } from '../../../core/src/extra/crm-webcake-a-py.js'
import { sessionBridge } from '../platform/identity.js'
import { type CampaignAccount, type CampaignConnection, create } from './models.js'
import { MESSAGES, MetaClient, MetaError } from './reader_client.js'
import type { Slot } from './facebook_tokens.js'

export const MAX_IDS = 20
export const ID = /^(?:act_)?(\p{Nd}{10,20})$/iu
export const PERMISSION = new Set(['permission', 'account_permission'])

export interface AccountMeta { name: string; currency: string; timezone: string }

/** Pasted lines (one ID per line; commas/spaces/tabs too) -> ordered unique raw entries. */
export function parse(text: unknown): string[] {
  const raw = String(text || '').split(/[\s,;]+/).map(p => p.trim()).filter(Boolean)
  const seen = new Set<string>(), out: string[] = []
  for (const p of raw) {
    if (!seen.has(p.toLowerCase())) {
      seen.add(p.toLowerCase())
      out.push(p)
    }
  }
  return out
}

export async function _manager(ctx: Record<string, any>, team: string): Promise<boolean> {
  const { _manager: manager } = await import('./campaign_source.js')
  return Boolean(await manager(ctx, team))
}

export async function _rate_missing(team: string, currency: string): Promise<boolean> {
  const { rate_config } = await import('./sales_amount.js')
  if (currency === 'VND') return false
  const rates = (await rate_config(team, localDate(now()).slice(0, 7)))['rates'] || {}
  return !Object.prototype.hasOwnProperty.call(rates, currency)
}

/** Account metadata through the reader, or the reader's error code. `slot`: the token to read with (Token 1). */
export async function read(connection: CampaignConnection, account_id: string, slot: Slot | null = null): Promise<[AccountMeta | null, string | null]> {
  const [source, revision] = slot !== null ? [slot.source, slot.revision] : [connection.source_id, connection.source_revision]
  let data: any
  try {
    const client = new MetaClient({ deadline: monotonic() + 60, source, expected_revision: revision })
    data = (await client.call('account', { account: account_id }))?.['data'] || {}
  } catch (error) {
    if (error instanceof MetaError) return [null, error.code]
    throw error
  }
  const name = data['name'], currency = data['currency'], zone = data['timezone_name']
  if (data['id'] !== account_id || typeof name !== 'string' || !(Array.from(name).length > 0 && Array.from(name).length <= 255)
    || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || typeof zone !== 'string') {
    return [null, 'invalid_data']
  }
  if (!validZone(zone)) return [null, 'invalid_data']
  return [{ name, currency, timezone: zone }, null]
}

/** ADR-0124: try each token of the Team, those whose last listing has the account first.
 * Returns [metadata, error, slot]: the first token that reads it, else Token 1's error. */
export async function read_any(connection: CampaignConnection, account_id: string): Promise<[AccountMeta | null, string | null, Slot | null]> {
  const { slots } = await import('./facebook_tokens.js')
  const team = await slots(connection)
  const listed = (s: Slot) => (s.listed || []).includes(account_id) ? 0 : 1
  team.sort((a, b) => listed(a) - listed(b))
  const errors: string[] = []
  for (const slot of team) {
    const [meta, error] = await read(connection, account_id, slot)
    if (!error) return [meta, null, slot]
    errors.push(error)
  }
  return [null, errors.find(e => !PERMISSION.has(e)) ?? errors[0], null]
}

/** Read this month's costs again for the new accounts only (the 'Đồng bộ Facebook' collection, narrowed). */
export async function backfill(connection: CampaignConnection, accounts: CampaignAccount[], actor: string): Promise<[any, string]> {
  const { OPEN, dispatch } = await import('./campaign_collection.js')
  if (!accounts.length) return [null, '']
  const db = currentDb()
  if ((await db.query('SELECT 1 FROM crm_domain_campaigncollection WHERE connection_id = $1 AND status = ANY($2::text[]) LIMIT 1', [connection.uuid, OPEN])).rows.length) {
    return [null, 'Nguồn đang có đợt đọc khác; chi phí tài khoản mới vào ở lượt CPQC tới.']
  }
  const today = localDate(now())
  const start = today.slice(0, 8) + '01'
  const batch = await create('CampaignCollection', {
    connection_id: connection.uuid, actor_uuid: actor, revision: connection.revision,
    source_revision: connection.source_revision, date_from: start, date_to: today,
  })
  for (const account of accounts) {
    const local = zoneDate(now(), account.timezone)
    const end = local < today ? local : today
    await create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: account.uuid, date_to: end > start ? end : start })
  }
  await onCommit(() => dispatch(batch.uuid))
  return [batch, '']
}

export function result(entry: string, state: string, account_id = '', meta: Partial<AccountMeta> | null = null, message = '', shared: Iterable<string> = []) {
  return {
    input: entry, account_id, state, name: (meta || {}).name ?? '',
    currency: (meta || {}).currency ?? '', timezone: (meta || {}).timezone ?? '',
    message, shared_with: [...shared].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  }
}

/** CampaignView.initial: role and JSON object body. */
function campaign_initial(request: Ctx): void {
  if (!['ceo', 'leader', 'ads'].includes(request.auth['role'])) throw permissionDenied('Vai trò này không có quyền truy cập campaign Facebook.')
  if (request.method === 'POST' && !isDict(request.data)) throw validationError('Yêu cầu phải là một JSON object.')
}

/** CampaignView.finalize_response: every response (errors included) is `Cache-Control: private, no-store`. */
async function campaignAuthenticate(request: Ctx): Promise<void> {
  request.responseHeaders['cache-control'] = 'private, no-store'
  await sessionBridge(request)
}

export const ManualAccountsView = defineView({
  async post(request: Ctx) {
    campaign_initial(request)
    const data = request.data as Record<string, any>
    if (Object.keys(data).some(k => k !== 'team' && k !== 'ids')) throw validationError('Trường yêu cầu không hợp lệ.')
    const { allowed_team } = await import('./campaigns.js')
    const team: string = await allowed_team(request.auth, data['team'] ?? null)
    if (!(await _manager(request.auth, team))) throw permissionDenied('Chỉ CEO hoặc Leader của Team thêm tài khoản quảng cáo.')
    const entries = parse(data['ids'] ?? null)
    if (!entries.length) throw validationError('Dán ít nhất một ID tài khoản.')
    if (entries.length > MAX_IDS) throw validationError(`Mỗi lần tối đa ${MAX_IDS} ID.`)
    const db = currentDb()
    let connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1', [team])).rows[0]
    if (!connection || !connection.source_revision) throw validationError('Team chưa có token Facebook. Thêm token trước.')
    const names = new Map<string, string>()
    for (const t of request.auth['teams']) names.set(t['uuid'], t['name'] || t['code'])
    const out: (ReturnType<typeof result> | null)[] = []
    const readable = new Map<string, [string, AccountMeta, Slot | null]>()
    for (const entry of entries) {
      const match = ID.exec(entry)
      if (!match) {
        out.push(result(entry, 'invalid', '', null, 'ID là "act_" + dãy số, hoặc chỉ dãy số.'))
        continue
      }
      const account_id = 'act_' + match[1]
      const current = (await db.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE connection_id = $1 AND account_id = $2 ORDER BY uuid LIMIT 1', [connection.uuid, account_id])).rows[0]
      if (current && current.available) {
        out.push(result(entry, 'exists', account_id, { name: current.name, currency: current.currency, timezone: current.timezone }))
        continue
      }
      const [meta, error, slot] = await read_any(connection, account_id) // network calls: outside every lock
      if (error) {
        const state = PERMISSION.has(error) ? 'permission' : 'error'
        const message = state === 'permission'
          ? 'Trong BM: Người dùng hệ thống → tài khoản đọc của CRM → Thêm tài sản → chọn tài khoản này, quyền "Xem hiệu quả". Rồi bấm thêm lại.'
          : (MESSAGES[error] ?? 'Chưa đọc được tài khoản này.')
        out.push(result(entry, state, account_id, null, message))
        continue
      }
      readable.set(account_id, [entry, meta!, slot])
      out.push(null) // filled after the write
    }
    const changed: CampaignAccount[] = []
    const actor = request.auth['employee_uuid']
    let backfill_note = ''
    await withOnCommit(() => atomic(async () => {
      const q = currentDb()
      const { _lock } = await import('./source_accounts.js')
      connection = await _lock(connection.uuid)
      const ids = [...readable.keys()]
      const existing = new Map<string, CampaignAccount>()
      for (const a of (await q.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE connection_id = $1 AND account_id = ANY($2::text[]) FOR UPDATE', [connection.uuid, ids])).rows) {
        existing.set(a.account_id, a)
      }
      const alive = new Set((await q.query('SELECT uuid FROM crm_domain_campaigntoken WHERE connection_id = $1', [connection.uuid])).rows.map((r: any) => String(r.uuid)))
      for (const [account_id, [entry, meta, reader]] of readable) {
        const slot = out.findIndex(r => r === null)
        if (reader !== null && reader.token !== null && !alive.has(String(reader.token.uuid))) {
          out[slot] = result(entry, 'error', account_id, meta, 'Token vừa được đổi hoặc xóa. Bấm thêm lại.')
          continue
        }
        const shared = (await q.query(`SELECT c.team_uuid FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
          WHERE a.account_id = $1 AND a.available AND a.connection_id <> $2`, [account_id, connection.uuid])).rows
          .map((r: any) => names.get(String(r.team_uuid)) ?? 'Team khác')
        const current = existing.get(account_id)
        const token_id = reader && reader.token ? reader.token.uuid : null
        let account: CampaignAccount, state: string
        if (current === undefined) {
          account = await create('CampaignAccount', { connection_id: connection.uuid, account_id, available: true, token_id, ...meta })
          state = 'added'
        } else if (current.available) {
          out[slot] = result(entry, 'exists', account_id, meta)
          continue
        } else if ((current.currency !== meta.currency || current.timezone !== meta.timezone)
          && (await q.query('SELECT 1 FROM crm_domain_campaigncoverage WHERE account_id = $1 LIMIT 1', [current.uuid])).rows.length) {
          // Same rule as the token mirror: published days were converted with the old currency/timezone.
          out[slot] = result(entry, 'error', account_id, meta, 'Tài khoản đã đổi tiền tệ hoặc múi giờ so với số đã chốt; cần CEO xử lý.')
          continue
        } else {
          await q.query('UPDATE crm_domain_campaignaccount SET available = true, token_id = $2, name = $3, currency = $4, timezone = $5 WHERE uuid = $1',
            [current.uuid, token_id, meta.name, meta.currency, meta.timezone])
          account = current
          state = 'reactivated'
        }
        changed.push(account)
        const message = await _rate_missing(team, meta.currency)
          ? `Chưa có tỷ giá ${meta.currency} tháng này: chưa tính vào CPQC tới khi CEO/Kế toán nhập.` : ''
        out[slot] = result(entry, state, account_id, meta, message, shared)
      }
      if (changed.length) {
        await createAudit({ actor_uuid: actor, action: 'campaign.source_accounts_manual', kind: 'campaign', object_uuid: connection.uuid,
          before: {}, after: { added: changed.map(a => a.account_id), requested: entries.length } })
        const { extend_policy } = await import('./cpqc_auto.js')
        await extend_policy(connection, actor) // ADR-0097
        const fresh = (await q.query<CampaignAccount>('SELECT * FROM crm_domain_campaignaccount WHERE uuid = ANY($1::uuid[])', [changed.map(a => a.uuid)])).rows
        backfill_note = (await backfill(connection, fresh, actor))[1]
      }
    }))
    return { results: out, added: changed.length, backfill: backfill_note || (changed.length ? 'Đang đọc chi phí từ đầu tháng cho tài khoản mới.' : '') }
  },
}, { authenticate: campaignAuthenticate })
