// Test harness for the identity/config ports: like platform erpTestApp, but the request pipeline is the ported
// settings.MIDDLEWARE chain (config/middleware.ts) and the ERP exception handler, so identity middleware is exercised.
import { type App, type Db, type Runtime, type Settings, createApp, memoryCache, runWith, sessionAuthentication } from '@mrerp/core'
import type { ErpConfig } from '../platform/identity.js'
import { TestClient, type TestApp, erpTestDb, testSettings } from '../platform/testing.js'
import { api_exception_handler } from './exceptions.js'
import { erp_middleware } from './middleware.js'
import type { ErpRuntimeConfig } from './settings.js'

export async function identityTestApp(registerModules: ((app: App) => void)[], over: { config?: Partial<ErpRuntimeConfig>; settings?: Partial<Settings>; db?: Db } = {}): Promise<TestApp> {
  const db = over.db ?? await erpTestDb()
  const config: ErpRuntimeConfig = { env: 'test', identityMode: 'mock', cache: memoryCache(), crmBridgePublicKeysPath: '', resetPassword: 'matkhaucuatoi', extra: {}, ...over.config }
  const settings = testSettings(over.settings)
  const rt: Runtime = { db, cache: config.cache, config, enqueue: () => {} }
  const app = createApp({ settings, db, middleware: erp_middleware(config as ErpConfig), authenticate: sessionAuthentication, errorBody: api_exception_handler, runtime: rt })
  for (const r of registerModules) r(app)
  await app.fastify.ready()
  return { app, db, config, client: new TestClient(app, db, settings), rt, run: fn => runWith(rt, fn) }
}

/** A second browser on the same app (APIClient()). */
export const newClient = (t: TestApp) => new TestClient(t.app, t.db, testSettings())

/** Reads the Django session of a TestClient (client.session). */
export async function clientSession(t: TestApp, client: TestClient = t.client): Promise<Record<string, any>> {
  const { loadSession } = await import('@mrerp/core')
  const key = (client as any).sessionKey as string | null
  if (!key) return {}
  return (await loadSession(t.db, key, testSettings().secretKey)).data
}

/** Writes values into the Django session of a TestClient (session[...] = ...; session.save()). */
export async function updateClientSession(t: TestApp, values: Record<string, unknown>, client: TestClient = t.client): Promise<void> {
  const { loadSession, saveSession } = await import('@mrerp/core')
  const key = (client as any).sessionKey as string | null
  if (!key) throw new Error('No session')
  const s = await loadSession(t.db, key, testSettings().secretKey)
  for (const [k, v] of Object.entries(values)) s.set(k, v)
  await saveSession(t.db, s, testSettings().secretKey)
}

export const sessionKeyOf = (client: TestClient): string | null => (client as any).sessionKey ?? null
export const setSessionKey = (client: TestClient, key: string | null) => { (client as any).sessionKey = key }

/** people_domain seed_demo equivalent for these tests (groups carry the production permissions of erp-reference.sql). */
export async function seedDemo(db: Db, password: string) {
  const { makeEmployee, makeLeader, makeTeam, makeUser } = await import('../platform/testing.js')
  const alpha = await makeTeam(db, { code: 'ALPHA', name: 'Alpha' })
  const beta = await makeTeam(db, { code: 'BETA', name: 'Beta' })
  const demos: [string, string, string, string, string | null, string][] = [
    ['ceo.demo', 'CEO01', 'ceo', 'People CEO', null, 'Nguyễn Hoàng Nam'],
    ['hr.demo', 'HRA01', 'staff', 'People HR', null, 'Trần Thu Trang'],
    ['leader.demo', 'LDR01', 'leader', 'People Leader', alpha, 'Lê Quốc Huy'],
    ['staff.demo', 'STF01', 'staff', 'People Staff', alpha, 'Nguyễn Minh Anh'],
    ['other.demo', 'OTH01', 'staff', 'People Staff', beta, 'Phạm Ngọc Mai'],
  ]
  const users: Record<string, number> = {}, employees: Record<string, string> = {}
  for (const [username, code, rank, group, team, name] of demos) {
    users[username] = await makeUser(db, { username, password, groups: [group] })
    employees[username] = await makeEmployee(db, { code, userId: users[username], name, rank, teamId: team })
  }
  await makeEmployee(db, { code: 'TRY-ALPHA-01', name: 'Đỗ Tuấn Kiệt', status: 'probation', teamId: alpha })
  await makeLeader(db, alpha, employees['leader.demo'])
  return { users, employees, alpha, beta }
}
