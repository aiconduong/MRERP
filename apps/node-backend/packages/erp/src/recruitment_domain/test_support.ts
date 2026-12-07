// Shared fixtures for the recruitment_domain tests (not a test file): the seed_demo world on PGlite, the
// dashboard_domain notify stand-ins (until that module is ported), multipart bodies and small date helpers.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { type AuthUser, authUser, localDate, makePassword, userById } from '@mrerp/core'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import * as interviews from './interviews.js'
import { register as registerPublic } from './public_urls.js'
import * as services from './services.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

/** dashboard_domain.services.notify / notify_many stand-ins: same rows, same deduplication rule. */
export async function installNotify(t: TestApp): Promise<void> {
  const path = '../dashboard_domain/services.js'
  try {
    const mod: any = await import(/* @vite-ignore */ path)
    if (typeof mod.notify === 'function') { services._deps.notify = null; interviews._deps.notify_many = null; return }
  } catch { /* not ported yet */ }
  const notify = async (o: { recipient: { uuid: string }; kind: string; title: string; body: string; target_type: string; target_uuid?: string | null; deduplication_key?: string | null }) => {
    const { currentDb } = await import('@mrerp/core')
    const r = await currentDb().query(
      `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, now(), $8) ON CONFLICT (deduplication_key) DO NOTHING RETURNING uuid`,
      [randomUUID(), o.kind, o.title, Array.from(o.body).slice(0, 500).join(''), o.target_type, o.target_uuid ?? null, o.deduplication_key ?? null, o.recipient.uuid])
    return r.rows[0] ?? null
  }
  services._deps.notify = notify
  interviews._deps.notify_many = async o => {
    for (const recipient of o.recipients) {
      await notify({ recipient, kind: o.kind, title: o.title, body: o.body, target_type: o.target_type, target_uuid: o.target_uuid,
        deduplication_key: o.key_prefix ? `${o.key_prefix}:${recipient.uuid}` : null })
    }
  }
}

export const PASSWORD = 'Test-Only-1234!'

export async function demoApp() {
  const media = mkdtempSync(join(tmpdir(), 'recruitment-media-'))
  const t = await erpTestApp([register, registerPublic], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
  await installNotify(t)
  await t.run(() => seed_demo({ password: PASSWORD, stdout: { write: () => true } }))
  const rows = (await t.db.query<{ username: string; id: number }>(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows
  const ids: Record<string, number> = Object.fromEntries(rows.map(r => [r.username, r.id]))
  const d = {
    t, media, ids,
    login: (username: string) => t.client.login(ids[username]),
    user: async (username: string): Promise<AuthUser> => authUser(t.db, (await userById(t.db, ids[username]))!),
    team: async (code: string) => (await t.db.query('SELECT * FROM people_domain_team WHERE code = $1', [code])).rows[0],
    employee: async (code: string) => (await t.db.query('SELECT * FROM people_domain_employee WHERE employee_code = $1', [code])).rows[0],
    profile: async (username: string) => (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [ids[username]])).rows[0],
    setActive: (username: string, active: boolean) => t.db.query('UPDATE auth_user SET is_active = $1 WHERE id = $2', [active, ids[username]]),
    setStatus: (username: string, status: string) => t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE identity_user_id = $2', [status, ids[username]]),
    clearGroups: (username: string) => t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [ids[username]]),
    /** for group in user.groups.all(): group.permissions.remove(Permission(codename)) */
    removeGroupPerm: (username: string, codename: string) => t.db.query(
      `DELETE FROM auth_group_permissions WHERE group_id IN (SELECT group_id FROM auth_user_groups WHERE user_id = $1)
       AND permission_id IN (SELECT id FROM auth_permission WHERE codename = $2)`, [ids[username], codename]),
    addUserPerm: (username: string, app_label: string, codename: string) => t.db.query(
      `INSERT INTO auth_user_user_permissions (user_id, permission_id) SELECT $1, p.id FROM auth_permission p
       JOIN django_content_type ct ON ct.id = p.content_type_id WHERE ct.app_label = $2 AND p.codename = $3`, [ids[username], app_label, codename]),
  }
  return d
}
export type Demo = Awaited<ReturnType<typeof demoApp>>

/** timezone.localdate() + timedelta(days=n) */
export function today(days = 0): string {
  const base = localDate(new Date())
  const d = new Date(`${base}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const DEFAULT_FOLDER = '46072b6e-e720-45c6-b013-99ba27c1695a'

/** Document.objects.create(...) (the default folder row is created on first use). */
export async function makeDocument(t: TestApp, o: { title: string; category: string; scope: string; owner: string; external_url: string; archived_at?: string | null }): Promise<string> {
  await t.db.query(`INSERT INTO documents_domain_documentfolder (created_at, updated_at, uuid, name, version) VALUES (now(), now(), $1, 'Chung', 1)
    ON CONFLICT DO NOTHING`, [DEFAULT_FOLDER])
  const uuid = randomUUID()
  await t.db.query(`INSERT INTO documents_domain_document (created_at, updated_at, uuid, title, description, category, scope, archived_at, archived_by_id, owner_id, external_url, folder_id)
    VALUES (now(), now(), $1, $2, '', $3, $4, $5, NULL, $6, $7, $8)`, [uuid, o.title, o.category, o.scope, o.archived_at ?? null, o.owner, o.external_url, DEFAULT_FOLDER])
  return uuid
}

export async function makeJDContent(t: TestApp, document: string, source_url: string, content: string) {
  await t.db.query(`INSERT INTO recruitment_domain_recruitmentjdcontent (created_at, updated_at, source_url, content, document_id) VALUES (now(), now(), $1, $2, $3)`,
    [source_url, content, document])
}

/** HiringRequest.objects.create(...) with the model defaults. */
export async function makeHiringRequest(t: TestApp, o: Record<string, unknown> & { team_id: string; requester_id: string; title: string }): Promise<string> {
  const row: Record<string, unknown> = {
    created_at: new Date(), updated_at: new Date(), uuid: randomUUID(), headcount: 1, justification: '', status: 'draft', review_note: '', reviewed_at: null,
    reviewer_id: null, benefits: '', deadline: null, description: '', employment_type: '', location: '', requirements: '', utilization_plan: '',
    jd_document_id: null, jd_url: '', ...o,
  }
  const cols = Object.keys(row)
  await t.db.query(`INSERT INTO recruitment_domain_hiringrequest (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map(c => row[c]))
  return row.uuid as string
}

export async function makeOpening(t: TestApp, o: Record<string, unknown> & { team_id: string; hiring_request_id: string; title: string }): Promise<string> {
  const row: Record<string, unknown> = { created_at: new Date(), updated_at: new Date(), uuid: randomUUID(), status: 'open', closed_at: null, published_at: null, slug: null, ...o }
  const cols = Object.keys(row)
  await t.db.query(`INSERT INTO recruitment_domain_jobopening (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map(c => row[c]))
  return row.uuid as string
}

export async function makeCandidate(t: TestApp, o: { full_name: string; email?: string; phone?: string }): Promise<string> {
  const uuid = randomUUID()
  await t.db.query(`INSERT INTO recruitment_domain_candidate (created_at, updated_at, uuid, full_name, email, phone, source, anonymized_at) VALUES (now(), now(), $1, $2, $3, $4, '', NULL)`,
    [uuid, o.full_name, o.email ?? '', o.phone ?? ''])
  return uuid
}

export async function makeApplication(t: TestApp, o: Record<string, unknown> & { candidate_id: string; opening_id: string }): Promise<string> {
  const row: Record<string, unknown> = {
    created_at: new Date(), updated_at: new Date(), uuid: randomUUID(), stage: 'new', retention_until: null, version: 1, converted_employee_id: null,
    created_by_id: null, consent_at: null, introduction: '', interview_at: null, interviewer_name: '', recruiter_note: '', ...o,
  }
  const cols = Object.keys(row)
  await t.db.query(`INSERT INTO recruitment_domain_application (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map(c => row[c]))
  return row.uuid as string
}

export interface Upload { name: string; data: Buffer; type: string }

/** format="multipart" body: text fields plus file fields. */
export function multipart(fields: Record<string, unknown>, files: Record<string, Upload | Upload[]> = {}) {
  const boundary = 'BoUnDaRyrecruitmentx'
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    if (v === null || v === undefined) continue
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`))
  }
  for (const [field, list] of Object.entries(files)) {
    for (const f of ([] as Upload[]).concat(list)) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`))
      parts.push(f.data, Buffer.from('\r\n'))
    }
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}
