// crm_domain/management/commands/backfill_webcake_addresses.py
// Fill the empty address of Webcake Orders from the webhook evidence (the same text the review screen shows).
//
// Dry run by default: prints counts only. `--apply` writes `customer_address` and nothing else, and only where it is
// empty, so running it twice changes nothing. `--codes-out` writes the filled order codes (no customer data) so the
// fill can be undone exactly.
import { writeFileSync } from 'node:fs'
import { atomic, currentDb } from '@mrerp/core'
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { address_text } from '../../webcake_address.js'

export const help = 'Fill empty customer_address of Webcake orders from webhook payloads (dry run unless --apply).'

export interface Options {
  apply?: boolean
  codes_out?: string
  stdout?: CommandOutput
}

export async function handle({ apply = false, codes_out = '', stdout }: Options = {}): Promise<void> {
  const out = outputWrapper(stdout)
  const db = currentDb()
  const links = (await db.query<{ order_id: string; org: string; display: string }>(
    `SELECT r.order_id, s.organization_id AS org, s.display_id AS display FROM crm_domain_webcakereportorder r
       JOIN crm_domain_order o ON o.uuid = r.order_id
       JOIN crm_domain_webcakesourceorder s ON s.id = r.source_id
      WHERE o.source = 'Webcake' AND o.customer_address = ''`)).rows
  const pair = (org: string, display: string) => JSON.stringify([org, display])
  const wanted = new Set(links.map(l => pair(l.org, l.display)))
  const payloads = new Map<string, any>()
  const displays = [...new Set(links.map(l => l.display))]
  if (displays.length) {
    for (const r of (await db.query<{ organization_id: string; display_id: string; payload: any }>(
      'SELECT organization_id, display_id, payload FROM crm_domain_webcakewebhookinbox WHERE display_id = ANY($1::text[]) ORDER BY last_received_at',
      [displays])).rows) {
      const k = pair(r.organization_id, r.display_id)
      if (wanted.has(k)) payloads.set(k, r.payload) // latest delivery wins
    }
  }
  const fills = new Map<string, string>()
  for (const l of links) {
    const text = address_text(payloads.get(pair(l.org, l.display)) ?? null)
    if (text) fills.set(l.order_id, text)
  }
  const no_evidence = links.filter(l => !payloads.has(pair(l.org, l.display))).length
  out.write(`empty=${links.length} fillable=${fills.size} no_payload=${no_evidence} `
    + `payload_without_address=${links.length - fills.size - no_evidence}`)
  if (!apply) {
    out.write('dry run: nothing written')
    return
  }
  const done: string[] = []
  await atomic(async () => {
    for (const [order_id, text] of fills) {
      const r = await currentDb().query("UPDATE crm_domain_order SET customer_address = $1 WHERE uuid = $2 AND source = 'Webcake' AND customer_address = ''", [text, order_id])
      if (r.rowCount) done.push(order_id)
    }
  })
  if (codes_out) {
    const codes = done.length ? (await db.query<{ code: string }>('SELECT code FROM crm_domain_order WHERE uuid = ANY($1::uuid[])', [done])).rows.map(r => r.code) : []
    writeFileSync(codes_out, codes.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join('\n') + '\n', 'utf8')
  }
  out.write(`filled=${done.length}`)
}
