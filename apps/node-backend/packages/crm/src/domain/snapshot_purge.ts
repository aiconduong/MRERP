// crm_domain/snapshot_purge.py — keep only the CPQC snapshot rows reports use (ADR-0082).
//
// Every Meta fetch writes a full snapshot (CampaignReset + CampaignDay rows); reports read only the snapshot that
// CampaignCoverage / EmployeeCampaignCoverage currently point at for each account-day. Rows of a superseded snapshot
// for a day no publication points at are deleted. The CampaignReset record itself is kept (it is tiny and collection
// history, audits and run status refer to it), so nothing but unused cost rows disappears.
//
// Never deleted:
// - rows of any (snapshot, day) still referenced by coverage or an employee overlay;
// - snapshots that are not complete (queued/running/ready/held/failed);
// - snapshots finished less than `min_age` ago (a publication may still be moving to them);
// - snapshots of a collection that is still open, paused or held by a schedule;
// - the original snapshot recorded by a source-code identity repair (audit evidence).
//
// timedelta -> milliseconds. The queryset superseded_rows() returned becomes a small object with count()/ids().
import { currentDb, now } from '@mrerp/core'
import { uuids } from '../../../core/src/extra/crm-reports-py.js'

export const BATCH = 5000
const TEN_MINUTES = 10 * 60 * 1000

/** campaign_collection.OPEN (kept here so the purge does not need the collection module loaded). */
const OPEN = ['collecting', 'ready', 'blocked', 'paused']

export async function protected_resets(): Promise<Set<string>> {
  const db = currentDb()
  const open_jobs = new Set<string>((await db.query<{ job_id: string }>(
    `SELECT i.job_id FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection c ON c.uuid = i.collection_id
     WHERE c.status = ANY($1::text[]) AND i.job_id IS NOT NULL`, [OPEN])).rows.map(r => String(r.job_id)))
  const scheduled = new Set<string>()
  for (const r of (await db.query<{ collection_id: string | null; deferred_collection_id: string | null }>(
    'SELECT collection_id, deferred_collection_id FROM crm_domain_campaignschedule')).rows) {
    for (const c of [r.collection_id, r.deferred_collection_id]) if (c) scheduled.add(String(c))
  }
  if (scheduled.size) {
    for (const r of (await db.query<{ job_id: string }>(
      `SELECT i.job_id FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection c ON c.uuid = i.collection_id
       WHERE i.collection_id = ANY($1::uuid[]) AND i.job_id IS NOT NULL AND c.status = ANY($2::text[])`, [[...scheduled], OPEN])).rows) {
      open_jobs.add(String(r.job_id))
    }
  }
  const originals = new Set<string>()
  for (const r of (await db.query<{ before: any }>(
    `SELECT before FROM crm_domain_audit WHERE action = 'campaign.source_code_restore'`)).rows) {
    const before = r.before
    if (before && typeof before === 'object' && !Array.isArray(before)) {
      const snap = before.snapshot
      if (snap !== null && snap !== undefined && snap !== false && snap !== '' && snap !== 0) originals.add(typeof snap === 'string' ? snap : JSON.stringify(snap))
    }
  }
  return new Set([...open_jobs, ...originals])
}

export interface SupersededRows {
  where: string
  params: unknown[]
  /** queryset.count() */
  count(): Promise<number>
  /** values_list('pk', flat=True)[:limit] */
  ids(limit: number): Promise<number[]>
}

export async function superseded_rows(account_ids: Iterable<unknown> | null = null, dates: Iterable<unknown> | null = null, min_age: number = TEN_MINUTES): Promise<SupersededRows> {
  const params: unknown[] = [new Date(now().getTime() - min_age).toISOString()]
  const where = [
    `r.status = 'complete'`, 'r.finished_at < $1',
    'NOT EXISTS (SELECT 1 FROM crm_domain_campaigncoverage c WHERE c.reset_id = d.reset_id AND c.date = d.date)',
    'NOT EXISTS (SELECT 1 FROM crm_domain_employeecampaigncoverage e WHERE e.reset_id = d.reset_id AND e.date = d.date)',
  ]
  if (account_ids !== null) { params.push(uuids(account_ids)); where.push(`r.account_id = ANY($${params.length}::uuid[])`) }
  if (dates !== null) { params.push([...dates].map(String)); where.push(`d.date = ANY($${params.length}::date[])`) }
  const keep = await protected_resets()
  if (keep.size) { params.push(uuids(keep)); where.push(`NOT (d.reset_id = ANY($${params.length}::uuid[]))`) }
  const sql = `FROM crm_domain_campaignday d JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id WHERE ${where.join(' AND ')}`
  return {
    where: sql, params,
    async count() { return Number((await currentDb().query<{ n: number }>(`SELECT count(*)::int AS n ${sql}`, params)).rows[0].n) },
    async ids(limit: number) {
      return (await currentDb().query<{ id: number }>(`SELECT d.id ${sql} LIMIT ${Math.max(0, Math.floor(limit))}`, params)).rows.map(r => Number(r.id))
    },
  }
}

/** Delete unused rows in batches; returns the number of rows deleted. Safe to repeat. */
export async function purge_superseded(account_ids: Iterable<unknown> | null = null, dates: Iterable<unknown> | null = null, min_age: number = TEN_MINUTES, limit: number | null = null): Promise<number> {
  const accounts = account_ids === null ? null : [...account_ids]
  const days = dates === null ? null : [...dates]
  let deleted = 0
  while (limit === null || deleted < limit) {
    const ids = await (await superseded_rows(accounts, days, min_age)).ids(BATCH)
    if (!ids.length) break
    deleted += (await currentDb().query('DELETE FROM crm_domain_campaignday WHERE id = ANY($1::bigint[])', [ids])).rowCount
  }
  return deleted
}

/** Called on commit of a publication: drop older rows of the same account-days. Best effort. */
export async function purge_after_publication(account_id: unknown, days: Iterable<unknown>): Promise<void> {
  try {
    await purge_superseded([account_id], [...days])
  } catch {
    // A failed cleanup never affects the publication; the periodic purge retries.
  }
}
