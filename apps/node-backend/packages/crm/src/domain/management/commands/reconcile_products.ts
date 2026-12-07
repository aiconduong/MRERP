// Port of crm_domain/management/commands/reconcile_products.py.
// Read-only by default; --apply only creates reporting references, never edits orders.
import { createHash } from 'node:crypto'
import { atomic, currentDb } from '@mrerp/core'
import { createAudit } from '../../../../../core/src/extra/crm-facebook-helpers.js'
import { pyJsonDumps } from '../../../../../core/src/extra/crm-sheet-a-pyio.js'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { pyJsonDumpsU, pyLen, pyStrCmp, pyStrip, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { pySplitJoin } from '../../../../../core/src/extra/crm-sales-py.js'
import { get_or_create } from '../../models.js'
import {
  Catalog, campaign_candidate, form_product_names, key, load_catalog, lookup, product_candidates, repair_encoding,
  resolve_campaign, resolve_webcake,
} from '../../product_mapping.js'

export const help = 'Read-only by default; --apply only creates reporting references, never edits orders.'

export interface Options {
  /** --team (required, UUID) */
  team: string
  /** --source: all | webcake | campaign (default all) */
  source?: 'all' | 'webcake' | 'campaign'
  apply?: boolean
  /** --actor (UUID) */
  actor?: string | null
  reason?: string
  /** User 01/12/2026: add only the names a form states itself (Trend `product_name`), for a Team that already
   * has a product list; book/offer titles and campaign names stay the Leader's job there. */
  form_names_only?: boolean
  stdout?: CommandOutput
}

interface InboxRow { uuid: string; display_id: string; payload: any; product: string; state: string; reason: string; normalized: any; payload_hash: string; receive_count: number }

const SOURCES = ['all', 'webcake', 'campaign']

async function inboxOf(team: string): Promise<InboxRow[]> {
  return (await currentDb().query<InboxRow>(
    'SELECT uuid, display_id, payload, product, state, reason, normalized, payload_hash, receive_count FROM crm_domain_webcakewebhookinbox WHERE team_uuid = $1 ORDER BY uuid', [team])).rows
}

/** Counter(values) as a dict (first-seen order). */
function counter(values: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const v of values) out[v] = (out[v] ?? 0) + 1
  return out
}

export async function handle(o: Options): Promise<void> {
  const stdout = outputWrapper(o.stdout)
  const options = {
    team: pyUUID(String(o.team)), source: o.source ?? 'all', apply: Boolean(o.apply),
    actor: o.actor ? pyUUID(String(o.actor)) : null, reason: o.reason ?? '', form_names_only: Boolean(o.form_names_only),
  }
  if (!SOURCES.includes(options.source)) throw new CommandError(`argument --source: invalid choice: '${options.source}' (choose from 'all', 'webcake', 'campaign')`)
  const team = options.team
  if (options.apply && (!options.actor || pyLen(pyStrip(options.reason)) < 10)) {
    throw new CommandError('--apply requires --actor and a reason of at least 10 characters')
  }
  // Read saved source only. No external calls or Sheet/Apps Script access.
  const campaigns: string[] = options.source !== 'webcake' && !options.form_names_only
    ? (await currentDb().query<{ name: string }>('SELECT DISTINCT name FROM crm_domain_campaignday WHERE team_uuid = $1', [team])).rows.map(r => r.name)
    : []
  const inbox = await inboxOf(team)
  const candidates = new Map<string, [string, string]>()
  const setdefault = (k: string, v: [string, string]) => { if (!candidates.has(k)) candidates.set(k, v) }
  for (const name of campaigns) {
    const candidate = repair_encoding(campaign_candidate(name))
    if (candidate && pyLen(candidate) <= 200) setdefault(key(candidate), [candidate, 'campaign_name'])
  }
  let catalog = await load_catalog(team)
  for (const receipt of inbox) {
    if (options.source === 'campaign') break
    if (resolve_webcake(receipt.payload, catalog).reason === 'matched') continue // Do not create offer-title duplicates of a known primary.
    for (let title of form_product_names(receipt.payload)) {
      title = pySplitJoin(repair_encoding(title))
      if (pyLen(title) > 0 && pyLen(title) <= 200) setdefault(key(title), [title, 'form_product_name'])
    }
    if (options.form_names_only) continue
    // Titles identify catalog entries, never a combo's primary product.
    for (let title of product_candidates(receipt.payload)) {
      title = pyStrip(repair_encoding(title))
      if (pyLen(title) > 0 && pyLen(title) <= 200) setdefault(key(title), [title, 'selected_book_title'])
    }
  }
  catalog = await load_catalog(team)
  const existing = new Set(catalog.map(p => p.name_key))
  const fresh = catalog
  const neu = new Map([...candidates.entries()].filter(([, v]) => lookup(v[0], fresh).reason === 'unknown_product'))
  const before = fingerprint(inbox)
  if (options.apply) {
    await atomic(async () => {
      await get_or_create('WriteLock', { id: 1 })
      await currentDb().query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
      const current = await load_catalog(team)
      for (const [k, [name, evidence]] of [...neu.entries()].sort((a, b) => pyStrCmp(a[0], b[0]))) {
        if (lookup(name, current).reason !== 'unknown_product') continue
        const [row, created] = await get_or_create('ProductReference', { team_uuid: team, name_key: k },
          { defaults: { name: name.toUpperCase(), evidence: { type: evidence, discovered: true } } })
        if (created) {
          await createAudit({
            actor_uuid: options.actor!, action: 'product.reference.create', kind: 'product', object_uuid: row.uuid,
            after: { team: String(team), name: row.name }, reason: options.reason,
          })
        }
      }
    })
    catalog = await load_catalog(team)
  } else {
    catalog = new Catalog([...catalog, ...[...neu.entries()].map(([k, v]) => ({ uuid: 'candidate:' + k, name: v[0].toUpperCase(), name_key: k, aliases: [], version: 1 }))])
  }
  const resolved = inbox.map(r => resolve_webcake(r.payload, catalog))
  const campaign_results = campaigns.map(name => resolve_campaign(name, catalog))
  const after = fingerprint(await inboxOf(team))
  stdout.write(pyJsonDumpsU({
    applied: options.apply, team: String(team),
    catalog_existing: existing.size, catalog_candidates: neu.size,
    webcake_receipts: inbox.length, webcake_reasons: counter(resolved.map(r => r.reason)),
    distinct_campaign_names: campaigns.length, campaign_reasons: counter(campaign_results.map(r => r.reason)),
    inbox_unchanged: before === after,
    unresolved_orders: inbox.map((r, i) => [r, resolved[i]] as const).filter(([, m]) => m.reason !== 'matched')
      .map(([r, m]) => ({ receipt: String(r.uuid), order: r.display_id, reason: m.reason })),
  }))
}

/** Command.fingerprint(rows) */
export function fingerprint(rows: InboxRow[]): string {
  const values = rows.map(r => [String(r.uuid), r.product, r.state, r.reason, r.normalized, r.payload_hash, r.receive_count])
  return createHash('sha256').update(pyJsonDumps(values, { sort_keys: true })).digest('hex')
}
