// ADR-0159: give every person working their opening stars (once) and the monthly stars they are owed.
// Safe to run again: each ledger entry has its own idempotency key. Dry run by default; --commit writes.
import { atomic, currentDb } from '@mrerp/core'
import { ensure_allowance_all } from '../../wallets.js'

export const help = 'Opening stars once and monthly stars owed, for everyone working (dry run unless commit).'

export async function handle(options: { commit?: boolean; actor_user_id: number; stdout?: { write(s: string): unknown } }) {
  const out = options.stdout ?? process.stdout
  const db = () => currentDb()
  const count = async () => Number((await db().query<{ n: string }>(
    "SELECT count(*) AS n FROM rewards_domain_starledgerentry WHERE entry_type IN ('opening', 'allowance')")).rows[0].n)
  const total = async () => Number((await db().query<{ s: string | null }>(
    "SELECT SUM(amount) AS s FROM rewards_domain_starledgerentry WHERE entry_type IN ('opening', 'allowance')")).rows[0].s ?? 0)
  class DryRun extends Error {}
  let result = { people: 0, entries: 0, stars: 0 }
  try {
    await atomic(async () => {
      const [n0, s0] = [await count(), await total()]
      const people = await ensure_allowance_all(options.actor_user_id)
      result = { people, entries: (await count()) - n0, stars: (await total()) - s0 }
      if (!options.commit) throw new DryRun()
    })
  } catch (exc) {
    if (!(exc instanceof DryRun)) throw exc
  }
  out.write(`${options.commit ? 'Đã ghi' : 'Chạy thử'}: ${result.people} người đang làm, ${result.entries} dòng sổ mới, ${result.stars} sao.\n`)
  return result
}
