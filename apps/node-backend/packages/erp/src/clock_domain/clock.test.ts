// ADR-0154: phone clock-in + review (copy of work.mrecom.vn) — roles and scope, office wifi, quick mode, review queue,
// the month attendance row, Excel days kept, and the passkey (Face ID / fingerprint) mode with a software authenticator.
import { createHash, generateKeyPairSync, randomBytes, sign as signData } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { register } from './urls.js'
import { cmpCode, codeRequired, dayWorkdays, deviceLabel, hidesAddress, validEntry, vnParts } from './views.js'

const B = '/api/v1/attendance-clock'
const PHONE = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' }
const DESK = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' }
const ORIGIN = 'http://testserver' // the test client speaks http; CSRF compares Origin with the scheme
/** The device cookie a response set (the test client keeps only what a test puts in `client.cookies`). */
const deviceCookie = (r: { headers: Record<string, any> }) => /att_dev=([^;]+)/.exec(String(r.headers['set-cookie'] ?? ''))?.[1] ?? ''

// ---------------------------------------------------------------- a software passkey
function cbor(v: any): Buffer {
  const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n])
    : Buffer.from([(major << 5) | 25, n >> 8, n & 255]))
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v)
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v])
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]) }
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)])
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])])
  throw new Error('cbor')
}
const b64u = (b: Buffer) => b.toString('base64url')
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest()
class Phone {
  keys = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  credId = randomBytes(16)
  counter = 0
  clientData(type: string, challenge: string, origin = ORIGIN) { return Buffer.from(JSON.stringify({ type, challenge, origin })) }
  create(opts: any) {
    const jwk = this.keys.publicKey.export({ format: 'jwk' }) as any
    const cose = cbor(new Map<number, any>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]))
    const len = Buffer.alloc(2); len.writeUInt16BE(this.credId.length)
    const authData = Buffer.concat([sha(opts.rp.id), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), len, this.credId, cose])
    return {
      id: b64u(this.credId), rawId: b64u(this.credId), type: 'public-key',
      response: { clientDataJSON: b64u(this.clientData('webauthn.create', opts.challenge)), attestationObject: b64u(cbor(new Map<string, any>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))), transports: ['internal'] },
    }
  }
  get(opts: any, o: { uv?: boolean; origin?: string } = {}) {
    this.counter++
    const c = Buffer.alloc(4); c.writeUInt32BE(this.counter)
    const authData = Buffer.concat([sha(opts.rpId), Buffer.from([o.uv === false ? 0x01 : 0x05]), c])
    const cd = this.clientData('webauthn.get', opts.challenge, o.origin)
    const signature = signData('sha256', Buffer.concat([authData, sha(cd)]), { key: this.keys.privateKey, dsaEncoding: 'der' })
    return { id: b64u(this.credId), rawId: b64u(this.credId), type: 'public-key', response: { clientDataJSON: b64u(cd), authenticatorData: b64u(authData), signature: b64u(signature), userHandle: null } }
  }
}

/** What the page sends: this browser's id and the phone's hardware. */
const web = (device_id: string, sw = 844) => ({ device_id, fp: { sw, sh: 390, dpr: 3 } })

describe('clock_domain', () => {
  let t: TestApp
  const uid: Record<string, number> = {}
  const emp: Record<string, string> = {}
  const team: Record<string, string> = {}
  let saved: string | undefined

  beforeAll(() => { saved = process.env.MRERP_WEBAUTHN_RP_IDS; process.env.MRERP_WEBAUTHN_RP_IDS = 'testserver' })
  afterAll(() => { if (saved === undefined) delete process.env.MRERP_WEBAUTHN_RP_IDS; else process.env.MRERP_WEBAUTHN_RP_IDS = saved })

  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; team?: string; status?: string; superuser?: boolean } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'], superuser: o.superuser })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, status: o.status, name: key, teamId: o.team ? team[o.team] : null })
  }
  const as = (key: string) => t.client.login(uid[key])
  const setOffice = async (o: Record<string, unknown>) => {
    await as('hr')
    expect((await t.client.put(`${B}/config/`, { ip_prefixes: '127.0.0.1', ...o })).status).toBe(200)
  }
  const record = async (key: string) => (await t.db.query<{ data: any; sha256: string }>(
    `SELECT r.data, b.sha256 FROM leave_domain_attendancerecord r JOIN leave_domain_attendanceimport b ON b.uuid = r.batch_id WHERE r.employee_id = $1`, [emp[key]])).rows

  beforeEach(async () => {
    t = await erpTestApp([register])
    team.a = await makeTeam(t.db, { code: 'TA', name: 'EDU TEST' })
    team.b = await makeTeam(t.db, { code: 'TB', name: 'THÁI FACEBOOK' })
    await make('ceo', 'MRE001', { rank: 'ceo', groups: ['People CEO'] })
    await make('boss2', 'MRE002', { team: 'a' })
    await make('hr', 'MRE054', { groups: ['People HR'] })
    await make('lead', 'MRE010', { team: 'a', groups: ['People Leader'] })
    await make('anna', 'MRE020', { team: 'a' })
    await make('binh', 'MRE030', { team: 'b' })
    await make('admin', 'MRE0', { superuser: true })
    await makeLeader(t.db, team.a, emp.lead)
  })

  it('list starts at MRE003; HR sees everyone, Leader only their Team and read-only, staff nothing', async () => {
    expect(codeRequired('MRE003', 'MRE003')).toBe(true)
    expect(codeRequired('MRE200', 'MRE003')).toBe(true)
    expect(codeRequired('MRE002', 'MRE003')).toBe(false)
    expect(codeRequired('MRE0', 'MRE003')).toBe(false)
    expect(codeRequired('ABC010', 'MRE003')).toBe(false)

    await as('hr')
    const all = (await t.client.get(`${B}/today/`)).json
    expect(all.can_review).toBe(true)
    expect(all.people.map((p: any) => p.employee_code).sort()).toEqual(['MRE010', 'MRE020', 'MRE030', 'MRE054'])

    await as('lead')
    const mine = await t.client.get(`${B}/today/`)
    expect(mine.status).toBe(200)
    expect(mine.json.can_review).toBe(false)
    expect(mine.json.people.map((p: any) => p.employee_code).sort()).toEqual(['MRE010', 'MRE020'])
    for (const url of ['review/', 'people/', 'config/', 'devices/', 'audit/', 'verify-chain/']) expect((await t.client.get(`${B}/${url}`)).status).toBe(403)

    await as('anna')
    expect((await t.client.get(`${B}/today/`)).status).toBe(403)
    expect((await t.client.get(`${B}/review/`)).status).toBe(403)
    expect((await t.client.put(`${B}/config/`, { ip_prefixes: '1.2.3.4' })).status).toBe(403)
  })

  // User 22/12/2026: an iPhone on the office wifi with iCloud Private Relay was told "Không phải wifi công ty".
  it('says when the phone hides its address, and still refuses to clock in', async () => {
    expect(['104.28.68.151', '172.225.56.9', '146.75.1.1', '2a02:26f7:c9c8::1', '2a09:bac2::5'].map(hidesAddress)).toEqual([true, true, true, true, true])
    expect(['123.16.156.54', '192.168.0.182', '104.29.1.1', '10.4.28.1', '172.22.5.1', '2001:ee0:4f5a::1', ''].map(hidesAddress)).toEqual(Array(7).fill(false))
    await setOffice({ ip_prefixes: '123.16.156.54' })
    // As on the server: the proxy passes the phone's address on.
    const web = await erpTestApp([register], { db: t.db, config: { extra: { MRERP_TRUST_PROXY_HEADERS: 'true' } } })
    await web.client.login(uid.anna)
    const from = (ip: string) => ({ ...PHONE, 'x-real-ip': ip })
    const wifi = async (ip: string) => (await web.client.get(`${B}/status/`, from(ip))).json.wifi
    expect(await wifi('104.28.68.151')).toMatchObject({ ok: false, hidden: true, ip: null })
    expect(await wifi('113.185.41.197')).toMatchObject({ ok: false, hidden: false }) // 4G or another wifi
    expect(await wifi('123.16.156.54')).toMatchObject({ ok: true, hidden: false })
    expect((await web.client.post(`${B}/punch/`, { type: 'in' }, from('104.28.68.151'))).status).toBe(403)
  })

  it('quick mode: office wifi required, phone only, writes the month attendance', async () => {
    await as('anna')
    expect((await t.client.post(`${B}/punch/`, { type: 'in' }, PHONE)).status).toBe(403) // wifi not set up
    await setOffice({ ip_prefixes: '10.9.9.9' })
    await as('anna')
    const wrong = await t.client.post(`${B}/punch/`, { type: 'in' }, PHONE)
    expect(wrong.status).toBe(403)
    expect(wrong.json.message).toContain('wifi công ty')

    await setOffice({})
    await as('anna')
    expect((await t.client.post(`${B}/punch/`, { type: 'in' }, DESK)).status).toBe(400)
    const st = (await t.client.get(`${B}/status/`)).json
    expect(st.quick).toBe(true)
    expect(st.wifi.ok).toBe(true)
    expect(st.wifi.ip).toBeNull() // only HR sees the IP

    const inn = await t.client.post(`${B}/punch/`, { type: 'in' }, PHONE)
    expect(inn.status).toBe(201)
    expect(inn.json.event.status).toBe('ok')
    let rec = await record('anna')
    expect(rec).toHaveLength(1)
    expect(rec[0].sha256).toBe(`phone-clock-${vnParts(new Date()).date.slice(0, 7)}`)
    expect(rec[0].data.punches[0]).toBe(inn.json.event.local_time)
    expect(rec[0].data.workdays).toBeNull()

    const out = await t.client.post(`${B}/punch/`, { type: 'out' }, PHONE)
    expect(out.status).toBe(201)
    rec = await record('anna')
    expect(rec[0].data.punches.slice(0, 2)).toEqual([inn.json.event.local_time, out.json.event.local_time])
    // in and out a moment apart: half a công (morning or afternoon off), none over the lunch break
    const hm = vnParts(new Date()).time.slice(0, 5)
    expect(rec[0].data.workdays).toBe(hm >= '12:00' && hm <= '13:30' ? '0' : '0.5')
    expect((await t.client.post(`${B}/punch/`, { type: 'out' }, PHONE)).status).toBe(429)

    await as('hr')
    const row = (await t.client.get(`${B}/today/`)).json.people.find((p: any) => p.employee_code === 'MRE020')
    expect(row.events).toHaveLength(2)
    expect(row.day.source).toBe('phone')
    expect(row.department_name).toBe('EDU TEST')
    expect((await t.client.get(`${B}/verify-chain/`)).json).toMatchObject({ ok: true, events: 2 })
  })

  it('odd punches wait for HR; reject needs a reason, removes the punch from the day; no self-review; Leader cannot review', async () => {
    await setOffice({})
    await as('anna')
    const out = (await t.client.post(`${B}/punch/`, { type: 'out' }, PHONE)).json.event
    expect(out.status).toBe('review')
    expect(out.flags).toContain('out_without_in')

    await as('lead')
    expect((await t.client.put(`${B}/review/${out.id}/`, { decision: 'approve' })).status).toBe(403)

    await as('hr')
    const queue = (await t.client.get(`${B}/review/`)).json.items
    expect(queue.map((e: any) => e.id)).toEqual([out.id])
    expect((await t.client.put(`${B}/review/${out.id}/`, { decision: 'reject' })).status).toBe(400)
    expect((await t.client.put(`${B}/review/${out.id}/`, { decision: 'reject', note: 'Không ở công ty' })).status).toBe(200)
    expect(await record('anna')).toHaveLength(0)
    const inbox = (await t.db.query<{ title: string }>('SELECT title FROM dashboard_domain_notification WHERE recipient_id = $1', [emp.anna])).rows
    expect(inbox.map(n => n.title)).toContain('🕒 Một lần chấm công của bạn bị từ chối')

    // HR's own odd punch: only CEO may decide it
    await t.client.post(`${B}/punch/`, { type: 'out' }, PHONE)
    const own = (await t.client.get(`${B}/review/`)).json.items[0]
    expect((await t.client.put(`${B}/review/${own.id}/`, { decision: 'approve' })).status).toBe(403)
    await as('ceo')
    expect((await t.client.put(`${B}/review/${own.id}/`, { decision: 'approve' })).status).toBe(200)
    expect((await t.client.get(`${B}/verify-chain/`)).json.ok).toBe(true)
  })

  it('a day imported from the HR Excel file is kept', async () => {
    await setOffice({})
    const today = vnParts(new Date()).date
    const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'hr.xlsx', $1, $2, '{}', '{}', '{}', now(), 0, $3) RETURNING uuid`, ['a'.repeat(64), `${today.slice(0, 7)}-01`, uid.hr])).rows[0].uuid
    await t.db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
      VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`, [today, JSON.stringify({ date: today, punches: ['07:55:00', '17:31:00'], workdays: '1' }), batch, emp.anna])
    await as('anna')
    expect((await t.client.post(`${B}/punch/`, { type: 'in' }, PHONE)).status).toBe(201)
    const rec = await record('anna')
    expect(rec).toHaveLength(1)
    expect(rec[0].data.punches).toEqual(['07:55:00', '17:31:00'])
    await as('hr')
    expect((await t.client.get(`${B}/today/`)).json.people.find((p: any) => p.employee_code === 'MRE020').day).toMatchObject({ source: 'excel', check_in: '07:55' })
  })

  it('fingerprint mode: one registered phone, passkey checked on every punch', async () => {
    await setOffice({ quick_mode: false, selfie_required: false })
    const phone = new Phone(), dev = { device_id: 'dev-anna-0001-abcdef' }
    await as('anna')
    expect((await t.client.get(`${B}/challenge/`, PHONE)).json.code).toBe('need_passkey')
    expect((await t.client.post(`${B}/device/register/`, dev, DESK)).status).toBe(400)
    const reg = await t.client.post(`${B}/device/register/`, dev, PHONE)
    expect(reg.status).toBe(201)
    expect(reg.json.status).toBe('approved')
    expect(String(reg.headers['set-cookie'])).toContain('att_dev=')
    t.client.cookies = { att_dev: deviceCookie(reg) } // this browser = phone A

    const opts = (await t.client.get(`${B}/device/passkey/options/?device_id=${dev.device_id}`, PHONE)).json
    expect(opts.rp.id).toBe('testserver')
    expect((await t.client.post(`${B}/device/passkey/verify/`, { ...dev, response: phone.create(opts) }, { ...PHONE, origin: ORIGIN })).status).toBe(200)
    expect((await t.client.get(`${B}/status/?device_id=${dev.device_id}`, PHONE)).json.device).toMatchObject({ status: 'approved', has_passkey: true })

    // Bình cannot use Anna's phone id
    await as('binh')
    expect((await t.client.post(`${B}/device/register/`, dev, PHONE)).status).toBe(409)

    await as('anna')
    let ch = (await t.client.get(`${B}/challenge/`, PHONE)).json
    expect((await t.client.post(`${B}/punch/`, { type: 'in', nonce: ch.nonce, ...dev, assertion: phone.get(ch.webauthn, { uv: false }) }, { ...PHONE, origin: ORIGIN })).status).toBe(403)
    ch = (await t.client.get(`${B}/challenge/`, PHONE)).json
    expect((await t.client.post(`${B}/punch/`, { type: 'in', nonce: ch.nonce, ...dev, assertion: phone.get(ch.webauthn, { origin: 'https://evil.test' }) }, { ...PHONE, origin: ORIGIN })).status).toBe(403)
    ch = (await t.client.get(`${B}/challenge/`, PHONE)).json
    const assertion = phone.get(ch.webauthn)
    const ok = await t.client.post(`${B}/punch/`, { type: 'in', nonce: ch.nonce, ...dev, assertion }, { ...PHONE, origin: ORIGIN })
    expect(ok.status).toBe(201)
    expect(ok.json.event.status).toBe('ok')
    // the same signed answer cannot be replayed
    expect((await t.client.post(`${B}/punch/`, { type: 'out', nonce: ch.nonce, ...dev, assertion }, { ...PHONE, origin: ORIGIN })).status).toBe(400)

    // a second phone needs a reason and HR approval; HR approving replaces the old one
    t.client.cookies = {} // another browser
    const dev2 = { device_id: 'dev-anna-0002-abcdef' }
    expect((await t.client.post(`${B}/device/register/`, dev2, PHONE)).status).toBe(400)
    expect((await t.client.post(`${B}/device/register/`, { ...dev2, reason: 'Đổi iPhone mới' }, PHONE)).json.status).toBe('pending')
    await as('hr')
    const pending = (await t.client.get(`${B}/devices/?status=pending`)).json
    expect(pending).toHaveLength(1)
    expect(pending[0].current_label).toBe('iPhone Safari')
    expect((await t.client.put(`${B}/devices/${pending[0].id}/`, { status: 'approved' })).status).toBe(200)
    const states = (await t.db.query<{ device_id: string; status: string }>('SELECT device_id, status FROM clock_domain_device WHERE employee_id = $1 ORDER BY id', [emp.anna])).rows
    expect(states.map(s => s.status)).toEqual(['replaced', 'approved'])
  })

  async function fingerprintPhone(key: string, deviceId: string) {
    const phone = new Phone(), dev = { device_id: deviceId }
    await as(key)
    const reg = await t.client.post(`${B}/device/register/`, dev, PHONE)
    t.client.cookies = { att_dev: deviceCookie(reg) }
    const opts = (await t.client.get(`${B}/device/passkey/options/?device_id=${deviceId}`, PHONE)).json
    expect((await t.client.post(`${B}/device/passkey/verify/`, { ...dev, response: phone.create(opts) }, { ...PHONE, origin: ORIGIN })).status).toBe(200)
    return { phone, dev, cookie: t.client.cookies.att_dev }
  }
  const punchWith = async (phone: Phone, dev: object, type: 'in' | 'out') => {
    const ch = (await t.client.get(`${B}/challenge/`, PHONE)).json
    return t.client.post(`${B}/punch/`, { type, nonce: ch.nonce, ...dev, assertion: phone.get(ch.webauthn) }, { ...PHONE, origin: ORIGIN })
  }

  it('a copied device id cannot put a new key on a registered phone; a key is made once, again only after HR reset', async () => {
    await setOffice({ quick_mode: false, selfie_required: false })
    const a = await fingerprintPhone('anna', 'dev-anna-0001-abcdef')

    // phone B: same account, the copied device id, no cookie of phone A
    t.client.cookies = {}
    const phoneB = new Phone()
    expect((await t.client.post(`${B}/device/register/`, a.dev, PHONE)).status).toBe(409)
    expect((await t.client.get(`${B}/status/?device_id=${a.dev.device_id}`, PHONE)).json.device.status).toBe('lost')
    expect((await t.client.get(`${B}/device/passkey/options/?device_id=${a.dev.device_id}`, PHONE)).status).toBe(400)
    expect((await t.client.post(`${B}/device/passkey/verify/`, { ...a.dev, response: phoneB.create({ rp: { id: 'testserver' }, challenge: 'x' }) }, { ...PHONE, origin: ORIGIN })).status).toBe(400)
    expect((await punchWith(phoneB, a.dev, 'in')).status).toBe(403)

    // phone A itself cannot swap its key either
    t.client.cookies = { att_dev: a.cookie }
    expect((await t.client.get(`${B}/device/passkey/options/?device_id=${a.dev.device_id}`, PHONE)).status).toBe(409)
    expect((await punchWith(a.phone, a.dev, 'in')).status).toBe(201)
    const audit = (await t.db.query<{ action: string }>('SELECT action FROM clock_domain_audit WHERE employee_id = $1', [emp.anna])).rows.map(r => r.action)
    expect(audit).toContain('passkey_created')

    // HR reset → the phone registers and makes a key again
    await as('hr')
    expect((await t.client.put(`${B}/people/${emp.anna}/reset-devices/`, {})).status).toBe(200)
    t.client.cookies = {}
    const again = await fingerprintPhone('anna', 'dev-anna-0003-abcdef')
    expect((await punchWith(again.phone, again.dev, 'out')).status).toBe(201)
  })

  it('"Đổi" on the same phone: the old key proves the owner, then the phone makes a new key; every wrong case is refused', async () => {
    await setOffice({ quick_mode: false, selfie_required: false })
    const a = await fingerprintPhone('anna', 'dev-anna-0001-abcdef')
    const st = (await t.client.get(`${B}/status/?device_id=${a.dev.device_id}`, PHONE)).json.device
    expect(st).toMatchObject({ status: 'approved', has_passkey: true, label: 'iPhone Safari', method: 'ios' })
    expect(st.registered_at).toBeTruthy()
    expect(st.passkey_at).toBeTruthy()

    const rekey = (body: object, h: object = PHONE) => t.client.post(`${B}/device/rekey/`, body, { ...h, origin: ORIGIN })
    const ask = async () => (await t.client.get(`${B}/challenge/?for=rekey`, PHONE)).json
    // nonces are not interchangeable between "chấm công" and "đổi khoá"
    const punchCh = (await t.client.get(`${B}/challenge/`, PHONE)).json
    expect((await rekey({ action: 'rekey', nonce: punchCh.nonce, assertion: a.phone.get(punchCh.webauthn) })).status).toBe(400)
    let ch = await ask()
    expect((await t.client.post(`${B}/punch/`, { type: 'in', nonce: ch.nonce, ...a.dev, assertion: a.phone.get(ch.webauthn) }, { ...PHONE, origin: ORIGIN })).status).toBe(400)
    // no proof / a scan without Face ID / a desktop / an unknown action
    ch = await ask()
    expect((await rekey({ action: 'rekey', nonce: ch.nonce })).status).toBe(403)
    expect((await rekey({ action: 'rekey', nonce: ch.nonce, assertion: a.phone.get(ch.webauthn, { uv: false }) })).status).toBe(403)
    ch = await ask()
    expect((await rekey({ action: 'rekey', nonce: ch.nonce, assertion: a.phone.get(ch.webauthn) }, DESK)).status).toBe(400)
    expect((await rekey({ action: 'drop', nonce: ch.nonce, assertion: a.phone.get(ch.webauthn) })).status).toBe(400)
    // Bình (with his own fresh challenge) cannot use Anna's key
    await as('binh')
    t.client.cookies = {} // Bình's own phone
    const bch = (await t.client.get(`${B}/challenge/?for=rekey`, PHONE)).json
    expect(bch.code).toBe('need_passkey')
    await t.db.query("INSERT INTO clock_domain_challenge (nonce, employee_id, kind, wa_challenge, expires_at) VALUES ('b-nonce', $1, 'rekey', 'abc', now() + interval '2 minutes')", [emp.binh])
    expect((await rekey({ action: 'rekey', nonce: 'b-nonce', assertion: a.phone.get({ challenge: 'abc', rpId: 'testserver' }) })).status).toBe(403)
    expect((await t.db.query("SELECT 1 FROM clock_domain_device WHERE employee_id = $1 AND credential_id IS NOT NULL", [emp.anna])).rows).toHaveLength(1)

    // Anna, properly: the key is dropped (the device stays approved), the nonce cannot be used twice
    await as('anna')
    t.client.cookies = { att_dev: a.cookie }
    ch = await ask()
    const proof = a.phone.get(ch.webauthn)
    const ok = await rekey({ action: 'rekey', nonce: ch.nonce, assertion: proof })
    expect(ok.status).toBe(200)
    t.client.cookies = { att_dev: deviceCookie(ok) } // the cookie is renewed
    expect((await rekey({ action: 'rekey', nonce: ch.nonce, assertion: proof })).status).toBe(400)
    expect((await t.client.get(`${B}/status/?device_id=${a.dev.device_id}`, PHONE)).json.device).toMatchObject({ status: 'approved', has_passkey: false })
    expect((await t.client.get(`${B}/challenge/`, PHONE)).json.code).toBe('need_passkey') // no key until the new one
    // the same phone makes a new key with what it has now (Face ID, fingerprint or screen code)
    const fresh = new Phone()
    const opts = (await t.client.get(`${B}/device/passkey/options/?device_id=${a.dev.device_id}`, PHONE)).json
    expect((await t.client.post(`${B}/device/passkey/verify/`, { ...a.dev, model: 'iPhone', response: fresh.create(opts) }, { ...PHONE, origin: ORIGIN })).status).toBe(200)
    expect((await punchWith(fresh, a.dev, 'in')).status).toBe(201)
    expect((await punchWith(a.phone, a.dev, 'out')).status).toBe(403) // the old key is gone
    const audit = (await t.db.query<{ action: string }>('SELECT action FROM clock_domain_audit WHERE employee_id = $1', [emp.anna])).rows.map(r => r.action)
    expect(audit).toContain('passkey_reset_self')
  })

  it('a phone whose browser forgot it gets back in with its own key; without a key it asks HR, as often as needed', async () => {
    await setOffice({ quick_mode: false, selfie_required: false })
    const a = await fingerprintPhone('anna', 'dev-anna-0001-abcdef')
    t.client.cookies = {} // site data cleared
    const newId = 'dev-anna-0009-abcdef'
    expect((await t.client.get(`${B}/status/?device_id=${a.dev.device_id}`, PHONE)).json.device.status).toBe('lost')
    const ch = (await t.client.get(`${B}/challenge/?for=rekey`, PHONE)).json
    const r = await t.client.post(`${B}/device/rekey/`, { action: 'recover', device_id: newId, nonce: ch.nonce, assertion: a.phone.get(ch.webauthn) }, { ...PHONE, origin: ORIGIN })
    expect(r.status).toBe(200)
    t.client.cookies = { att_dev: deviceCookie(r) }
    expect(t.client.cookies.att_dev).toBeTruthy()
    expect((await t.client.get(`${B}/status/?device_id=${newId}`, PHONE)).json.device).toMatchObject({ status: 'approved', has_passkey: true })
    expect((await punchWith(a.phone, { device_id: newId }, 'in')).status).toBe(201)

    // no key at all → a request to HR, no daily limit (user, 22/12/2026)
    for (let i = 0; i < 5; i++) expect((await t.client.post(`${B}/device/help/`, { reason: 'Máy reset' }, PHONE)).status).toBe(200)
    const audit = (await t.db.query<{ action: string }>('SELECT action FROM clock_domain_audit WHERE employee_id = $1', [emp.anna])).rows.map(r => r.action)
    expect(audit).toEqual(expect.arrayContaining(['device_recovered', 'device_help']))
  })

  it('a phone with a key that already asked HR for a change takes itself back; blocked, keyless and other phones do not', async () => {
    await setOffice({ quick_mode: false, selfie_required: false })
    const a = await fingerprintPhone('anna', 'dev-anna-0001-abcdef')
    const dev2 = { device_id: 'dev-anna-0002-abcdef' }
    const device = async (d: { device_id: string }) => (await t.client.get(`${B}/status/?device_id=${d.device_id}`, PHONE)).json.device
    const recover = async (phone: Phone, d: { device_id: string }) => {
      const ch = (await t.client.get(`${B}/challenge/?for=rekey`, PHONE)).json
      return t.client.post(`${B}/device/rekey/`, { action: 'recover', ...d, nonce: ch.nonce, assertion: phone.get(ch.webauthn) }, { ...PHONE, origin: ORIGIN })
    }
    const rows = async () => (await t.db.query<{ device_id: string; status: string }>('SELECT device_id, status FROM clock_domain_device WHERE employee_id = $1 ORDER BY id', [emp.anna])).rows
    expect(await device(a.dev)).toMatchObject({ status: 'approved', can_recover: false })

    // cookie and browser id both gone (home-screen icon, cleared data)
    t.client.cookies = {}
    expect(await device(dev2)).toMatchObject({ status: 'none', can_recover: true })
    const reg = await t.client.post(`${B}/device/register/`, { ...dev2, reason: 'Vẫn máy này' }, PHONE)
    expect(reg.json.status).toBe('pending')
    t.client.cookies = { att_dev: deviceCookie(reg) }
    expect(await device(dev2)).toMatchObject({ status: 'pending', can_recover: true })
    // another phone, without Anna's key, still waits for HR
    expect((await recover(new Phone(), dev2)).status).toBe(403)
    expect((await rows()).map(r => r.status)).toEqual(['approved', 'pending'])
    const ok = await recover(a.phone, dev2)
    expect(ok.status).toBe(200)
    t.client.cookies = { att_dev: deviceCookie(ok) }
    expect(await rows()).toEqual([{ device_id: dev2.device_id, status: 'approved' }])
    expect(await device(dev2)).toMatchObject({ status: 'approved', has_passkey: true, can_recover: false })
    expect((await punchWith(a.phone, dev2, 'in')).status).toBe(201)

    // the browser of a replaced row gets back too; the old row stays for the history
    await t.db.query("INSERT INTO clock_domain_device (employee_id, device_id, label, status) VALUES ($1, 'dev-anna-0003-abcdef', 'x', 'replaced')", [emp.anna])
    t.client.cookies = {}
    expect((await recover(a.phone, { device_id: 'dev-anna-0003-abcdef' })).status).toBe(200)
    expect((await rows()).map(r => r.status)).toEqual(['approved', 'replaced'])

    // a phone HR blocked cannot use the key to come back
    t.client.cookies = {}
    const dev4 = { device_id: 'dev-anna-0004-abcdef' }
    const reg4 = await t.client.post(`${B}/device/register/`, { ...dev4, reason: 'Đổi máy mới' }, PHONE)
    t.client.cookies = { att_dev: deviceCookie(reg4) }
    await t.db.query("UPDATE clock_domain_device SET status = 'blocked' WHERE device_id = $1", [dev4.device_id])
    expect(await device(dev4)).toMatchObject({ status: 'blocked', can_recover: false })
    expect((await recover(a.phone, dev4)).status).toBe(403)
    t.client.cookies = {}
    expect((await recover(a.phone, dev4)).status).toBe(409)

    // an approved phone that never made a key has nothing to prove itself with
    await as('binh')
    t.client.cookies = {}
    expect((await t.client.post(`${B}/device/register/`, { device_id: 'dev-binh-0001-abcdef' }, PHONE)).json.status).toBe('approved')
    t.client.cookies = {}
    expect(await device({ device_id: 'dev-binh-0002-abcdef' })).toMatchObject({ status: 'none', can_recover: false })
  })

  it('changing phone has no daily limit (user, 22/12/2026); one open request at a time, HR still decides each', async () => {
    await setOffice({ quick_mode: false, selfie_required: false })
    for (let i = 1; i <= 6; i++) {
      await as('anna')
      t.client.cookies = {}
      const reg = await t.client.post(`${B}/device/register/`, { device_id: `dev-anna-10${i}0-abcdef`, reason: 'Đổi máy mới' }, PHONE)
      expect(reg.status).toBe(201)
      expect(reg.json.status).toBe(i === 1 ? 'approved' : 'pending')
      if (i === 1) continue
      t.client.cookies = {}
      expect((await t.client.post(`${B}/device/register/`, { device_id: `dev-anna-20${i}0-abcdef`, reason: 'Đổi máy mới' }, PHONE)).status).toBe(409)
      await as('hr')
      const [p] = (await t.client.get(`${B}/devices/?status=pending`)).json
      expect((await t.client.put(`${B}/devices/${p.id}/`, { status: 'approved' })).status).toBe(200)
    }
  })

  it('office wifi: an IPv4 entry matches the whole address; a prefix needs its final dot', async () => {
    for (const [entry, ok] of [['127.0.0.10', false], ['127', false], ['127.0.0.', true], ['127.0.0.1', true]] as const) {
      await setOffice({ ip_prefixes: entry })
      await as('anna')
      expect((await t.client.get(`${B}/status/`)).json.wifi.ok).toBe(ok)
    }
  })

  it('my-month: own days only, phone and Excel days, late uses the month-sheet rule, totals', async () => {
    await setOffice({})
    const today = vnParts(new Date()).date, month = today.slice(0, 7)
    await as('anna')
    await t.client.post(`${B}/punch/`, { type: 'in' }, PHONE)
    // an Excel day on the 1st (late 08:20, full day), unless today is the 1st
    const d1 = `${month}-01`
    if (d1 !== today) {
      const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
        VALUES (now(), now(), gen_random_uuid(), 'hr.xlsx', $1, $2, '{}', '{}', '{}', now(), 0, $3) RETURNING uuid`, ['b'.repeat(64), d1, uid.hr])).rows[0].uuid
      await t.db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
        VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`, [d1, JSON.stringify({ date: d1, punches: ['08:20:00', '17:35:00'], workdays: '1' }), batch, emp.anna])
    }
    const r = await t.client.get(`${B}/my-month/?month=${month}`)
    expect(r.status).toBe(200)
    const day = (d: string) => r.json.days.find((x: any) => x.date === d)
    expect(r.json.days.length).toBeGreaterThanOrEqual(28)
    expect(day(today)).toMatchObject({ status: 'working', source: 'phone' })
    expect(day(today).events).toHaveLength(1)
    if (d1 !== today) {
      expect(day(d1)).toMatchObject({ status: 'late', check_in: '08:20', check_out: '17:35', late_minutes: 17, source: 'excel' })
      expect(r.json.summary.workdays).toBe(1) // today has no check-out yet
      expect(r.json.summary.late_minutes).toBeGreaterThanOrEqual(17) // + today's check-in if after 08:03
    }
    // someone else sees only their own (empty) month
    await as('binh')
    const other = (await t.client.get(`${B}/my-month/?month=${month}&employee=${emp.anna}`)).json
    expect(other.days.every((x: any) => !x.check_in && !x.events.length)).toBe(true)
    expect(other.employee.code).toBe('MRE030')
  })

  // Security review 18/12/2026: HR could switch themself to remote, edit their own Bảng công, or wipe their own
  // phones and have the next one approved with no second person.
  it('HR never changes their own work mode, Bảng công or phones; the CEO may', async () => {
    await as('hr')
    expect((await t.client.put(`${B}/people/${emp.hr}/mode/`, { work_mode: 'remote' })).status).toBe(403)
    expect((await t.client.put(`${B}/sheet/cell/`, { employee: emp.hr, date: '2026-11-03', mark: 'x', note: '' })).status).toBe(403)
    expect((await t.client.put(`${B}/sheet/total/`, { employee: emp.hr, month: '2026-11', field: 'official', value: 22 })).status).toBe(403)
    expect((await t.client.put(`${B}/people/${emp.hr}/reset-devices/`, {})).status).toBe(403)
    await t.db.query("INSERT INTO clock_domain_device (employee_id, device_id, label, status) VALUES ($1, 'dev-hr-0001-abcdef', 'x', 'approved')", [emp.hr])
    const mine = (await t.db.query<{ id: string }>('SELECT id FROM clock_domain_device WHERE employee_id = $1', [emp.hr])).rows[0]
    expect((await t.client.delete(`${B}/devices/${mine.id}/`)).status).toBe(403)
    expect((await t.client.put(`${B}/people/${emp.anna}/mode/`, { work_mode: 'remote' })).status).toBe(200)
    await as('ceo')
    expect((await t.client.put(`${B}/people/${emp.hr}/mode/`, { work_mode: 'remote' })).status).toBe(200)
    expect((await t.client.put(`${B}/people/${emp.hr}/reset-devices/`, {})).status).toBe(200)
  })

  it('a person whose phone was blocked registers the next phone as pending, not approved', async () => {
    await setOffice({ quick_mode: false, selfie_required: false })
    await t.db.query("INSERT INTO clock_domain_device (employee_id, device_id, label, status) VALUES ($1, 'dev-anna-0009-abcdef', 'x', 'blocked')", [emp.anna])
    await as('anna')
    const reg = await t.client.post(`${B}/device/register/`, { device_id: 'dev-anna-0010-abcdef' }, PHONE)
    expect(reg.status).toBe(201)
    expect(reg.json.status).toBe('pending')
  })

  it('HR "Chỉ cần wifi" lets one person clock in without a phone key until the end date; reason required; not for oneself', async () => {
    await setOffice({ quick_mode: false, selfie_required: false })
    await as('anna')
    expect((await t.client.post(`${B}/punch/`, { type: 'in' }, PHONE)).status).toBe(400) // needs the key flow

    await as('lead')
    expect((await t.client.put(`${B}/people/${emp.anna}/wifi-only/`, { on: true, reason: 'Hỏng điện thoại' })).status).toBe(403)
    await as('hr')
    expect((await t.client.put(`${B}/people/${emp.anna}/wifi-only/`, { on: true, reason: 'x' })).status).toBe(400)
    expect((await t.client.put(`${B}/people/${emp.hr}/wifi-only/`, { on: true, reason: 'Hỏng điện thoại' })).status).toBe(403)
    const on = await t.client.put(`${B}/people/${emp.anna}/wifi-only/`, { on: true, reason: 'Hỏng điện thoại' })
    expect(on.status).toBe(200)
    expect(on.json.until).toBe(vnParts(new Date(Date.now() + 7 * 86400000)).date)
    expect((await t.client.get(`${B}/people/`)).json.find((p: any) => p.employee_code === 'MRE020')).toMatchObject({ wifi_only: true, wifi_only_reason: 'Hỏng điện thoại' })

    await as('anna')
    const st = (await t.client.get(`${B}/status/`, PHONE)).json
    expect(st.quick).toBe(true)
    expect(st.exception).toMatchObject({ wifi_only: true })
    expect((await t.client.post(`${B}/punch/`, { type: 'in', ...web('dev-anna-wifi-000001') }, PHONE)).status).toBe(403) // register first
    t.client.cookies = { att_dev: deviceCookie(await t.client.post(`${B}/device/register/`, web('dev-anna-wifi-000001'), PHONE)) }
    const inn = await t.client.post(`${B}/punch/`, { type: 'in', ...web('dev-anna-wifi-000001') }, PHONE)
    t.client.cookies = {}
    expect(inn.status).toBe(201)
    expect(inn.json.event.status).toBe('ok') // information flag only
    expect(inn.json.event.flags).toContain('wifi_only')

    // expired → back to the key flow
    await t.db.query("UPDATE clock_domain_workmode SET wifi_only_until = (now() - interval '2 days')::date WHERE employee_id = $1", [emp.anna])
    expect((await t.client.get(`${B}/status/`, PHONE)).json.quick).toBe(false)
    await as('hr')
    const audit = (await t.db.query<{ action: string }>('SELECT action FROM clock_domain_audit WHERE employee_id = $1', [emp.anna])).rows.map(r => r.action)
    expect(audit).toContain('wifi_only_on')
  })

  /** Wifi people; each phone's browser is a jar (its cookie) + an id. */
  const wifiPeople = async (...keys: string[]) => {
    await setOffice({ quick_mode: false, selfie_required: false })
    for (const k of keys) expect((await t.client.put(`${B}/people/${emp[k]}/wifi-only/`, { on: true, reason: 'Máy quá cũ' })).status).toBe(200)
  }
  type Jar = { id: string; cookie?: string; sw?: number; ua?: Record<string, string> }
  const call = async (key: string, jar: Jar, url: string, body: object = {}) => {
    await as(key); t.client.cookies = jar.cookie ? { att_dev: jar.cookie } : {}
    const r = await t.client.post(`${B}/${url}/`, { ...web(jar.id, jar.sw), ...body }, jar.ua ?? PHONE)
    jar.cookie = deviceCookie(r) || jar.cookie; t.client.cookies = {}
    return r
  }
  const CHROME_IOS = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0 Mobile/15E148 Safari/604.1' }

  it('wifi: nobody clocks in for someone else from their own phone — second tab, private tab, other profile, other browser', async () => {
    await wifiPeople('anna', 'binh')
    const annaPhone: Jar = { id: 'anna-safari-000001' }, binhPhone: Jar = { id: 'binh-safari-000001', sw: 740 }
    for (const [k, jar] of [['anna', annaPhone], ['binh', binhPhone]] as const) {
      expect((await call(k, jar, 'device/register')).json.status).toBe('approved')
      expect((await call(k, jar, 'punch', { type: 'in' })).status).toBe(201)
    }
    // Bình signs in with Anna's account on Bình's phone
    expect((await call('anna', { ...binhPhone }, 'punch', { type: 'out' })).status).toBe(403) // second tab, same browser
    expect((await call('anna', { ...binhPhone }, 'device/register')).status).toBe(409)
    for (const jar of [{ id: 'private-tab-000002', sw: 740 }, { id: 'chrome-ios-0000003', sw: 740, ua: CHROME_IOS }] as Jar[]) {
      expect((await call('anna', jar, 'punch', { type: 'out' })).status).toBe(403)
      await call('anna', jar, 'device/register', { reason: 'Đổi máy mới' })
      expect((await call('anna', jar, 'punch', { type: 'out' })).status).toBe(403) // a second phone waits for HR
    }
    await as('hr') // HR sees whose phone it looks like
    expect((await t.client.get(`${B}/devices/?status=pending`)).json).toMatchObject([{ employee_code: 'MRE020', twin: expect.stringContaining('MRE030') }])
    expect((await call('anna', annaPhone, 'punch', { type: 'out' })).status).toBe(201) // Anna's own phone still works
  })

  it('wifi: a first registration on a colleague\'s phone from a private tab waits for HR; a refusal stays, an approval is once', async () => {
    await wifiPeople('anna', 'binh')
    const binhPhone: Jar = { id: 'binh-safari-000001' }, hidden: Jar = { id: 'private-tab-000002', ua: CHROME_IOS }
    await call('binh', binhPhone, 'device/register')
    expect((await call('anna', hidden, 'device/register')).json.status).toBe('approved')
    expect((await call('anna', hidden, 'punch', { type: 'in' })).status).toBe(403)
    await as('hr')
    const [d] = (await t.client.get(`${B}/devices/?status=pending`)).json
    expect(d.twin).toContain('MRE030')
    await t.client.put(`${B}/devices/${d.id}/`, { status: 'blocked' })
    expect((await call('anna', hidden, 'punch', { type: 'in' })).status).toBe(403)
    await as('hr'); await t.client.put(`${B}/devices/${d.id}/`, { status: 'approved' })
    expect((await call('anna', hidden, 'punch', { type: 'in' })).status).toBe(201)
    expect((await call('anna', hidden, 'punch', { type: 'out' })).status).toBe(201)
  })

  it('wifi: a person HR lets change phone freely (ADR-0188) registers at once however often the browser forgets; a colleague\'s registered browser is still refused', async () => {
    await wifiPeople('anna', 'binh')
    const binhPhone: Jar = { id: 'binh-safari-000001' }
    await call('binh', binhPhone, 'device/register')
    expect((await call('binh', binhPhone, 'punch', { type: 'in' })).status).toBe(201)
    await t.db.query('UPDATE clock_domain_workmode SET any_phone = true WHERE employee_id = $1', [emp.anna])
    const page = async (id: string) => { await as('anna'); return (await t.client.get(`${B}/status/?device_id=${id}`, PHONE)).json.device }
    const phones = async () => (await t.db.query<{ status: string }>('SELECT status FROM clock_domain_device WHERE employee_id = $1', [emp.anna])).rows.map(r => r.status)
    expect((await call('anna', { ...binhPhone }, 'punch', { type: 'in' })).status).toBe(403) // Bình's own browser
    // Three times the browser lost everything (new id, no cookie), on a phone that looks like Bình's: no reason, no HR.
    for (const [id, type] of [['forgot-everything-01', 'in'], ['forgot-everything-02', 'out'], ['forgot-everything-03', '']]) {
      expect(await page(id)).toMatchObject({ status: 'none', employee_has_approved: false, current_label: null })
      const jar: Jar = { id }
      expect((await call('anna', jar, 'device/register')).json.status).toBe('approved')
      if (type) expect((await call('anna', jar, 'punch', { type })).status).toBe(201) // two punches of one kind in a row are refused
    }
    expect((await phones()).filter(s => s === 'approved')).toHaveLength(1) // the newest only
    expect(await phones()).not.toContain('pending')
    // Only the cookie is gone, the id is still there: registers again too.
    expect(await page('forgot-everything-03')).toMatchObject({ status: 'none' })
    expect((await call('anna', { id: 'forgot-everything-03' }, 'device/register')).json.status).toBe('approved')
    // Another person's registered browser stays refused; HR sees each registration in the log.
    expect((await call('anna', { ...binhPhone }, 'device/register')).status).toBe(409)
    expect((await t.db.query("SELECT 1 FROM clock_domain_audit WHERE employee_id = $1 AND action = 'device_auto_approved'", [emp.anna])).rows).toHaveLength(4)
    // A request that was already waiting does not hold them back; a phone HR refused does.
    await t.db.query("UPDATE clock_domain_device SET status = 'pending' WHERE employee_id = $1 AND status = 'approved'", [emp.anna])
    expect((await call('anna', { id: 'forgot-everything-04' }, 'device/register')).json.status).toBe('approved')
    expect(await phones()).not.toContain('pending')
    await t.db.query("UPDATE clock_domain_device SET status = 'blocked' WHERE employee_id = $1 AND status = 'approved'", [emp.anna])
    expect((await call('anna', { id: 'forgot-everything-05' }, 'device/register', { reason: 'Đổi máy mới' })).json.status).toBe('pending')
    // The permission ends with "Chỉ cần wifi".
    await t.db.query("DELETE FROM clock_domain_device WHERE employee_id = $1", [emp.anna])
    await call('anna', { id: 'forgot-everything-06' }, 'device/register')
    await t.db.query("UPDATE clock_domain_workmode SET wifi_only_until = (now() - interval '2 days')::date WHERE employee_id = $1", [emp.anna])
    expect((await call('anna', { id: 'forgot-everything-07' }, 'device/register', { reason: 'Đổi máy mới' })).json.status).toBe('pending')
  })

  it('wifi: a phone that clocks in with its key (PIN / pattern) cannot clock in a wifi person', async () => {
    await wifiPeople('anna')
    const p = await fingerprintPhone('binh', 'dev-binh-0001-abcdef')
    expect((await punchWith(p.phone, web('dev-binh-0001-abcdef'), 'in')).status).toBe(201)
    expect((await call('anna', { id: 'dev-binh-0001-abcdef', cookie: p.cookie }, 'punch', { type: 'in' })).status).toBe(403)
    const hidden: Jar = { id: 'private-tab-000002' }
    await call('anna', hidden, 'device/register')
    expect((await call('anna', hidden, 'punch', { type: 'in' })).status).toBe(403)
    expect((await call('anna', { ...hidden, ua: DESK }, 'punch', { type: 'in' })).status).toBe(400)
  })

  it('my-month totals are the real numbers: leave counts working days (no Sunday / holiday, half day 0.5), Excel half days, late under a minute', async () => {
    const ins = (sql: string, args: unknown[]) => t.db.query(sql, args)
    const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'hr.xlsx', $1, '2026-11-01', '{}', '{}', '{}', now(), 0, $2) RETURNING uuid`, ['c'.repeat(64), uid.hr])).rows[0].uuid
    for (const [d, punches, wd] of [['2026-11-02', ['08:03:30', '17:30:00'], '0.5'], ['2026-11-03', ['08:00:00', '17:40:00'], '1']] as const)
      await ins(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id) VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`,
        [d, JSON.stringify({ date: d, punches, workdays: wd }), batch, emp.anna])
    await ins(`INSERT INTO leave_domain_publicholiday (created_at, updated_at, uuid, date, name, source, is_active) VALUES (now(), now(), gen_random_uuid(), '2026-11-19', 'Lễ thử', 'test', true)`, [])
    const leave = (from: string, to: string, sp: string, ep: string, status: string) => ins(`INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note,
        reviewed_at, version, requester_id, requester_team_id, reviewer_id, start_period, end_period, assigned_approver_id) VALUES (now(), now(), gen_random_uuid(), $1, $2, 'x', $3, '', NULL, 1, $4, NULL, NULL, $5, $6, NULL)`,
      [from, to, status, emp.anna, sp, ep])
    await leave('2026-11-06', '2026-11-09', 'am', 'pm', 'approved') // Fri, Sat, (Sun), Mon = 3
    await leave('2026-11-12', '2026-11-12', 'am', 'am', 'approved') // morning = 0.5
    await leave('2026-11-18', '2026-11-19', 'am', 'pm', 'approved') // the 19th is a holiday = 1
    await leave('2026-11-20', '2026-11-20', 'pm', 'pm', 'pending')  // afternoon, waiting = 0.5 pending
    await leave('2026-11-23', '2026-11-23', 'am', 'pm', 'rejected')
    await as('anna')
    const r = (await t.client.get(`${B}/my-month/?month=2026-11`)).json
    expect(r.summary).toMatchObject({ workdays: 1.5, late: 1, late_minutes: 1, leave: 4.5, leave_pending: 0.5 })
    // November 2026: 30 days − 5 Sundays − 1 holiday = 24; one paid day a month for "Chính thức", the rest is over
    expect(r.summary).toMatchObject({ scheduled: 24, leave_quota: 1, leave_left: 0, leave_over: 3.5 })
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'probation' WHERE uuid = $1", [emp.anna])
    expect((await t.client.get(`${B}/my-month/?month=2026-11`)).json.summary).toMatchObject({ leave_quota: 0, leave_left: 0, leave_over: 4.5 })
    expect((await t.client.get(`${B}/my-month/?month=2026-10`)).json.summary).toMatchObject({ leave: 0, leave_quota: 0, leave_left: 0 })
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1", [emp.anna])
    expect((await t.client.get(`${B}/my-month/?month=2026-10`)).json.summary).toMatchObject({ leave: 0, leave_quota: 1, leave_left: 1, leave_over: 0 })
    expect(r.summary.penalty_ladder).toBeUndefined()
    const day = (d: string) => r.days.find((x: any) => x.date === d)
    expect(day('2026-11-08').leave).toBeNull() // a Sunday inside the leave is not a leave day
    expect(day('2026-11-19')).toMatchObject({ status: 'holiday', leave: null })
    expect(day('2026-11-12').leave).toEqual({ days: 0.5, half_day_period: 'am', pending: false })
    expect(day('2026-11-20').leave).toEqual({ days: 0.5, half_day_period: 'pm', pending: true })
    expect(day('2026-11-23').leave).toBeNull()
  })

  it('Bảng công: one grid for the month, marks filled from punches / leave / probation, HR edits a day, scope by role', async () => {
    const ins = (sql: string, args: unknown[]) => t.db.query(sql, args)
    const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'hr.xlsx', $1, '2026-11-01', '{}', '{}', '{}', now(), 0, $2) RETURNING uuid`, ['d'.repeat(64), uid.hr])).rows[0].uuid
    const day = (who: string, d: string, data: Record<string, unknown>) => ins(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
      VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`, [d, JSON.stringify({ date: d, ...data }), batch, emp[who]])
    await day('anna', '2026-11-02', { punches: ['08:03:30', '17:30:00'], workdays: '0.5' })
    await day('anna', '2026-11-03', { punches: ['08:00:00', '17:40:00'] })
    await day('anna', '2026-11-04', { punches: ['08:00:00', '17:00:00'] })
    await day('anna', '2026-11-05', { punches: ['08:00:00', null] })
    await day('anna', '2026-11-10', { punches: [], hr_daily_mark: 'p' })
    await day('anna', '2026-11-11', { punches: ['08:10:00', '17:00:00'] })
    await ins(`INSERT INTO leave_domain_publicholiday (created_at, updated_at, uuid, date, name, source, is_active) VALUES (now(), now(), gen_random_uuid(), '2026-11-19', 'Lễ thử', 'test', true)`, [])
    await ins(`INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, reviewed_at, version, requester_id, requester_team_id,
      reviewer_id, start_period, end_period, assigned_approver_id) VALUES (now(), now(), gen_random_uuid(), '2026-11-06', '2026-11-09', 'x', 'approved', '', NULL, 1, $1, NULL, NULL, 'am', 'pm', NULL)`, [emp.anna])
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'probation', joined_on = '2026-11-02' WHERE uuid = $1", [emp.binh])
    for (const d of ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']) await day('binh', d, { punches: ['07:55:00', '17:35:00'] })
    await day('binh', '2026-11-07', { punches: ['07:55:00', '17:35:00'], workdays: '0.5' })

    await as('hr')
    const r = (await t.client.get(`${B}/sheet/?month=2026-11`)).json
    expect(r).toMatchObject({ month: '2026-11', cutoff: '2026-11-30', standard: 24, scope: 'all', can_edit: true })
    expect(r.days).toHaveLength(30)
    expect(r.days.find((d: any) => d.date === '2026-11-19').holiday).toBe('Lễ thử')
    expect(r.rows.map((x: any) => x.code).sort()).toEqual(['MRE010', 'MRE020', 'MRE030', 'MRE054']) // no CEO, no system admin, nobody below MRE003
    const row = (code: string) => r.rows.find((x: any) => x.code === code)
    const marks = (code: string) => Object.fromEntries(Object.entries(row(code).cells).map(([d, c]: [string, any]) => [d.slice(8), c.mark]))
    // Excel half day, on time, early, forgot to clock out, paid leave (1 a month) then unpaid, HR's own Excel "p", late+early, holiday
    expect(marks('MRE020')).toMatchObject({ '02': 'x/2', '03': 'x', '04': 'sk', '05': '?', '06': 'P', '10': 'P', '11': 'm/s', '19': 'L' }) // no request = không phép (18/12)
    expect(row('MRE020').cells['2026-11-07']).toMatchObject({ mark: '', away: true }) // over the allowance: no mark, a day away
    expect(row('MRE020').cells['2026-11-03']).toMatchObject({ check_in: '08:00', check_out: '17:40' })
    // probation: first three working days from the join date are t3, then tv / tv/2; nothing before the join date
    expect(row('MRE030')).toMatchObject({ status: 'probation', joined_on: '2026-11-02', team: 'THÁI FACEBOOK' })
    expect(marks('MRE030')).toMatchObject({ '02': 't3', '03': 't3', '04': 't3', '05': 'tv', '06': 'tv', '07': 'tv/2' })
    expect(marks('MRE030')['01']).toBeUndefined()

    // HR edits one day, then goes back to the automatic mark
    const cell = (body: Record<string, unknown>) => t.client.put(`${B}/sheet/cell/`, body)
    expect((await cell({ employee: emp.anna, date: '2026-11-07', mark: 'P', note: 'CEO cho thêm phép' })).status).toBe(200)
    let a = (await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((x: any) => x.code === 'MRE020').cells['2026-11-07']
    expect(a).toMatchObject({ mark: 'P', edited: true, note: 'CEO cho thêm phép' })
    expect((await cell({ employee: emp.anna, date: '2026-11-07', mark: null })).status).toBe(200)
    a = (await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((x: any) => x.code === 'MRE020').cells['2026-11-07']
    expect(a).toMatchObject({ mark: '', away: true })
    expect((await cell({ employee: emp.anna, date: '2026-11-07', mark: 'zz' })).status).toBe(400)
    expect((await cell({ employee: emp.anna, date: '2026-13-40', mark: 'x' })).status).toBe(400)
    expect((await cell({ employee: emp.admin, date: '2026-11-07', mark: 'x', note: 'Thử lỗi' })).status).toBe(404)
    // User 18/12/2026: a changed day needs a reason (at least 3 characters); going back to ERP needs none
    expect((await cell({ employee: emp.anna, date: '2026-11-08', mark: 'x' })).status).toBe(400)
    expect((await cell({ employee: emp.anna, date: '2026-11-08', mark: 'x', note: '  ab ' })).status).toBe(400)
    expect((await t.db.query("SELECT 1 FROM clock_domain_sheetcell WHERE employee_id = $1 AND date = '2026-11-08'", [emp.anna])).rows).toHaveLength(0)
    const log = (await t.db.query("SELECT new_json FROM clock_domain_audit WHERE action = 'sheet_cell' AND employee_id = $1 ORDER BY id", [emp.anna])).rows
    expect(log.map((x: any) => (typeof x.new_json === 'string' ? JSON.parse(x.new_json) : x.new_json).to)).toEqual([{ mark: 'P', note: 'CEO cho thêm phép' }, null])

    // HR types over a total of the month, then goes back to what ERP counts; Nhật ký lists totals and day marks
    const total = (body: Record<string, unknown>) => t.client.put(`${B}/sheet/total/`, body)
    expect((await total({ employee: emp.anna, month: '2026-11', field: 'leave', value: '1,5', auto: 1 })).status).toBe(200)
    expect((await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((x: any) => x.code === 'MRE020').totals_edit).toEqual({ leave: 1.5 })
    expect((await t.client.get(`${B}/sheet/?month=2026-12`)).json.rows.find((x: any) => x.code === 'MRE020').totals_edit).toBeUndefined()
    expect((await total({ employee: emp.anna, month: '2026-11', field: 'total', value: 3 })).status).toBe(400)
    expect((await total({ employee: emp.anna, month: '2026-11', field: 'off', value: 0.3 })).status).toBe(400)
    expect((await total({ employee: emp.anna, month: '2026-11', field: 'off', value: 40 })).status).toBe(400)
    expect((await total({ employee: emp.anna, month: '2026-13', field: 'off', value: 1 })).status).toBe(400)
    expect((await total({ employee: emp.admin, month: '2026-11', field: 'off', value: 1 })).status).toBe(404)
    expect((await total({ employee: emp.anna, month: '2026-11', field: 'leave', value: null })).status).toBe(200)
    expect((await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((x: any) => x.code === 'MRE020').totals_edit).toBeUndefined()
    const nk = (await t.client.get(`${B}/sheet/log/?month=2026-11`)).json
    expect(nk.slice(0, 2)).toMatchObject([
      { kind: 'total', field: 'leave', from: 1.5, to: null, code: 'MRE020' },
      { kind: 'total', field: 'leave', from: null, to: 1.5, auto: 1 },
    ])
    expect(nk.filter((x: any) => x.kind === 'cell').map((x: any) => [x.date, x.from, x.to])).toEqual([['2026-11-07', 'P', null], ['2026-11-07', null, 'P']])
    expect((await t.client.get(`${B}/sheet/log/?month=2026-12`)).json).toEqual([])

    // Leader: own Team, read only; staff: own row only
    await as('lead')
    const l = (await t.client.get(`${B}/sheet/?month=2026-11`)).json
    expect(l).toMatchObject({ scope: 'team', can_edit: false })
    expect(l.rows.map((x: any) => x.code).sort()).toEqual(['MRE010', 'MRE020'])
    expect((await cell({ employee: emp.anna, date: '2026-11-07', mark: 'x' })).status).toBe(403)
    expect((await t.client.put(`${B}/sheet/total/`, { employee: emp.anna, month: '2026-11', field: 'off', value: 1 })).status).toBe(403)
    expect((await t.client.get(`${B}/sheet/log/?month=2026-11`)).status).toBe(403)
    await as('binh')
    const b = (await t.client.get(`${B}/sheet/?month=2026-11`)).json
    expect(b).toMatchObject({ scope: 'self', can_edit: false })
    expect(b.rows.map((x: any) => x.code)).toEqual(['MRE030'])
    expect((await cell({ employee: emp.binh, date: '2026-11-09', mark: 'tv' })).status).toBe(403)
    expect((await t.client.put(`${B}/sheet/total/`, { employee: emp.binh, month: '2026-11', field: 'probation', value: 20 })).status).toBe(403)
    expect((await t.client.get(`${B}/sheet/log/?month=2026-11`)).status).toBe(403)
    t.client.logout?.()
  })

  it('Thiết lập giờ làm: vào ca + cho phép muộn / hết ca drive Bảng công; a phone outside "Chấm từ mã" stays listed', async () => {
    const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'hr.xlsx', $1, '2026-11-01', '{}', '{}', '{}', now(), 0, $2) RETURNING uuid`, ['e'.repeat(64), uid.hr])).rows[0].uuid
    const day = (d: string, punches: unknown[]) => t.db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
      VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`, [d, JSON.stringify({ date: d, punches }), batch, emp.anna])
    await day('2026-11-03', ['08:10:00', '17:00:00'])
    await day('2026-11-04', ['08:36:00', '17:00:00'])
    await day('2026-11-05', ['08:20:00', '16:50:00'])
    await as('hr')
    const marks = async () => Object.fromEntries(Object.entries((await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((x: any) => x.code === 'MRE020').cells)
      .map(([d, c]: [string, any]) => [d.slice(8), c.mark]))
    expect((await t.client.get(`${B}/config/`)).json).toMatchObject({ work_start: '08:00', work_end: '17:30', late_grace: 3 })
    expect(await marks()).toMatchObject({ '03': 'm/s', '04': 'm/s', '05': 'm/s' }) // default 08:03 / 17:30
    expect((await t.client.put(`${B}/config/`, { work_start: '08:30', work_end: '17:00', late_grace: 5 })).status).toBe(200)
    expect((await t.client.get(`${B}/config/`)).json).toMatchObject({ work_start: '08:30', work_end: '17:00', late_grace: 5 })
    expect(await marks()).toMatchObject({ '03': 'x', '04': 'mk', '05': 'sk' }) // late only after 08:35, early before 17:00; no request = không phép
    expect((await t.client.get(`${B}/today/?date=2026-11-04`)).json).toMatchObject({ work_start: '08:30', work_end: '17:00', late_grace: 5 })
    expect((await t.client.put(`${B}/config/`, { work_start: '18:00', work_end: '17:00' })).status).toBe(400)
    expect((await t.client.put(`${B}/config/`, { late_grace: 99 })).status).toBe(200)
    expect((await t.client.get(`${B}/config/`)).json.late_grace).toBe(5) // out of range: kept

    // MRE002 is below "Chấm từ mã" (MRE003) but registered a phone: listed so HR can reset it
    const listed = async () => (await t.client.get(`${B}/people/`)).json.map((p: any) => p.employee_code)
    expect(await listed()).not.toContain('MRE002')
    await t.db.query(`INSERT INTO clock_domain_device (employee_id, device_id, label, status, first_seen, last_seen) VALUES ($1, 'dev-x', 'iPhone Chrome', 'approved', now(), now())`, [emp.boss2])
    expect(await listed()).toContain('MRE002')
    t.client.logout()
  })

  it('half days (17/12): leave in the morning + 13:30–17:30 = P/2, no leave = x/2 (nửa công), never "đi muộn 5 tiếng"; vào ca chiều is a setting', async () => {
    const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'Chấm công điện thoại', 'phone-clock-2026-11', '2026-11-01', '{}', '{}', '{}', now(), 0, $1) RETURNING uuid`, [uid.hr])).rows[0].uuid
    // phone days as the old writer left them: workdays '1' and the late minutes counted from 08:03
    const day = (d: string, a: string, b: string) => t.db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
      VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`, [d, JSON.stringify({ date: d, punches: [a, b, null, null, null, null], source: 'phone', workdays: '1' }), batch, emp.anna])
    const leave = (d: string, sp: string, ep: string, status = 'approved') => t.db.query(`INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note,
        reviewed_at, version, requester_id, requester_team_id, reviewer_id, start_period, end_period, assigned_approver_id) VALUES (now(), now(), gen_random_uuid(), $1, $1, 'x', $2, '', NULL, 1, $3, NULL, NULL, $4, $5, NULL)`,
      [d, status, emp.anna, sp, ep])
    await day('2026-11-10', '13:30:00', '17:30:00'); await leave('2026-11-10', 'am', 'am')            // morning leave, paid (1 day a month)
    await day('2026-11-11', '13:30:00', '17:30:00'); await leave('2026-11-11', 'am', 'am')            // morning leave, the second paid half
    await day('2026-11-12', '13:30:00', '17:30:00')                                                   // no leave: morning off without leave
    await day('2026-11-13', '08:00:00', '12:00:00')                                                   // no leave: afternoon off without leave
    await day('2026-11-14', '08:00:00', '12:00:00'); await leave('2026-11-14', 'pm', 'pm', 'pending') // leave still waiting = no leave yet
    await day('2026-11-16', '10:00:00', '17:30:00'); await leave('2026-11-16', 'am', 'am')            // leave in the morning, came at 10:00: not late
    await day('2026-11-17', '13:45:00', '17:30:00')                                                   // late in the afternoon: 13:45 − 13:33
    await day('2026-11-18', '12:10:00', '13:00:00')                                                   // only the lunch break: no công
    await day('2026-11-19', '10:00:00', '17:30:00')                                                   // late in the morning: as before, 1 công
    await as('anna')
    const r = (await t.client.get(`${B}/my-month/?month=2026-11`)).json
    const d = (x: string) => r.days.find((y: any) => y.date === `2026-11-${x}`)
    expect(d('10')).toMatchObject({ status: 'ok', late_minutes: 0, off: 'am' })
    expect(d('12')).toMatchObject({ status: 'ok', late_minutes: 0, off: 'am' })
    expect(d('13')).toMatchObject({ status: 'ok', early_minutes: 0, off: 'pm' })
    expect(d('16')).toMatchObject({ status: 'ok', late_minutes: 0, off: 'am' })
    expect(d('17')).toMatchObject({ status: 'late', late_minutes: 12, off: 'am' })
    expect(d('18')).toMatchObject({ off: 'both' })
    expect(d('19')).toMatchObject({ status: 'late', late_minutes: 117, off: null })
    // công: 7 half days + 0 + 1; leave 0.5 × 3 approved, 0.5 pending; lates: the 17th and the 19th only
    expect(r.summary).toMatchObject({ workdays: 4.5, late: 2, late_minutes: 129, early: 0, leave: 1.5, leave_pending: 0.5 })
    await as('hr')
    const marks = Object.fromEntries(Object.entries((await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((x: any) => x.code === 'MRE020').cells)
      .map(([k, c]: [string, any]) => [k.slice(8), c.mark]))
    // one paid day a month = two paid mornings (10th, 11th); the 16th is past it
    expect(marks).toMatchObject({ '10': 'P/2', '11': 'P/2', '12': 'x/2', '13': 'x/2', '14': 'x/2', '16': 'x/2', '17': 'x/2', '18': '0', '19': 'mk' })

    // Vào ca chiều is set in Thiết lập; it must sit between 12:00 and hết ca
    expect((await t.client.get(`${B}/config/`)).json).toMatchObject({ work_start: '08:00', pm_start: '13:30', work_end: '17:30' })
    expect((await t.client.put(`${B}/config/`, { pm_start: '14:00' })).status).toBe(200)
    expect((await t.client.get(`${B}/today/?date=2026-11-17`)).json).toMatchObject({ pm_start: '14:00', am_end: '12:00' })
    await as('anna')
    expect((await t.client.get(`${B}/my-month/?month=2026-11`)).json.days.find((y: any) => y.date === '2026-11-17')).toMatchObject({ status: 'ok', late_minutes: 0 })
    await as('hr')
    expect((await t.client.put(`${B}/config/`, { pm_start: '11:00' })).status).toBe(400)
    expect((await t.client.put(`${B}/config/`, { pm_start: '18:00' })).status).toBe(400)
    expect((await t.client.get(`${B}/config/`)).json.pm_start).toBe('14:00')
    t.client.logout()
  })

  it('xin đi muộn (17/12): approved or not, the day stays late and is never leave', async () => {
    const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'Chấm công điện thoại', 'phone-clock-2026-11', '2026-11-01', '{}', '{}', '{}', now(), 0, $1) RETURNING uuid`, [uid.hr])).rows[0].uuid
    const day = (d: string, a: string, b: string) => t.db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
      VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`, [d, JSON.stringify({ date: d, punches: [a, b, null, null, null, null], source: 'phone', workdays: '1' }), batch, emp.anna])
    const late = (d: string, status: string) => t.db.query(`INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note,
        reviewed_at, version, requester_id, requester_team_id, reviewer_id, start_period, end_period, assigned_approver_id, kind, late_minutes)
        VALUES (now(), now(), gen_random_uuid(), $1, $1, 'Con ốm', $2, '', NULL, 1, $3, NULL, NULL, 'am', 'am', NULL, 'late', 90)`, [d, status, emp.anna])
    await day('2026-11-10', '09:30:00', '17:30:00'); await late('2026-11-10', 'approved')
    await day('2026-11-11', '09:30:00', '17:30:00'); await late('2026-11-11', 'pending')
    await day('2026-11-12', '09:30:00', '17:30:00'); await late('2026-11-12', 'rejected')
    // xin về sớm, approved: left at 16:30, still về sớm 60 phút, still not leave
    await day('2026-11-13', '08:00:00', '16:30:00'); await t.db.query(`UPDATE leave_domain_leaverequest SET kind = 'early', start_period = 'pm', end_period = 'pm', start_date = '2026-11-13', end_date = '2026-11-13'
      WHERE uuid = (SELECT uuid FROM leave_domain_leaverequest WHERE start_date = '2026-11-12')`)
    await late('2026-11-12', 'rejected')
    await as('anna')
    const r = (await t.client.get(`${B}/my-month/?month=2026-11`)).json
    for (const x of ['10', '11', '12']) expect(r.days.find((y: any) => y.date === `2026-11-${x}`)).toMatchObject({ status: 'late', late_minutes: 87, off: null })
    expect(r.days.find((y: any) => y.date === '2026-11-13')).toMatchObject({ status: 'early', early_minutes: 60, off: null })
    expect(r.summary).toMatchObject({ workdays: 4, late: 3, early: 1, leave: 0, leave_pending: 0 })
    await as('hr')
    const marks = Object.fromEntries(Object.entries((await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((x: any) => x.code === 'MRE020').cells)
      .map(([k, c]: [string, any]) => [k.slice(8), c.mark]))
    expect(marks).toMatchObject({ '10': 'm', '11': 'mk', '12': 'mk' }) // có phép only when approved (18/12)
    const person = (await t.client.get(`${B}/today/?date=2026-11-10`)).json.people.find((x: any) => x.employee_code === 'MRE020')
    expect(person.leave).toBeNull()
    t.client.logout()
  })

  it('the phone day writes half a công when a half is off', () => {
    expect([dayWorkdays(null), dayWorkdays('am'), dayWorkdays('pm'), dayWorkdays('both')]).toEqual([1, 0.5, 0.5, 0])
  })

  it('Tất cả chấm công and Nhân sự & thiết bị list by ERP code (MRE0 → n), numbers not text', async () => {
    expect([ 'MRE100', 'MRE020', 'MRE0', 'MRE99', 'MRE001' ].sort(cmpCode)).toEqual(['MRE0', 'MRE001', 'MRE020', 'MRE99', 'MRE100'])
    const ins = (who: string, d: string, id: number) => t.db.query(`INSERT INTO clock_domain_event (id, employee_id, type, server_ts, local_date, local_time, work_mode, flags, status, hash)
      VALUES ($1, $2, 'in', now(), $3, '08:00:00', 'office', '[]', 'ok', $4)`, [id, emp[who], d, 'h' + id])
    await ins('anna', '2026-11-03', 901); await ins('lead', '2026-11-03', 902); await ins('anna', '2026-11-04', 903); await ins('binh', '2026-11-02', 904)
    await as('hr')
    const items = (await t.client.get(`${B}/review/?status=all&date_from=2026-11-01&date_to=2026-11-30`)).json.items
    expect(items.map((x: any) => `${x.employee_code} ${x.local_date}`)).toEqual(['MRE010 2026-11-03', 'MRE020 2026-11-04', 'MRE020 2026-11-03', 'MRE030 2026-11-02'])
    const codes = (await t.client.get(`${B}/people/`)).json.map((p: any) => p.employee_code)
    expect(codes).toEqual([...codes].sort(cmpCode))
    t.client.logout()
  })

  it('Hôm nay lists by ERP code (MRE0 → n) like the other two tabs, not by name', async () => {
    await as('hr')
    const codes = (await t.client.get(`${B}/today/`)).json.people.map((p: any) => p.employee_code)
    expect(codes.length).toBeGreaterThan(2)
    expect(codes).toEqual([...codes].sort(cmpCode))
    t.client.logout()
  })

  it('Bảng công: a day filled from the HR Sheet shows its mark without the "HR đã sửa" dot; an HR edit of it gets the dot', async () => {
    await t.db.query(`INSERT INTO clock_domain_sheetcell (employee_id, date, mark, note, by_id, source) VALUES ($1, '2026-11-03', 'm', 'Theo Sheet', NULL, 'sheet')`, [emp.anna])
    await as('hr')
    const cell = async () => (await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((x: any) => x.code === 'MRE020').cells['2026-11-03']
    let c = await cell()
    expect(c.mark).toBe('m')
    expect(c.edited).toBeUndefined()
    expect((await t.client.put(`${B}/sheet/cell/`, { employee: emp.anna, date: '2026-11-03', mark: 'x', note: 'Đã đối chiếu' })).status).toBe(200)
    c = await cell()
    expect(c).toMatchObject({ mark: 'x', edited: true })
    t.client.logout()
  })

  it('Bảng công lists from "Chấm từ mã" (MRE003) up, by ERP code, not grouped by Team', async () => {
    await as('hr')
    const codes = (await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.map((r: any) => r.code)
    expect(codes.length).toBeGreaterThan(2)
    expect(codes).not.toContain('MRE002')
    expect(codes).toEqual([...codes].sort(cmpCode))
    t.client.logout()
  })

  it('Nhân sự & thiết bị: HR sees each phone (name, uses, last IP) and removes one; a borrowed phone names its owner to HR only', async () => {
    await setOffice({ quick_mode: false, selfie_required: false })
    const a = await fingerprintPhone('anna', 'dev-anna-0001-abcdef')
    expect((await punchWith(a.phone, a.dev, 'in')).status).toBe(201)
    // the same phone (cookie + id) opened by HR, then by a colleague: both blocked, only HR is told whose phone it is
    await as('hr')
    expect((await t.client.get(`${B}/status/?device_id=${a.dev.device_id}`, PHONE)).json.device).toMatchObject({ status: 'conflict', owner: { code: 'MRE020' } })
    await as('binh')
    expect((await t.client.get(`${B}/status/?device_id=${a.dev.device_id}`, PHONE)).json.device).toMatchObject({ status: 'conflict', owner: null })
    expect((await t.client.delete(`${B}/devices/1/`)).status).toBe(403)
    await as('lead')
    expect((await t.client.delete(`${B}/devices/1/`)).status).toBe(403)

    await as('hr')
    const list = (await t.client.get(`${B}/devices/?employee_id=${emp.anna}`)).json
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ employee_code: 'MRE020', label: 'iPhone Safari', status: 'approved', has_passkey: true, punches: 1, last_ip: '127.0.0.1' })
    expect((await t.client.delete(`${B}/devices/${list[0].id}/`)).status).toBe(200)
    expect((await t.client.delete(`${B}/devices/${list[0].id}/`)).status).toBe(404)
    expect((await t.client.get(`${B}/devices/?employee_id=${emp.anna}`)).json).toHaveLength(0)
    const au = (await t.db.query<{ action: string; reason: string }>("SELECT action, reason FROM clock_domain_audit WHERE action = 'remove_device'")).rows
    expect(au).toEqual([{ action: 'remove_device', reason: '' }])
    // the phone is free: HR's own status is no longer a conflict
    expect((await t.client.get(`${B}/status/?device_id=${a.dev.device_id}`, PHONE)).json.device.status).not.toBe('conflict')
    t.client.logout()
  })

  it('device name shows the phone model when the browser gives it', () => {
    expect(deviceLabel('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/159.0.0.0 Mobile Safari/537.36', 'SM-A125F')).toBe('SM-A125F · Android Chrome')
    expect(deviceLabel(PHONE['user-agent'], '<script>')).toBe('iPhone Safari')
    expect(deviceLabel(PHONE['user-agent'])).toBe('iPhone Safari')
  })

  it('my-month tells the person their late fine of the month and what the next late day costs (ADR-0171)', async () => {
    await setOffice({})
    const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'hr.xlsx', $1, '2026-12-01', '{}', '{}', '{}', now(), 0, $2) RETURNING uuid`, ['c'.repeat(64), uid.hr])).rows[0].uuid
    const late = async (date: string) => t.db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
      VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`, [date, JSON.stringify({ date, punches: ['08:20:00', '17:35:00'], workdays: '1' }), batch, emp.anna])
    await as('anna')
    const fine = async (month: string) => { const s = (await t.client.get(`${B}/my-month/?month=${month}`)).json.summary; return [s.late, s.late_fine, s.late_fine_next] }
    expect(await fine('2026-12')).toEqual([0, 0, 0])
    await late('2026-12-01'); await late('2026-12-02')
    expect(await fine('2026-12')).toEqual([2, 0, 80_000])
    await late('2026-12-03'); await late('2026-12-04')
    expect(await fine('2026-12')).toEqual([4, 240_000, 320_000])
    // before the rule started nothing is fined
    await late('2026-11-03'); await late('2026-11-04'); await late('2026-11-05')
    expect(await fine('2026-11')).toEqual([3, null, null])
  })

  it('my-month of someone else: HR anyone, Leader own Team only, staff never', async () => {
    const month = vnParts(new Date()).date.slice(0, 7)
    const who = async (key: string, target: string) => (await (await as(key), t.client.get(`${B}/my-month/?month=${month}&employee=${emp[target]}`))).json.employee.code
    expect(await who('hr', 'binh')).toBe('MRE030')
    expect(await who('lead', 'anna')).toBe('MRE020')
    expect(await who('lead', 'binh')).toBe('MRE010') // Bình is not in the Leader's Team → own month
    expect(await who('anna', 'binh')).toBe('MRE020')
  })
  it('office networks: a named list HR edits one by one; networks staff opened Chấm công from are listed with head counts', async () => {
    expect(['123.16.156.54', '113.0.0.', '10.', '2001:ee0:4f5a:1c00:'].map(validEntry)).toEqual(['123.16.156.54', '113.0.0.', '10.', '2001:ee0:4f5a:1c00:'])
    expect(['127', '1.2.3', '256.1.1.1', '1.2.3.4.', 'abc', ''].map(validEntry)).toEqual([null, null, null, null, null, null])

    await as('anna')
    const before = (await t.client.get(`${B}/status/`, PHONE)).json
    expect(before.wifi.configured).toBe(false)
    expect(before.wifi.ip).toBeNull() // staff never see the address
    await as('binh'); await t.client.get(`${B}/status/`, PHONE)

    await as('lead')
    expect((await t.client.get(`${B}/networks/`)).status).toBe(403)
    expect((await t.client.post(`${B}/networks/`, { entry: '1.2.3.4' })).status).toBe(403)

    await as('hr')
    let list = (await t.client.get(`${B}/networks/`)).json
    expect(list.your_ip).toBe('127.0.0.1')
    expect(list.your_ok).toBe(false)
    expect(list.networks).toEqual([])
    expect(list.seen[0]).toMatchObject({ entry: '127.0.0.1', people: 2, allowed: false })
    expect(list.seen[0].names.sort()).toEqual(['anna', 'binh'])

    expect((await t.client.post(`${B}/networks/`, { entry: '127' })).status).toBe(400)
    expect((await t.client.post(`${B}/networks/`, { current: true, label: 'Tầng 3 VNPT' })).status).toBe(201)
    expect((await t.client.post(`${B}/networks/`, { entry: '127.0.0.1' })).status).toBe(409)
    expect((await t.client.post(`${B}/networks/`, { entry: '113.0.0.', label: 'FPT' })).status).toBe(201)
    list = (await t.client.get(`${B}/networks/`)).json
    expect(list.networks.map((n: any) => [n.entry, n.label])).toEqual([['127.0.0.1', 'Tầng 3 VNPT'], ['113.0.0.', 'FPT']])
    expect(list.networks[0].people).toBe(2)
    expect(list.your_ok).toBe(true)
    expect(list.seen[0].allowed).toBe(true)
    expect((await t.client.get(`${B}/config/`)).json.ip_prefixes).toBe('127.0.0.1,113.0.0.')

    await as('anna')
    expect((await t.client.get(`${B}/status/`, PHONE)).json.wifi.ok).toBe(true)

    await as('hr')
    const id = list.networks[0].id
    expect((await t.client.put(`${B}/networks/${id}/`, { label: 'Văn phòng chính' })).status).toBe(200)
    expect((await t.client.delete(`${B}/networks/${id}/`)).status).toBe(200)
    expect((await t.client.delete(`${B}/networks/${id}/`)).status).toBe(404)
    expect((await t.client.get(`${B}/config/`)).json.ip_prefixes).toBe('113.0.0.')
    await as('anna')
    expect((await t.client.get(`${B}/status/`, PHONE)).json.wifi.ok).toBe(false)
    await as('hr')
    const acts = (await t.client.get(`${B}/audit/`)).json.map((a: any) => a.action)
    for (const a of ['office_network_add', 'office_network_label', 'office_network_remove']) expect(acts).toContain(a)
  })
  it('mạng wifi ẩn (26/12): chỉ Admin thấy và sửa, vẫn cho chấm công, không vào Nhật ký', async () => {
    // HR (không phải Admin) gửi cờ hidden thì bị bỏ qua: mạng thêm vào là mạng thường
    await as('hr')
    expect((await t.client.post(`${B}/networks/`, { entry: '112.0.0.', label: 'HR thử ẩn', hidden: true })).status).toBe(201)
    let hr = (await t.client.get(`${B}/networks/`)).json
    expect(hr.can_hide).toBeFalsy()
    expect(hr.networks.find((n: any) => n.entry === '112.0.0.')).toMatchObject({ hidden: false })

    // Admin thêm mạng ẩn
    await as('admin')
    expect((await t.client.get(`${B}/networks/`)).json.can_hide).toBe(true)
    expect((await t.client.post(`${B}/networks/`, { entry: '114.0.0.', label: 'Wifi riêng', hidden: true })).json).toMatchObject({ hidden: true })
    const hiddenRow = (await t.client.get(`${B}/networks/`)).json.networks.find((n: any) => n.entry === '114.0.0.')
    expect(hiddenRow).toMatchObject({ hidden: true, label: 'Wifi riêng' })
    // vẫn cho chấm công: ip_prefixes đã gộp mạng ẩn
    expect((await t.client.get(`${B}/config/`)).json.ip_prefixes.split(',')).toContain('114.0.0.')

    // HR không thấy mạng ẩn, không sửa / xoá được
    await as('hr')
    hr = (await t.client.get(`${B}/networks/`)).json
    expect(hr.networks.find((n: any) => n.entry === '114.0.0.')).toBeUndefined()
    expect((await t.client.put(`${B}/networks/${hiddenRow.id}/`, { label: 'X' })).status).toBe(404)
    expect((await t.client.delete(`${B}/networks/${hiddenRow.id}/`)).status).toBe(404)

    // Admin sửa / xoá được; mạng ẩn không để lại dòng Nhật ký
    await as('admin')
    expect((await t.client.put(`${B}/networks/${hiddenRow.id}/`, { label: 'Wifi riêng 2' })).status).toBe(200)
    expect(JSON.stringify((await t.client.get(`${B}/audit/`)).json)).not.toMatch(/114\.0\.0\.|Wifi riêng/)
    expect((await t.client.delete(`${B}/networks/${hiddenRow.id}/`)).status).toBe(200)
    expect((await t.client.get(`${B}/config/`)).json.ip_prefixes.split(',')).not.toContain('114.0.0.')
  })
  it('giải trình quên chấm (17/12): staff send a form, HR approves → the time fills the day; reject needs a reason and may be sent again', async () => {
    const today = vnParts(new Date()).date, ago = (n: number) => new Date(Date.parse(today) - n * 86400000).toISOString().slice(0, 10)
    const F = `${B}/fix/`, d = ago(2)
    const body = { date: d, kind: 'both', time_in: '08:00', time_out: '17:30', reason: 'Điện thoại hết pin cả ngày.' }
    await as('anna')
    // validation
    for (const bad of [{ date: ago(-1) }, { date: ago(60) }, { kind: 'x' }, { time_in: '8h' }, { time_in: '18:00' }, { reason: 'ngắn' }])
      expect((await t.client.post(F, { ...body, ...bad })).status).toBe(400)
    expect((await t.client.post(F, { ...body, kind: 'out', time_in: null })).status).toBe(200)
    expect((await t.client.post(F, body)).status).toBe(409) // one waiting at a time
    expect((await t.client.get(`${F}mine/?date=${d}`)).json).toMatchObject({ status: 'pending', kind: 'out', time_out: '17:30' })
    // staff cannot read or decide
    expect((await t.client.get(F)).status).toBe(403)
    const id = (await t.db.query<{ id: string }>('SELECT id FROM clock_domain_fix ORDER BY id DESC LIMIT 1')).rows[0].id
    expect((await t.client.put(`${F}${id}/`, { decision: 'approve' })).status).toBe(403)
    await as('lead')
    expect((await t.client.get(F)).status).toBe(403)
    await as('hr')
    const list = (await t.client.get(`${F}?status=pending`)).json
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ employee_code: 'MRE020', date: d, status: 'pending' })
    expect((await t.client.put(`${F}${id}/`, { decision: 'reject' })).status).toBe(400) // reason needed
    expect((await t.client.put(`${F}${id}/`, { decision: 'reject', note: 'Chưa rõ giờ ra' })).status).toBe(200)
    expect((await t.client.put(`${F}${id}/`, { decision: 'approve' })).status).toBe(409) // already decided
    await as('anna')
    expect((await t.client.get(`${F}mine/?date=${d}`)).json).toMatchObject({ status: 'rejected', note: 'Chưa rõ giờ ra' })
    expect((await t.client.post(F, body)).status).toBe(200) // sent again after a rejection
    const id2 = (await t.db.query<{ id: string }>('SELECT id FROM clock_domain_fix ORDER BY id DESC LIMIT 1')).rows[0].id
    await as('hr')
    expect((await t.client.put(`${F}${id2}/`, { decision: 'approve' })).status).toBe(200)
    expect((await t.client.get(`${F}?status=done`)).json.map((x: any) => x.status).sort()).toEqual(['approved', 'rejected'])
    // the day now has the explained in / out (a phone day) and counts
    const rec = (await record('anna'))[0]
    expect(rec.data.punches.slice(0, 2)).toEqual(['08:00:00', '17:30:00'])
    expect(rec.data.workdays).toBe('1')
    expect(rec.sha256.startsWith('phone-clock-')).toBe(true)
    await as('anna')
    expect((await t.client.post(F, body)).status).toBe(409) // approved: done
    const mm = (await t.client.get(`${B}/my-month/?month=${d.slice(0, 7)}`)).json.days.find((x: any) => x.date === d)
    expect(mm).toMatchObject({ check_in: '08:00', check_out: '17:30' })
    // an Excel day is not overwritten: ask HR to edit the sheet
    const d3 = ago(5)
    const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'hr.xlsx', $1, $2, '{}', '{}', '{}', now(), 0, $3) RETURNING uuid`, ['f'.repeat(64), `${d3.slice(0, 7)}-01`, uid.hr])).rows[0].uuid
    await t.db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id) VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`,
      [d3, JSON.stringify({ date: d3, punches: ['08:00:00', null] }), batch, emp.anna])
    expect((await t.client.post(F, { ...body, date: d3 })).status).toBe(409)
    // not one's own approval, unless CEO
    await as('hr')
    expect((await t.client.post(F, { ...body, date: ago(1) })).status).toBe(200)
    const id3 = (await t.db.query<{ id: string }>('SELECT id FROM clock_domain_fix ORDER BY id DESC LIMIT 1')).rows[0].id
    expect((await t.client.put(`${F}${id3}/`, { decision: 'approve' })).status).toBe(403)
    await as('ceo')
    expect((await t.client.put(`${F}${id3}/`, { decision: 'approve' })).status).toBe(200)
  })
  it('xin về sớm đã duyệt (17/12): về sớm đó không trừ công, ô lịch xanh; chưa duyệt hoặc bị từ chối vẫn tính về sớm', async () => {
    const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'Chấm công điện thoại', 'phone-clock-2026-11', '2026-11-01', '{}', '{}', '{}', now(), 0, $1) RETURNING uuid`, [uid.hr])).rows[0].uuid
    const day = (d: string, a: string, b: string) => t.db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
      VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`, [d, JSON.stringify({ date: d, punches: [a, b, null, null, null, null], source: 'phone', workdays: '1' }), batch, emp.anna])
    const early = (d: string, status: string) => t.db.query(`INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note,
        reviewed_at, version, requester_id, requester_team_id, reviewer_id, start_period, end_period, assigned_approver_id, kind, late_minutes)
        VALUES (now(), now(), gen_random_uuid(), $1, $1, 'Đón con', $2, '', NULL, 1, $3, NULL, NULL, 'pm', 'pm', NULL, 'early', 60)`, [d, status, emp.anna])
    await day('2026-11-10', '08:00:00', '16:30:00'); await early('2026-11-10', 'approved')
    await day('2026-11-11', '08:00:00', '16:30:00'); await early('2026-11-11', 'pending')
    await day('2026-11-12', '08:00:00', '16:30:00'); await early('2026-11-12', 'rejected')
    await day('2026-11-13', '08:00:00', '17:30:00'); await early('2026-11-13', 'approved') // excused but left on time: nothing to excuse
    await as('anna')
    const r = (await t.client.get(`${B}/my-month/?month=2026-11`)).json
    const get = (x: string) => r.days.find((y: any) => y.date === `2026-11-${x}`)
    expect(get('10')).toMatchObject({ status: 'ok', early_minutes: 0, early_excused: true, off: null })
    for (const x of ['11', '12']) expect(get(x)).toMatchObject({ status: 'early', early_minutes: 60, early_excused: false })
    expect(get('13')).toMatchObject({ status: 'ok', early_minutes: 0 })
    expect(r.summary).toMatchObject({ workdays: 4, early: 2 })
    await as('hr')
    const marks = Object.fromEntries(Object.entries((await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((x: any) => x.code === 'MRE020').cells)
      .map(([k, c]: [string, any]) => [k.slice(8), c.mark]))
    expect(marks).toMatchObject({ '10': 's', '11': 'sk', '12': 'sk', '13': 'x' }) // approved = về sớm có phép (18/12)
  })
})
