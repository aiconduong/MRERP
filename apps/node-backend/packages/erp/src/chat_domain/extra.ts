// ADR 20261226-tin-nhan-dot-2: what a message carries besides its words: saved by me, a poll.
import { currentDb } from '@mrerp/core'

export interface PollOut { question: string; multiple: boolean; closed: boolean; voters: number; options: { text: string; count: number; mine: boolean; names: string[] }[] }

export async function extras(ids: string[], me: string): Promise<{ saved: Set<string>; polls: Map<string, PollOut> }> {
  const saved = new Set<string>(), polls = new Map<string, PollOut>()
  if (!ids.length) return { saved, polls }
  const db = currentDb()
  for (const r of (await db.query<{ message_id: string }>('SELECT message_id FROM chat_domain_saved WHERE employee_id = $1 AND message_id = ANY($2::bigint[])', [me, ids])).rows) saved.add(r.message_id)
  const found = (await db.query<{ message_id: string; question: string; options: string[]; multiple: boolean; closed_at: string | null }>(
    'SELECT message_id, question, options, multiple, closed_at FROM chat_domain_poll WHERE message_id = ANY($1::bigint[])', [ids])).rows
  if (!found.length) return { saved, polls }
  const votes = (await db.query<{ message_id: string; employee_id: string; option: number; name: string }>(
    `SELECT v.message_id, v.employee_id, v.option, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS name
     FROM chat_domain_poll_vote v JOIN people_domain_employee e ON e.uuid = v.employee_id WHERE v.message_id = ANY($1::bigint[]) ORDER BY v.created_at`, [found.map(p => p.message_id)])).rows
  for (const p of found) {
    const mine = votes.filter(v => v.message_id === p.message_id)
    polls.set(p.message_id, {
      question: p.question, multiple: p.multiple, closed: p.closed_at !== null, voters: new Set(mine.map(v => v.employee_id)).size,
      options: p.options.map((text, i) => { const who = mine.filter(v => Number(v.option) === i); return { text, count: who.length, mine: who.some(v => v.employee_id === me), names: who.map(v => v.name) } }),
    })
  }
  return { saved, polls }
}
