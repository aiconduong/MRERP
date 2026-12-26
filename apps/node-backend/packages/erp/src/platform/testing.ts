// Test harness for ERP modules: PGlite with the production schema + permission reference data, a Fastify app
// with the real ERP middleware, and fixture builders. Mirrors django.test.TestCase + APIClient.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  type App, type Db, Session, type Settings, createApp, makePassword, type Runtime, runWith, mask, memoryCache, newSecret, pgliteDb, saveSession,
  sessionAuthHash, BACKEND, sessionAuthentication,
} from '@mrerp/core'
import { type ErpConfig, erpMiddleware } from './identity.js'

const SCHEMA = fileURLToPath(new URL('../../../../schema/', import.meta.url))
export const TEST_SECRET = 'node-test-secret-key-0123456789-abcdefghijklmnopqrstuvwxyz'

export const testSettings = (over: Partial<Settings> = {}): Settings => ({
  env: 'test', secretKey: TEST_SECRET, trustProxyHeaders: false, allowedHosts: [], csrfTrustedOrigins: ['http://testserver'],
  sessionCookieName: 'sessionid', csrfCookieName: 'csrftoken', secureCookies: false, ...over,
})

export async function erpTestDb(): Promise<Db> {
  return pgliteDb([readFileSync(SCHEMA + 'erp.sql', 'utf8'), readFileSync(SCHEMA + 'erp-reference.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-sheet-time.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-actions.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-group.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-list.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-tag-all.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-live.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-more.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-fade.sql', 'utf8'), readFileSync(SCHEMA + 'erp-wall.sql', 'utf8'), readFileSync(SCHEMA + 'erp-feed-interactions.sql', 'utf8'), readFileSync(SCHEMA + 'erp-work.sql', 'utf8'), readFileSync(SCHEMA + 'erp-notes.sql', 'utf8'), readFileSync(SCHEMA + 'erp-docs.sql', 'utf8'), readFileSync(SCHEMA + 'erp-org-chart.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-hr-follower.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-hr-follower-list.sql', 'utf8'), readFileSync(SCHEMA + 'erp-calendar-repeat.sql', 'utf8'), readFileSync(SCHEMA + 'erp-star-wallets.sql', 'utf8'), readFileSync(SCHEMA + 'erp-star-one-wallet.sql', 'utf8'), readFileSync(SCHEMA + 'erp-hire-details.sql', 'utf8'), readFileSync(SCHEMA + 'erp-employee-contact.sql', 'utf8'), readFileSync(SCHEMA + 'erp-profile-approval.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-wifi-only.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-networks.sql', 'utf8'), readFileSync(SCHEMA + 'erp-network-hidden.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-sheet.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-sheet-source.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-sheet-totals.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-fix.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-grace.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-halfday.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-wifi-device.sql', 'utf8'), readFileSync(SCHEMA + 'erp-clock-any-phone.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-late.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-early.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-out.sql', 'utf8'), readFileSync(SCHEMA + 'erp-role-matrix.sql', 'utf8'), readFileSync(SCHEMA + 'erp-kanban-access.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-company-remote.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-company-people.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-company-credit.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-remote-half.sql', 'utf8'), readFileSync(SCHEMA + 'erp-leave-cancel.sql', 'utf8'), readFileSync(SCHEMA + 'erp-crm-pause.sql', 'utf8'), readFileSync(SCHEMA + 'erp-second-team-career.sql', 'utf8'), readFileSync(SCHEMA + 'erp-reward-funds.sql', 'utf8'), readFileSync(SCHEMA + 'erp-reward-fund-details.sql', 'utf8'), readFileSync(SCHEMA + 'erp-reports.sql', 'utf8'), readFileSync(SCHEMA + 'erp-calendar-checkin.sql', 'utf8'), readFileSync(SCHEMA + 'erp-late-fines.sql', 'utf8'), readFileSync(SCHEMA + 'erp-report-desk.sql', 'utf8'), readFileSync(SCHEMA + 'erp-todo.sql', 'utf8'), readFileSync(SCHEMA + 'erp-todo-detail.sql', 'utf8'), readFileSync(SCHEMA + 'erp-task-links.sql', 'utf8'), readFileSync(SCHEMA + 'erp-role-report.sql', 'utf8'), readFileSync(SCHEMA + 'erp-role-seen.sql', 'utf8'), readFileSync(SCHEMA + 'erp-feedback.sql', 'utf8'), readFileSync(SCHEMA + 'erp-feedback-attachments.sql', 'utf8'), readFileSync(SCHEMA + 'erp-feedback-votes.sql', 'utf8'), readFileSync(SCHEMA + 'erp-feedback-replies.sql', 'utf8'), readFileSync(SCHEMA + 'erp-employee-avatar.sql', 'utf8'), readFileSync(SCHEMA + 'erp-tech-title.sql', 'utf8'), readFileSync(SCHEMA + 'erp-permission-grants.sql', 'utf8'), readFileSync(SCHEMA + 'erp-start-screen.sql', 'utf8'), readFileSync(SCHEMA + 'erp-payroll.sql', 'utf8'), readFileSync(SCHEMA + 'erp-push.sql', 'utf8'), readFileSync(SCHEMA + 'erp-fund-ledger.sql', 'utf8'), readFileSync(SCHEMA + 'erp-request-kinds.sql', 'utf8'), readFileSync(SCHEMA + 'erp-fund-roles.sql', 'utf8'), readFileSync(SCHEMA + 'erp-request-advance.sql', 'utf8'), readFileSync(SCHEMA + 'erp-request-beneficiary.sql', 'utf8'), readFileSync(SCHEMA + 'erp-request-mismatch.sql', 'utf8'), readFileSync(SCHEMA + 'erp-request-recurring.sql', 'utf8'), readFileSync(SCHEMA + 'erp-fund-scope.sql', 'utf8'), readFileSync(SCHEMA + 'erp-report-duty.sql', 'utf8'), readFileSync(SCHEMA + 'erp-feedback-reopen-request.sql', 'utf8'), readFileSync(SCHEMA + 'erp-chat-full-rights.sql', 'utf8'), readFileSync(SCHEMA + 'erp-star-names-and-gifts.sql', 'utf8')])
}

export interface TestApp {
  app: App
  db: Db
  config: ErpConfig
  client: TestClient
  /** Shared runtime (db, cache, config, now, fetch, enqueue); mutate now/fetch/enqueue in tests. */
  rt: Runtime
  /** Run ported functions directly (outside a request) with this runtime. */
  run<T>(fn: () => T): T
}

/** registerModules: each ERP module's register(app). */
export async function erpTestApp(registerModules: ((app: App) => void)[], over: { config?: Partial<ErpConfig>; settings?: Partial<Settings>; db?: Db } = {}): Promise<TestApp> {
  const db = over.db ?? await erpTestDb()
  const config: ErpConfig = { env: 'test', identityMode: 'mock', cache: memoryCache(), crmBridgePublicKeysPath: '', resetPassword: 'matkhaucuatoi', extra: {}, ...over.config }
  const settings = testSettings(over.settings)
  const rt: Runtime = { db, cache: config.cache, config, enqueue: () => {} }
  const app = createApp({ settings, db, middleware: erpMiddleware(config), authenticate: sessionAuthentication, runtime: rt })
  for (const r of registerModules) r(app)
  await app.fastify.ready()
  return { app, db, config, client: new TestClient(app, db, settings), rt, run: fn => runWith(rt, fn) }
}

// ---------------------------------------------------------------- fixtures
export async function makeUser(db: Db, o: { username: string; password?: string; groups?: string[]; perms?: string[]; superuser?: boolean; active?: boolean }): Promise<number> {
  const r = await db.query<{ id: number }>(
    `INSERT INTO auth_user (password, last_login, is_superuser, username, first_name, last_name, email, is_staff, is_active, date_joined)
     VALUES ($1, NULL, $2, $3, '', '', '', false, $4, now()) RETURNING id`,
    [o.password ? makePassword(o.password, 'testsalt', 1000) : '!unusable', !!o.superuser, o.username, o.active ?? true])
  const id = r.rows[0].id
  for (const g of o.groups ?? []) {
    let gid = (await db.query<{ id: number }>('SELECT id FROM auth_group WHERE name = $1', [g])).rows[0]?.id
    if (!gid) gid = (await db.query<{ id: number }>('INSERT INTO auth_group (name) VALUES ($1) RETURNING id', [g])).rows[0].id
    await db.query('INSERT INTO auth_user_groups (user_id, group_id) VALUES ($1, $2)', [id, gid])
  }
  for (const p of o.perms ?? []) {
    const [app_label, codename] = p.split('.')
    const pid = (await db.query<{ id: number }>('SELECT p.id FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id WHERE ct.app_label = $1 AND p.codename = $2', [app_label, codename])).rows[0]?.id
    if (!pid) throw new Error(`Unknown permission ${p}`)
    await db.query('INSERT INTO auth_user_user_permissions (user_id, permission_id) VALUES ($1, $2)', [id, pid])
  }
  return id
}

export async function makeTeam(db: Db, o: { code: string; name?: string; active?: boolean }): Promise<string> {
  const uuid = randomUUID()
  await db.query(`INSERT INTO people_domain_team (created_at, updated_at, uuid, code, name, is_active, department_id, ads_unit_split)
    VALUES (now(), now(), $1, $2, $3, $4, NULL, false)`, [uuid, o.code, o.name ?? o.code, o.active ?? true])
  return uuid
}

export async function makeEmployee(db: Db, o: { code: string; userId?: number | null; name?: string; status?: string; teamId?: string | null; rank?: string; mustChangePassword?: boolean }): Promise<string> {
  const uuid = randomUUID()
  await db.query(`INSERT INTO people_domain_employee (created_at, updated_at, uuid, employee_code, display_name, national_id, date_of_birth, address,
      job_title, rank, employment_status, version, department_id, identity_user_id, team_id, joined_on, market, ads_code)
    VALUES (now(), now(), $1, $2, $3, NULL, NULL, '', '', $4, $5, 1, NULL, $6, $7, NULL, '', '')`,
    [uuid, o.code, o.name ?? o.code, o.rank ?? 'staff', o.status ?? 'official', o.userId ?? null, o.teamId ?? null])
  if (o.mustChangePassword !== undefined) {
    await db.query(`INSERT INTO people_domain_employeeaccountstate (must_change_password, revoked_group_names, previous_active_status, updated_at, employee_id)
      VALUES ($1, '[]', NULL, now(), $2)`, [o.mustChangePassword, uuid])
  }
  return uuid
}

export async function makeLeader(db: Db, teamId: string, leaderEmployeeId: string) {
  await db.query('INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id) VALUES (now(), now(), $1, $2, $3)', [randomUUID(), leaderEmployeeId, teamId])
}

// ---------------------------------------------------------------- client
export interface Res { status: number; headers: Record<string, any>; text: string; json: any }

export class TestClient {
  private sessionKey: string | null = null
  private csrfSecret = newSecret()
  /** Extra cookies a test chooses to send (e.g. one device's own cookie); never filled automatically. */
  cookies: Record<string, string> = {}
  constructor(private app: App, private db: Db, private settings: Settings) {}

  /** APIClient.force_login: a real Django session row for the user (native fields included). */
  async login(userId: number, extra: Record<string, unknown> = {}) {
    const pw = (await this.db.query<{ password: string }>('SELECT password FROM auth_user WHERE id = $1', [userId])).rows[0].password
    const now = Date.now() / 1000
    const s = new Session(null, { _auth_user_id: String(userId), _auth_user_backend: BACKEND, _auth_user_hash: sessionAuthHash(pw, this.settings.secretKey), native_started: now, native_seen: now, _session_expiry: 28800, ...extra })
    await saveSession(this.db, s, this.settings.secretKey)
    this.sessionKey = s.key
  }

  logout() { this.sessionKey = null }

  async request(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> {
    const cookies = [`${this.settings.csrfCookieName}=${this.csrfSecret}`]
    if (this.sessionKey) cookies.push(`${this.settings.sessionCookieName}=${this.sessionKey}`)
    for (const [k, v] of Object.entries(this.cookies)) cookies.push(`${k}=${v}`)
    const isJson = body !== undefined && !(Buffer.isBuffer(body)) && typeof body !== 'string'
    const r = await this.app.fastify.inject({
      method: method as any, url,
      headers: { host: 'testserver', cookie: cookies.join('; '), 'x-csrftoken': mask(this.csrfSecret), ...(isJson ? { 'content-type': 'application/json' } : {}), ...headers },
      payload: isJson ? JSON.stringify(body) : (body as any),
    })
    for (const c of ([] as string[]).concat(r.headers['set-cookie'] ?? [])) {
      const [kv] = c.split(';'); const [k, v] = kv.split('=')
      if (k === this.settings.sessionCookieName) this.sessionKey = v && v !== '""' ? v : null
      if (k === this.settings.csrfCookieName && v) this.csrfSecret = v
    }
    let json: any
    try { json = JSON.parse(r.body) } catch { json = undefined }
    return { status: r.statusCode, headers: r.headers, text: r.body, json }
  }
  get(url: string, headers?: Record<string, string>) { return this.request('GET', url, undefined, headers) }
  post(url: string, body?: unknown, headers?: Record<string, string>) { return this.request('POST', url, body, headers) }
  patch(url: string, body?: unknown, headers?: Record<string, string>) { return this.request('PATCH', url, body, headers) }
  put(url: string, body?: unknown, headers?: Record<string, string>) { return this.request('PUT', url, body, headers) }
  delete(url: string, headers?: Record<string, string>) { return this.request('DELETE', url, undefined, headers) }
}
