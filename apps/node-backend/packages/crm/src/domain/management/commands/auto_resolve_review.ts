// Port of crm_domain/management/commands/auto_resolve_review.py
// ADR-0085: apply the automatic drop rules once to orders already waiting in review.
//
// Reads only stored receipt data (no Facebook or ERP calls) and is safe to run again.
// The first order of each duplicate group is queued for the ordinary worker, which
// records it as usual; later repeats, malformed phones, orders with no product and
// blacklisted phones are excluded with the same reasons the worker uses for new orders.
import { createHash } from 'node:crypto'
import { atomic, currentDb, now } from '@mrerp/core'
import { pyStrCmp } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { save } from '../../models.js'
import { lock } from '../../webcake_blacklist.js'
import { blacklisted, later_duplicate } from '../../webcake_review.js'

/** Modules not ported yet are loaded lazily (webcake_webhook, webcake_test). */
const load = (name: string): Promise<any> => import(/* @vite-ignore */ `../../${name}.js`)

export const help = 'Apply the ADR-0085 drop rules to orders already waiting in review (--dry-run to count only).'

export interface Options {
  dry_run?: boolean
  stdout?: CommandOutput
}

/** The drop rule for one waiting order, or 'queue_first' / null (stays as it is). */
export async function decide(row: any): Promise<string | null> {
  const { customer_phone_invalid } = await load('webcake_webhook')
  if (await customer_phone_invalid(row.payload)) return 'invalid_phone_auto_excluded'
  if (row.reason === 'book_selection_missing' && !(row.normalized ?? {}).selection_unread) return 'no_product_auto_excluded'
  if (row.normalized_phone && (await blacklisted(row)) === true) return 'phone_blacklisted'
  if (row.duplicate_group && await later_duplicate(row)) return 'duplicate_auto_excluded'
  if (row.reason === 'suspected_duplicate') return 'queue_first'
  return null
}

const INBOX = 'crm_domain_webcakewebhookinbox'

async function getRow(pk: string, forUpdate = false): Promise<any> {
  const row = (await currentDb().query<any>(`SELECT * FROM ${INBOX} WHERE uuid = $1${forUpdate ? ' FOR UPDATE' : ''}`, [pk])).rows[0]
  if (!row) throw new Error('WebcakeWebhookInbox matching query does not exist.')
  return row
}

export async function resolve(): Promise<[Record<string, number>, number]> {
  const { config } = await load('webcake_test') // looked up at run time (tests patch it)
  const current = await config()
  const { for_page, auto_exclude } = await load('webcake_webhook')
  const counts: Record<string, number> = {}
  const add = (k: string) => { counts[k] = (counts[k] ?? 0) + 1 }
  const pks = (await currentDb().query<{ uuid: string }>(`SELECT uuid::text AS uuid FROM ${INBOX} WHERE state = 'pending' ORDER BY received_at, uuid`)).rows.map(r => r.uuid)
  for (const pk of pks) {
    await atomic(async () => {
      const initial = await getRow(pk)
      // Same lock order as the worker: customer/day, then product group, then receipt.
      if (initial.normalized_phone && initial.source_day) {
        await lock('customer-day:' + createHash('sha256').update(`${initial.organization_id}|${initial.normalized_phone}|${String(initial.source_day)}`, 'utf8').digest('hex'))
      }
      if (initial.duplicate_group) await lock('group:' + initial.duplicate_group)
      const row = await getRow(pk, true)
      if (row.state !== 'pending') return
      const verdict = await decide(row)
      if (verdict === null) { add('unchanged'); return }
      if (verdict === 'queue_first') {
        // The ordinary worker records it now that its repeats no longer hold it.
        row.next_attempt_at = now(); row.review_version += 1
        await save('WebcakeWebhookInbox', row, { update_fields: ['next_attempt_at', 'review_version'] })
        add(verdict)
        return
      }
      const c = await for_page(current, row.page_id)
      if (!c) { add('no_page_config'); return }
      await auto_exclude(row, c, verdict)
      add(verdict)
    })
  }
  return [counts, pks.length]
}

class Rollback extends Error {
  constructor(readonly result: [Record<string, number>, number]) { super('rollback') }
}

export async function handle(options: Options = {}): Promise<void> {
  const out = outputWrapper(options.stdout)
  const dry = !!options.dry_run
  let counts: Record<string, number>, waiting: number
  if (dry) {
    // Run the real rules inside one transaction and roll everything back:
    // the counts are exactly what an applied run would do now.
    try {
      await atomic(async () => { throw new Rollback(await resolve()) })
      throw new Error('unreachable')
    } catch (e) {
      if (!(e instanceof Rollback)) throw e
      ;[counts, waiting] = e.result
    }
  } else {
    [counts, waiting] = await resolve()
  }
  const mode = dry ? 'dry-run' : 'applied'
  out.write(`${mode} waiting=${waiting} ` + Object.keys(counts).sort(pyStrCmp).map(k => `${k}=${counts[k]}`).join(' '))
}
