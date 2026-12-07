// crm_domain/campaign_identity_repair.py: operator-only correction of missing source-code bindings; no HTTP endpoint.
//
// Call only with a freshly verified ERP reference set and after a database backup.
// Original published snapshots are retained. No spend, rate or source timestamp changes.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, now } from '@mrerp/core'
import { writeLock } from '../../../core/src/extra/crm-facebook-helpers.js'
import { repairable_history, source_references } from './campaign_identity.js'
import { recognizable } from './campaigns.js'
import { create, save } from './models.js'
import type { CampaignDay, CampaignRecognition, CampaignReset } from './models.js'
import { record_publication } from './report_publication.js'

export class ValueError extends Error {
  constructor(message: string) { super(message); this.name = 'ValueError' }
}

/** Python == on JSON-like values (dicts compare without key order). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]))
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a), kb = Object.keys(b)
    return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && same((a as any)[k], (b as any)[k]))
  }
  return false
}

export interface RepairCounts { rows: number; snapshots: number; employees: Record<string, number> }

/** @transaction.atomic restore_missing(team, start, end, refs, actor, *, apply=False, allowed_uuids=None) */
export async function restore_missing(team: string, start: string, end: string, refs: Record<string, any>[], actor: string,
  { apply = false, allowed_uuids = null }: { apply?: boolean; allowed_uuids?: Iterable<string> | null } = {}): Promise<RepairCounts> {
  return atomic(async () => {
    const db = currentDb()
    if (refs.some(e => e['team_uuid'] !== String(team))) throw new ValueError('Reference outside repair Team')
    await writeLock()
    const conn = (await db.query('SELECT uuid FROM crm_domain_campaignconnection WHERE team_uuid = $1 FOR UPDATE', [team])).rows
    if (conn.length !== 1) throw new Error(conn.length ? 'CampaignConnection.MultipleObjectsReturned' : 'CampaignConnection.DoesNotExist: CampaignConnection matching query does not exist.')
    const source_refs = await source_references(refs)
    const current_codes = new Set(refs.map(e => e['code']))
    const allowed = allowed_uuids === null ? null : new Set(allowed_uuids)
    const aliases = source_refs.filter(e => !current_codes.has(e['code']) && (allowed === null || allowed.has(e['uuid'])))
    const match = (name: string) => recognizable(name, source_refs)
    const changes = new Map<number, Record<string, any>>()
    const histories = new Map<string, CampaignRecognition>()
    // coverage = CampaignCoverage of the Team's accounts within [start, end]
    const coverageWhere = `cv.account_id IN (SELECT a.uuid FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id WHERE c.team_uuid = $1)
      AND cv.date BETWEEN $2 AND $3`
    const published = new Set((await db.query<{ account_id: string; date: string; reset_id: string }>(
      `SELECT cv.account_id, cv.date, cv.reset_id FROM crm_domain_campaigncoverage cv WHERE ${coverageWhere}`, [team, start, end])).rows
      .map(r => `${r.account_id}|${String(r.date)}|${r.reset_id}`))
    const rows = (await db.query<CampaignDay & { reset_account: string; account_code: string }>(
      `SELECT d.*, r.account_id AS reset_account, a.account_id AS account_code FROM crm_domain_campaignday d
         JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id JOIN crm_domain_campaignaccount a ON a.uuid = r.account_id
        WHERE d.reset_id IN (SELECT cv.reset_id FROM crm_domain_campaigncoverage cv WHERE ${coverageWhere})
          AND d.date BETWEEN $2 AND $3 AND d.employee_uuid IS NULL`, [team, start, end])).rows
    for (const row of rows) {
      // Only repair rows that are currently published for this account/day.
      if (!published.has(`${row.reset_account}|${String(row.date)}|${row.reset_id}`)) continue
      const owner = match(row.name)
      if (!owner || !aliases.some(a => same(a, owner))) continue
      const key = JSON.stringify([row.account_code, row.campaign_id])
      if (!histories.has(key)) {
        const recognition = (await db.query<CampaignRecognition>('SELECT * FROM crm_domain_campaignrecognition WHERE account_id = $1 AND campaign_id = $2', [row.account_code, row.campaign_id])).rows[0]
        if (!recognition) throw new Error('CampaignRecognition.DoesNotExist: CampaignRecognition matching query does not exist.')
        histories.set(key, recognition)
      }
      const recognition = histories.get(key)!
      if ((recognition.history as any[]).some(h => h['employee_uuid'] && (h['employee_uuid'] !== owner['uuid'] || (h['team_uuid'] ?? null) !== owner['team_uuid']))) continue
      changes.set(Number(row.id), owner)
    }
    const counts: RepairCounts = { rows: changes.size, snapshots: 0, employees: {} }
    for (const owner of changes.values()) counts.employees[owner['uuid']] = (counts.employees[owner['uuid']] ?? 0) + 1
    const ids = [...changes.keys()]
    const resets = (await db.query<CampaignReset>(
      'SELECT DISTINCT r.* FROM crm_domain_campaignreset r JOIN crm_domain_campaignday d ON d.reset_id = r.uuid WHERE d.id = ANY($1::bigint[])', [ids])).rows
    counts.snapshots = resets.length
    if (!apply || !changes.size) return counts
    const operation = randomUUID()
    for (const original of resets) {
      const { uuid: _old, ...copy } = original
      void _old
      const replacement: CampaignReset = await create('CampaignReset', { ...copy, uuid: randomUUID(), finished_at: now() })
      const days = (await db.query<CampaignDay>('SELECT * FROM crm_domain_campaignday WHERE reset_id = $1', [original.uuid])).rows
      for (const row of days) {
        const owner = changes.get(Number(row.id))
        const { id: _id, ...values } = row
        void _id
        values.reset_id = replacement.uuid
        if (owner) {
          values.employee_uuid = owner['uuid']; values.team_uuid = owner['team_uuid']
          values.employee_code = owner['code']; values.employee_name = owner['name']
          values.basis = 'source_code_restored'
        }
        await create('CampaignDay', values)
      }
      await db.query(`UPDATE crm_domain_campaigncoverage cv SET reset_id = $4 WHERE ${coverageWhere} AND cv.reset_id = $5`, [team, start, end, replacement.uuid, original.uuid])
      await create('Audit', {
        actor_uuid: actor, action: 'campaign.source_code_restore', kind: 'campaign', object_uuid: replacement.uuid,
        before: { snapshot: String(original.uuid) }, after: { operation: String(operation), snapshot: String(replacement.uuid) },
        reason: 'Restore exact historical source code to the same active ERP UUID; raw values unchanged.',
      })
      await record_publication('campaign-identity', replacement.uuid, start, end)
    }
    for (const recognition of histories.values()) {
      let updated = recognition.history as Record<string, any>[]
      for (const owner of aliases) updated = repairable_history(updated, owner, match)
      if (!same(updated, recognition.history)) {
        await create('Audit', {
          actor_uuid: actor, action: 'campaign.source_history_restore', kind: 'campaign', object_uuid: operation,
          before: { recognition: recognition.id, history: recognition.history }, after: { history: updated },
        })
        recognition.history = updated
        await save('CampaignRecognition', recognition, { update_fields: ['history'] })
      }
    }
    return counts
  })
}
